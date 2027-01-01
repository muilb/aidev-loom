// API của F14 (spec §6, T-14-11, T-03-17): `decisions.list`, `decisions.get`, `decisions.status`, `decision.test`. Không ghi gì vào
// DB. Không câu trả lời nào có giá trị khoá: chỉ tên biến môi trường và trạng thái (INV-12).
import {
  ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type AuthStatus, BUILTIN_DECISION_POINTS, DECISION_POINT_STATS_DAYS,
  type DecisionGetOutput, type DecisionListItem, type DecisionProvider, DecisionRecordSchema, type DecisionsAppSettings,
  type DecisionsStatus, type Db, ProviderQuestionSchema, resolveDecision,
} from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { checkedAnswer, probabilitiesOf, recordError } from './gateway.ts';
import { BUILTIN_POINTS } from './points.ts';
import { labelsOf, prepareQuestion, providerQuestion, redactQuestion } from './question.ts';
import { buildState } from './state.ts';

export interface DecisionsApiPorts {
  now(): number;
  /** Cài đặt app hiện tại; `keyEnv` = biến khoá dùng thật. */
  settings(): DecisionsAppSettings;
  provider: DecisionProvider;
  /** Provider + tên model cho `decision.test`: `latest` = alias, chỉ được phép ở đây (R1, R21). */
  playground(model: 'pinned' | 'latest'): { provider: DecisionProvider; model: string };
  /** Huỷ khi engine tắt. */
  signal: AbortSignal;
  /**
   * Đọc nguyên văn state đã gửi của một bản ghi (`decisions.get`): chỉ đúng file engine đã ghi cho bản ghi đó. Không ném:
   * không đọc được thì trả lý do. Chưa nối → coi như không đọc được.
   */
  readState?(at: DecisionStateAt): Pick<DecisionGetOutput, 'state' | 'stateUnavailable'>;
}

/** Bản ghi cần đọc state: cột `state_path` như đã lưu, kèm id để engine tự dựng lại đường dẫn mong đợi. */
export interface DecisionStateAt {
  decisionId: string;
  sessionId: string | null;
  statePath: string;
}

type ListRow = Omit<DecisionListItem, 'error' | 'truncated' | 'question' | 'probabilities' | 'hasState'> & {
  truncated: number;
  question: string;
  answer: string | null;
  statePath: string | null;
  errorCode: NonNullable<DecisionListItem['error']>['code'] | null;
  errorStatus: number | null;
  errorRequestId: string | null;
  errorMessage: string | null;
};

const LIST_SQL = `SELECT id, session_id AS sessionId, step_run_id AS stepRunId, point, label, probability, threshold, source, cause, model,
  latency_ms AS latencyMs, truncated, created_at AS createdAt, error_code AS errorCode, error_status AS errorStatus,
  error_request_id AS errorRequestId, error_message AS errorMessage, question_json AS question, answer_json AS answer, confidence,
  state_path AS statePath FROM decisions`;

