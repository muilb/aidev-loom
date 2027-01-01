// Điều phối một câu hỏi (F14, 02 §5b, T-14-05): bản cài của cổng `DecisionGateway`, `engine-host` nối vào `KernelRuntime.decide`
// (T-14-11). Thứ tự: project bật → ràng buộc nhóm → dựng state → memo → `reserve` → file state → provider → `resolveDecision`.
// Hết ngân sách vẫn dùng lại được quyết định cũ: chỉ `reserve` chặn, sau khi tra memo trượt (Owner chốt 2026-12-21).
// Mọi lỗi / không chắc / tắt / shadow đi theo `on_uncertain` (R7) hoặc hướng an toàn của điểm built-in (R15). Không ghi store:
// bản ghi giao `DecisionLedger.stage` (INV-16). Kết quả chỉ là một nhãn đã khai báo hoặc nhãn dự phòng (INV-15).
import {
  type AbortSignalLike, type Answer, type DecisionAsk, DecisionError, type DecisionErrorCode, type DecisionGateway, type DecisionOutcome, type DecisionRecord,
  DecisionRecordSchema, type DecisionRule, DEFAULT_MIN_CONFIDENCE, DEFAULT_THRESHOLD, type EscalateCause, isDecisionError, OTHER_LABEL,
  type ProjectDecisionsSettings, ProviderQuestionSchema, type Question, redactSecrets, resolveDecision, type StepGatewayAt,
} from '@aidev/contracts';
import { type DecisionLedger, type DecisionProviderRegistry, newId } from '@aidev/kernel';
import { type EscalatedDecision, humanRecorder } from './human.ts';
import { builtinPoint, type BuiltinPointSpec } from './points.ts';
import { canonicalPairParts, labelsOf, prepareQuestion, type PreparedQuestion, redactQuestion } from './question.ts';
import { buildState, type BuiltState, sha256Hex } from './state.ts';

type MaybePromise<T> = T | Promise<T>;
/** Step run của session có project (không project → Jev luôn tắt). */
export type DecisionProjectAt = StepGatewayAt & { projectId: string };

export interface DecisionSettings {
  project: ProjectDecisionsSettings;
  /** Id trong registry decision provider của lõi. */
  provider: string;
  profile: string | null;
  /** Model ghim (R3). */
  model: string;
  maxStateChars: number;
}

export interface DecisionMemoKey {
  sessionId: string;
  stepRunId: string;
  questionHash: string;
  stateHash: string;
  model: string;
}

/** Những gì điều phối cần từ bên ngoài. Port ném lỗi → đi theo `on_uncertain`, không gọi provider (trừ `stage`: lỗi lập trình). */
export interface DecisionPorts {
  now(): number;
  providers: Pick<DecisionProviderRegistry, 'get'>;
  /** `reserve` (T-14-07): trừ một lần gọi ngay trước khi gọi provider; chưa có → coi như còn ngân sách. */
  ledger: DecisionLedger & { reserve?(sessionId: string): 'ok' | 'exhausted' };
  settings(at: DecisionProjectAt): MaybePromise<DecisionSettings>;
  /** Ràng buộc nhóm `restrict.decisions: deny` (02 §12.1); chỉ hỏi khi project bật. */
  teamDenied(at: DecisionProjectAt): MaybePromise<boolean>;
  /** Quyết định cũ cùng khoá (R18, T-14-06): trả câu trả lời đã lưu, ngưỡng áp lại ở đây; chưa nối → luôn trượt. */
  memo?(key: DecisionMemoKey): MaybePromise<MemoHit | null>;
  /** Bản ghi leo thang theo id (`recordHuman`); đọc trong transaction `input.submit` nên phải đồng bộ. */
  escalated?(decisionId: string): EscalatedDecision | null;
  /**
   * Ghi state đã che, trả đường dẫn cho bản ghi (T-14-06); chạy trước khi gửi: không lưu vết được thì không gửi. `model` =
   * model yêu cầu: bản ghi chỉ giữ model thực tế (R3), `memo` cần cả hai khi provider trả tên khác (T-14-11).
   */
  saveState?(at: { sessionId: string; decisionId: string; model: string }, text: string): MaybePromise<string>;
}

export interface MemoHit {
  answer: Answer;
  model: string;
}

interface Asked {
  req: DecisionAsk;
  q: PreparedQuestion;
  rule: DecisionRule;
  key: string;
  decisionId: string;
  spec: BuiltinPointSpec | undefined;
  /** Câu trả lời thật trong cùng step run: bản ghi mới nằm ở bộ đệm, bảng `decisions` chưa có (AC-14-23). */
  answered: Map<string, MemoHit>;
}

/** Những gì đã biết về lần hỏi tới lúc dừng (thành công hay lỗi). */
interface Trace extends Pick<DecisionRecord, 'provider' | 'profile' | 'model' | 'statePath' | 'latencyMs' | 'usage' | 'error'> {
  state: BuiltState | null;
  /** null = chưa hỏi được ai. */
  source: 'jev' | 'memo' | null;
  answer: Answer | null;
}

type Verdict = { cause: EscalateCause } | { cause: null; label: string };

/** INV-15: câu trả lời đúng loại, số hợp lệ, mọi nhãn thuộc tập đã hỏi; ngược lại là lỗi provider, không giữ câu trả lời. */
export function checkedAnswer(q: Question, raw: unknown): Answer {
  const a = DecisionRecordSchema.shape.answer.safeParse(raw).data;
  const labels = labelsOf(q);
  const ok = a && a.type === q.type
    && (a.type === 'noul' || Object.keys(a.probabilities).every((l) => labels.includes(l)))
    && (a.type !== 'choice' || labels.includes(a.choice))
    && (a.type !== 'score' || (a.score >= 0 && a.score <= labels.length - 1));
  if (!ok) throw new DecisionError('internal', 'câu trả lời của provider không hợp lệ');
  return a;
}

/** Xác suất theo nhãn (gợi ý cho người, xác suất của nhãn được chọn). */
export const probabilitiesOf = (a: Answer): Record<string, number> => (a.type === 'noul' ? { yes: a.p, no: 1 - a.p } : a.probabilities);

/** Lỗi lưu được (R8, ADR-010): mã, status, `request-id`, ≤ 200 ký tự đã che. Lỗi lạ có thể chứa state → không chép message. */
export function recordError(e: unknown): NonNullable<DecisionRecord['error']> & { code: DecisionErrorCode } {
  if (!isDecisionError(e)) return { code: 'internal', status: null, requestId: null, message: 'lỗi ngoài contract khi hỏi decision provider' };
  // Contracts chưa có `DecisionError.requestId`: adapter gắn tạm cùng tên (T-14-02, T-14-03).
  const { requestId } = e as DecisionError & { requestId?: unknown };
  return {
    code: e.code,
    status: e.status !== undefined && Number.isInteger(e.status) && e.status >= 100 && e.status <= 599 ? e.status : null,
    requestId: typeof requestId === 'string' ? redactSecrets(requestId).slice(0, 200) : null,
    message: redactSecrets(e.message).slice(0, 200),
  };
}