/** Cột JSON hỏng / dạng lạ → null: một dòng hỏng không làm hỏng cả trang. */
function parsed<T>(json: string | null, schema: { safeParse(v: unknown): { data?: T } }): T | null {
  if (json === null) return null;
  try {
    return schema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

/** Dòng DB → item: giá trị như cột, chỉ đổi dạng (AC-03-09: UI không tính lại). */
function itemOf(row: ListRow): DecisionListItem {
  const { truncated, errorCode: code, errorStatus: status, errorRequestId: requestId, errorMessage: message, question, answer, statePath, ...r } = row;
  const a = parsed(answer, DecisionRecordSchema.shape.answer);
  return {
    ...r, truncated: truncated === 1, error: code === null ? null : { code, status, requestId, message: message ?? '' },
    question: parsed(question, ProviderQuestionSchema), probabilities: a === null ? null : probabilitiesOf(a), hasState: statePath !== null,
  };
}

/** Mới nhất trước; cursor = id của dòng cuối (ULID tăng theo thời gian). */
function list(db: Db, input: ApiParsedInput<'decisions.list'>): ApiOutput<'decisions.list'> {
  const filters = ([['session_id = ?', input.sessionId], ['point = ?', input.point], ['id < ?', input.cursor]] as const).filter(([, v]) => v !== undefined);
  const where = filters.length ? ` WHERE ${filters.map(([sql]) => sql).join(' AND ')}` : '';
  const rows = db.prepare(`${LIST_SQL}${where} ORDER BY id DESC LIMIT ?`).all<ListRow>(...filters.map(([, v]) => v), input.limit + 1);
  const page = rows.slice(0, input.limit);
  return { items: page.map(itemOf), nextCursor: rows.length > input.limit ? (page.at(-1)?.id ?? null) : null };
}

/** `decisions.get` (F03 R11 "Xem state đã gửi"): một bản ghi + nguyên văn state; không có bản ghi → `not_found`. */
function get(db: Db, ports: DecisionsApiPorts, { id }: ApiParsedInput<'decisions.get'>): DecisionGetOutput {
  const row = db.prepare(`${LIST_SQL} WHERE id = ?`).get<ListRow>(id);
  if (!row) throw new ApiFailure(apiError('not_found', `decision ${id} không tồn tại`, { reason: 'decision_not_found' }));
  const { statePath, sessionId, latencyMs } = row;
  const read: Pick<DecisionGetOutput, 'state' | 'stateUnavailable'> =
    // Lần hỏi không có session không giữ nội dung (F14 R12); có `latency_ms` = đã gọi provider.
    statePath === null ? { state: null, stateUnavailable: sessionId === null && latencyMs !== null ? 'not_kept' : 'not_sent' }
    : (ports.readState?.({ decisionId: id, sessionId, statePath }) ?? { state: null, stateUnavailable: 'unreadable' });
  return { ...itemOf(row), ...read };
}

// Lượt gọi = có gọi provider (`latency_ms`), trừ lần dừng vì chưa có khoá (`auth` không có HTTP status: chưa gửi request nào).
const USAGE_SQL = `SELECT COUNT(*) AS calls, TOTAL(input_tokens) AS inputTokens, TOTAL(output_tokens) AS outputTokens FROM decisions
  WHERE created_at >= ? AND latency_ms IS NOT NULL AND (COALESCE(error_code, '') <> 'auth' OR error_status IS NOT NULL)`;
const POINTS_SQL = `SELECT point, SUM(cause IS NULL AND source <> 'human') AS auto30d, SUM(cause IS NOT NULL) AS escalated30d FROM decisions
  WHERE created_at >= ? GROUP BY point`;

const KEY_STATE: Record<AuthStatus['state'], DecisionsStatus['key']> = { ok: 'ok', missing: 'missing', invalid: 'invalid', unknown: 'unreachable' };

async function status(db: Db, ports: DecisionsApiPorts): Promise<DecisionsStatus> {
  const { profile, keyEnv, model } = ports.settings();
  const key = await ports.provider.status().then((s) => KEY_STATE[s.state], () => 'unreachable' as const);
  const now = ports.now();
  const d = new Date(now);
  const usage = (from: Date) =>
    db.prepare(USAGE_SQL).get<DecisionsStatus['usageDay']>(from.getTime()) ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
  const stats = new Map(db.prepare(POINTS_SQL).all<{ point: string; auto30d: number; escalated30d: number }>(now - DECISION_POINT_STATS_DAYS * 86_400_000)
    .map((r) => [r.point, r]));
  return {
    provider: ports.provider.manifest.id, profile, keyEnv, model, key,
    usageDay: usage(new Date(d.getFullYear(), d.getMonth(), d.getDate())), usageMonth: usage(new Date(d.getFullYear(), d.getMonth(), 1)),
    points: BUILTIN_DECISION_POINTS.map((point) => {
      const { threshold, mode } = BUILTIN_POINTS[point];
      return { point, threshold, mode, auto30d: stats.get(point)?.auto30d ?? 0, escalated30d: stats.get(point)?.escalated30d ?? 0 };
    }),
  };
}

/** "Thử câu hỏi" (R21): request thật, che + cắt state như `ctx.decide`; không ghi bản ghi, không trừ ngân sách session. */
async function test(ports: DecisionsApiPorts, input: ApiParsedInput<'decision.test'>): Promise<ApiOutput<'decision.test'>> {
  const { provider, model } = ports.playground(input.model);
  const other = input.question.type === 'choice' ? input.question.other !== false : false;
  const { question } = prepareQuestion(redactQuestion(providerQuestion(input.question)), { other });
  const state = buildState([{ title: 'State', text: input.state }], ports.settings().maxStateChars);
  const started = ports.now();
  try {
    const res = await provider.ask({ model, state: state.text, questions: { test: question } }, ports.signal);
    const answer = checkedAnswer(question, res.answers['test']);
    const r = resolveDecision(answer, { threshold: input.threshold, minConfidence: input.minConfidence, labels: labelsOf(question) });
    return {
      status: 'answered', model: res.model.slice(0, 200), probabilities: probabilitiesOf(answer),
      confidence: answer.type === 'noul' ? null : answer.confidence, score: answer.type === 'score' ? answer.score : null,
      outcome: r.outcome, label: r.outcome === 'accept' ? r.label : null, latencyMs: Math.max(0, Math.round(ports.now() - started)),
      usage: DecisionRecordSchema.shape.usage.safeParse(res.usage).data ?? { inputTokens: 0, outputTokens: 0 }, truncated: state.truncated,
    };
  } catch (e) {
    return { status: 'error', error: recordError(e) };
  }
}

export function registerDecisionsHandlers(router: KernelRouter, ports: DecisionsApiPorts): void {
  const { db } = router.services;
  router.handle('decisions.list', (input) => list(db, input));
  router.handle('decisions.get', (input) => get(db, ports, input));
  router.handle('decisions.status', () => status(db, ports));
  router.handle('decision.test', (input) => test(ports, input));
}