/** Chạy `f` tối đa `ms`; quá hạn → huỷ request và ném `timeout`, không chờ provider dừng. Bước bị huỷ vẫn ném lý do của bước. */
async function within<T>(ms: number | undefined, signal: AbortSignalLike, f: (signal: AbortSignalLike) => Promise<T>): Promise<T> {
  if (ms === undefined) return f(signal);
  const stop = new AbortController();
  const onAbort = () => stop.abort(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => stop.abort(new DecisionError('timeout', `quá ${ms} ms, bỏ gợi ý`)), ms);
  try {
    return await Promise.race([
      f(stop.signal),
      new Promise<never>((_, reject) => stop.signal.addEventListener('abort', () => reject(stop.signal.reason as Error), { once: true })),
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

/** Cài đặt khi Jev được hỏi; `null` = project tắt Jev, nhóm cấm, hay không có project. */
async function settingsIfOn(ports: Pick<DecisionPorts, 'settings' | 'teamDenied'>, at: StepGatewayAt): Promise<DecisionSettings | null> {
  const { projectId } = at;
  if (projectId === null) return null;
  const s = await ports.settings({ ...at, projectId });
  return s.project.mode !== 'on' || (await ports.teamDenied({ ...at, projectId })) ? null : s;
}

/** `ask` lúc này có đi tiếp không. `false` thì nơi gọi không cần đọc dữ liệu để gửi (T-14-19); vẫn gọi `ask` để có dòng `disabled`. */
export const decisionsOn = async (ports: Pick<DecisionPorts, 'settings' | 'teamDenied'>, at: StepGatewayAt): Promise<boolean> => (await settingsIfOn(ports, at)) !== null;

async function evaluate(ports: DecisionPorts, at: StepGatewayAt, a: Asked, t: Trace, signal: AbortSignalLike): Promise<Verdict> {
  const { sessionId, stepRunId } = at;
  const s = await settingsIfOn(ports, at);
  if (!s) return { cause: 'disabled' };
  // R22; điểm chưa có ngưỡng cũng không bao giờ tự quyết.
  const shadow = s.project.shadow || (a.spec !== undefined && (a.spec.mode === 'shadow' || a.spec.threshold === null));
  const provider = ports.providers.get(s.provider);
  if (!provider) throw new DecisionError('internal', `chưa đăng ký decision provider ${s.provider}`);

  const { question, questionHash } = a.q;
  const state = buildState(a.req.pair ? canonicalPairParts(a.req.state, a.req.pair) : a.req.state, s.maxStateChars);
  t.state = state;
  const memoKey = `${questionHash} ${state.hash} ${s.model}`;
  const hit = ports.memo && (a.answered.get(memoKey) ?? (await ports.memo({ sessionId, stepRunId, questionHash, stateHash: state.hash, model: s.model })));
  let raw: unknown;
  if (hit) {
    Object.assign(t, { source: 'memo', provider: s.provider, profile: s.profile, model: hit.model });
    raw = hit.answer;
  } else {
    if (signal.aborted) throw signal.reason;
    // Trước khi ghi file: hết lượt thì không gửi gì, cũng không để lại file state.
    if (ports.ledger.reserve?.(sessionId) === 'exhausted') return { cause: 'budget' };
    const statePath = (await ports.saveState?.({ sessionId, decisionId: a.decisionId, model: s.model }, state.text)) ?? null;
    if (signal.aborted) throw signal.reason;
    Object.assign(t, { source: 'jev', provider: s.provider, profile: s.profile, statePath });
    const started = ports.now();
    try {
      // Một lần duy nhất: thử lại và timeout nằm trong provider (R8).
      const res = await within(a.spec?.maxWaitMs, signal, (sig) => provider.ask({ model: s.model, state: state.text, questions: { [a.key]: question } }, sig));
      t.model = res.model.slice(0, 200);
      t.usage = DecisionRecordSchema.shape.usage.safeParse(res.usage).data ?? null;
      raw = res.answers[a.key];
    } finally {
      t.latencyMs = Math.max(0, Math.round(ports.now() - started));
    }
  }
  t.answer = checkedAnswer(question, raw);
  a.answered.set(memoKey, { answer: t.answer, model: t.model ?? s.model });
  if (shadow) return { cause: 'shadow' };
  const r = resolveDecision(t.answer, a.rule);
  return r.outcome === 'accept' ? { cause: null, label: r.label } : { cause: 'uncertain' };
}

async function ask(
  ports: DecisionPorts, at: StepGatewayAt, answered: Asked['answered'], req: DecisionAsk, signal: AbortSignalLike,
): Promise<DecisionOutcome> {
  const spec = builtinPoint(req.point);
  const q = prepareQuestion(redactQuestion(req.question), { other: req.rule.labels?.includes(OTHER_LABEL) ?? true, pair: req.pair !== undefined });
  ProviderQuestionSchema.parse(q.question); // sai dạng = lỗi lập trình của nơi gọi, dừng trước khi gửi gì
  // Ngưỡng của điểm built-in là hằng số trong code (R5): nơi gọi không đổi được.
  const threshold = spec ? spec.threshold : (req.rule.threshold ?? DEFAULT_THRESHOLD);
  const rule: DecisionRule = { ...req.rule, ...(threshold === null ? {} : { threshold }), labels: labelsOf(q.question) };
  const decisionId = newId(ports.now());
  const key = req.point.replace(/^.*[:.]/, '');
  const t: Trace = {
    state: null, source: null, answer: null, provider: null, profile: null, model: null, statePath: null, latencyMs: null, usage: null, error: null,
  };
  let v: Verdict;
  try {
    v = await evaluate(ports, at, { req, q, rule, key, decisionId, spec, answered }, t, signal);
  } catch (e) {
    t.error = recordError(e);
    v = { cause: t.error.code === 'timeout' ? 'timeout' : 'error' };
  }
  if (signal.aborted) throw signal.reason; // bước bị huỷ / hết giờ: không phải một quyết định, không ghi

  // Điểm built-in luôn theo hướng an toàn (R15), kể cả khi nơi gọi khai khác; `safe` ở step (gọi sai) → `fail`.
  const { onUncertain: on } = req;
  const label = v.cause === null ? v.label : spec ? spec.safeLabel : typeof on === 'object' ? on.default : null;
  // Nhãn dự phòng, hoặc chưa hỏi được ai → `default`; còn lại là nơi đã trả lời / báo lỗi.
  const source = t.source === null || (v.cause !== null && label !== null) ? 'default' : t.source;
  const { state, answer, ...found } = t;
  const probabilities = answer ? probabilitiesOf(answer) : {};
  ports.ledger.stage({
    ...found, source, id: decisionId, sessionId: at.sessionId, stepRunId: at.stepRunId, point: req.point, questionKey: key,
    questionHash: q.questionHash, question: q.question, optionSeed: q.seed,
    // Chưa dựng state (tắt, hết ngân sách) → hash của chuỗi rỗng.
    stateHash: state?.hash ?? sha256Hex(''), truncated: state?.truncated ?? false,
    answer, label, probability: label !== null && Object.hasOwn(probabilities, label) ? (probabilities[label] ?? null) : null,
    confidence: answer && answer.type !== 'noul' ? answer.confidence : null,
    threshold: q.question.type === 'score' ? (rule.minConfidence ?? DEFAULT_MIN_CONFIDENCE) : threshold,
    cause: v.cause, subject: req.subject ?? null, createdAt: ports.now(),
  });

  if (v.cause === null) return { kind: 'decided', label: v.label, source: t.source ?? 'jev', decisionId, ...(answer ? { answer } : {}) };
  const { cause } = v;
  // Shadow và điểm built-in: câu trả lời không được dùng chỉ nằm trong bản ghi, nơi gọi không thấy (R22).
  const seen = cause === 'shadow' || spec ? null : answer;
  if (label !== null) return { kind: 'decided', label, source: 'default', decisionId, cause, ...(seen ? { answer: seen } : {}) };
  if (!spec && on === 'human') return { kind: 'escalate_human', cause, pendingId: decisionId, ...(seen ? { hints: probabilitiesOf(seen) } : {}) };
  return { kind: 'failed', reason: 'decision_uncertain', cause, decisionId };
}

/**
 * Cổng quyết định của một step run. `pendingId` khi hỏi người = id bản ghi leo thang, `recordHuman` đọc lại nó.
 * Điểm built-in không có nhãn an toàn (`safeLabel: null`) mà không quyết được → `failed`: nơi gọi hiểu là "không có kết quả".
 */
export function createDecisionGateway(ports: DecisionPorts, at: StepGatewayAt): DecisionGateway {
  const answered: Asked['answered'] = new Map();
  return {
    ask: (req, signal = new AbortController().signal) => ask(ports, at, answered, req, signal),
    recordHuman: humanRecorder(ports, at).recordHuman,
  };
}
