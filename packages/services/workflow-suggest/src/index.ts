// @aidev/service-workflow-suggest — gợi ý workflow bằng Jev ở hộp Session mới (F02 R10, F14 R12; ADR-045): kiểm đủ điều kiện, trần số
// lần trong ngày, hỏi, và giao bản ghi không có session cho `engine-host` ghi. Kết quả chỉ là một gợi ý để hiện (INV-15).
import { randomBytes } from 'node:crypto';
import {
  ApiFailure, apiError, type ApiParsedInput, CHAT_WORKFLOW_ID, type DecisionProvider, type DecisionRecord, DecisionRecordSchema,
  type ProjectDecisionsSettings, resolveDecision, WORKFLOW_SUGGEST_LIMITS, type WorkflowSuggestOutput, type WorkflowSuggestSkip,
} from '@aidev/contracts';
import { type KernelRouter, newId } from '@aidev/kernel';
import { builtinPoint, checkedAnswer, labelsOf, type PreparedQuestion, probabilitiesOf, recordError, sha256Hex } from '@aidev/service-decisions';
import { askable, requestLength, routeQuestion, routeState, type SuggestWorkflow } from './question.ts';

export type { SuggestWorkflow } from './question.ts';

const LIMITS = WORKFLOW_SUGGEST_LIMITS;
const POINT = 'workflow.route';
const KEY = 'route';

export interface SuggestPorts {
  now(): number;
  provider: DecisionProvider;
  /** Máy có khoá Jev không; không gọi mạng. */
  hasKey(): boolean;
  settings(): { profile: string | null; model: string; maxStateChars: number };
  /** Đọc mỗi lần hỏi: tắt là có hiệu lực ngay (INV-17). Không có project → null. */
  project(projectId: string): { decisions: ProjectDecisionsSettings; suggest: boolean } | null;
  /** Nhóm cấm Jev hay không, và các workflow hỏi được. Không biết ràng buộc nhóm thì coi như cấm. */
  workflows(projectId: string): Promise<{ denied: boolean; items: readonly SuggestWorkflow[] }>;
  /** Ném nếu hiện không ghi được bản ghi: không lưu vết được thì không gửi. */
  assertWritable(): void;
  /** Ghi bản ghi và event trong một transaction riêng (INV-16). */
  record(rec: DecisionRecord): void;
  onError(err: unknown): void;
}

type Input = ApiParsedInput<'workflow.suggest'>;
type Ended = { raw: unknown } | { error: NonNullable<DecisionRecord['error']> };

/** Một lần gọi: `stop` chỉ có khi đã gửi. */
interface Ticket {
  live: boolean;
  stop?(code: 'cancelled' | 'timeout'): void;
}

const NOTHING: WorkflowSuggestOutput = { suggestion: null, sent: false };
const skip = (skipped: WorkflowSuggestSkip): WorkflowSuggestOutput => ({ suggestion: null, sent: false, skipped });
// Lời lỗi của Jev có thể chép lại yêu cầu (F14 R12): bản ghi chỉ giữ mã, HTTP status và `request-id`.
const coded = (code: 'cancelled' | 'timeout') => ({ code, status: null, requestId: null, message: '' });
const startOfDay = (now: number): number => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const COUNT_SQL = `SELECT COUNT(*) AS n FROM decisions
  WHERE point = 'workflow.route' AND session_id IS NULL AND latency_ms IS NOT NULL AND created_at >= ?`;

/** Câu trả lời → nhãn và lý do không quyết được, theo ngưỡng là hằng số trong code (F14 R5). */
function judge(q: PreparedQuestion, ended: Ended): Pick<DecisionRecord, 'answer' | 'label' | 'probability' | 'confidence' | 'cause' | 'error' | 'model' | 'usage' | 'threshold'> {
  const threshold = builtinPoint(POINT)?.threshold ?? 1;
  const none = { answer: null, label: null, probability: null, confidence: null, model: null, usage: null, threshold };
  const failed = (error: NonNullable<DecisionRecord['error']>) => ({ ...none, error, cause: error.code === 'timeout' ? 'timeout' as const : 'error' as const });
  if ('error' in ended) return failed(ended.error);
  try {
    const res = ended.raw as Awaited<ReturnType<DecisionProvider['ask']>>;
    const answer = checkedAnswer(q.question, res.answers[KEY]);
    const r = resolveDecision(answer, { threshold, labels: labelsOf(q.question) });
    const label = r.outcome === 'accept' ? r.label : null;
    return {
      answer, label, threshold, error: null, cause: label === null ? 'uncertain' : null,
      probability: label === null ? null : (probabilitiesOf(answer)[label] ?? null), confidence: answer.type === 'noul' ? null : answer.confidence,
      model: res.model.slice(0, 200), usage: DecisionRecordSchema.shape.usage.safeParse(res.usage).data ?? null,
    };
  } catch (e) {
    return failed({ ...recordError(e), message: '' });
  }
}

/** Đã gửi: chờ câu trả lời, mốc `waitMs`, hoặc `stop`. Cái nào tới trước thì ghi đúng một bản ghi ngay lúc đó. */
function send(ports: SuggestPorts, unsaved: Set<{ at: number }>, ticket: Ticket, workflows: readonly SuggestWorkflow[], request: string): Promise<DecisionRecord | null> {
  const s = ports.settings();
  const q = routeQuestion(workflows);
  const state = routeState(request, s.maxStateChars);
  const createdAt = ports.now();
  const mark = { at: createdAt };
  unsaved.add(mark);
  const abort = new AbortController();
  return new Promise((resolve) => {
    let open = true;
    const end = (ended: Ended): void => {
      if (!open) return;
      open = false;
      clearTimeout(timer);
      abort.abort();
      const rec: DecisionRecord = {
        id: newId(createdAt), sessionId: null, stepRunId: null, point: POINT, questionKey: KEY, questionHash: q.questionHash, question: q.question,
        // Trộn giá trị ngẫu nhiên không lưu lại: không thử từng yêu cầu để dò ngược hash được (F14 R12).
        stateHash: sha256Hex(`${randomBytes(32).toString('hex')}\n${state.text}`), statePath: null, truncated: state.truncated,
        provider: ports.provider.manifest.id, profile: s.profile, optionSeed: q.seed, source: 'jev', latencyMs: Math.max(0, Math.round(ports.now() - createdAt)),
        subject: null, createdAt, ...judge(q, ended),
      };
      try {
        ports.record(rec);
        unsaved.delete(mark);
        resolve(rec);
      } catch (e) {
        // Không ghi được → không hiện gợi ý, và lần này vẫn nằm trong `unsaved` nên vẫn tính vào trần ngày.
        ports.onError(e);
        resolve(null);
      }
    };
    const timer = setTimeout(() => end({ error: coded('timeout') }), LIMITS.waitMs);
    ticket.stop = (code) => end({ error: coded(code) });
    void Promise.resolve()
      .then(() => ports.provider.ask({ model: s.model, state: state.text, questions: { [KEY]: q.question } }, abort.signal))
      .then((raw) => end({ raw }), (e: unknown) => end({ error: { ...recordError(e), message: '' } }));
  });
}

/** Đăng ký `workflow.suggest`; trả hàm dừng: lần đang chờ được ghi là bị huỷ, không để mất. */
export function registerWorkflowSuggestHandler(router: KernelRouter, ports: SuggestPorts): () => void {
  const { db } = router.services;
  /** Lần đang chờ của mỗi hộp thoại. */
  const waiting = new Map<string, Ticket>();
  /** Lúc gửi của các lần chưa có dòng `decisions`. */
  const unsaved = new Set<{ at: number }>();

  /** Mọi điều kiện không cần đọc git (F02 R10b). */
  const refused = ({ projectId, workflowId, request }: Input): WorkflowSuggestSkip | null => {
    const p = ports.project(projectId);
    if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    if (p.decisions.mode !== 'on' || !p.suggest) return 'disabled';
    if (p.decisions.shadow || builtinPoint(POINT)?.mode !== 'active') return 'shadow';
    if (workflowId === CHAT_WORKFLOW_ID) return 'chat';
    if (requestLength(request) < LIMITS.minRequest) return 'too_short';
    return ports.hasKey() ? null : 'no_key';
  };
  const dayFull = (): boolean => {
    const from = startOfDay(ports.now());
    for (const m of unsaved) if (m.at < from) unsaved.delete(m);
    return (db.prepare(COUNT_SQL).get<{ n: number }>(from)?.n ?? 0) + unsaved.size >= LIMITS.perDay;
  };

  const ask = async (ticket: Ticket, input: Input): Promise<WorkflowSuggestOutput> => {
    const early = refused(input);
    if (early) return skip(early);
    let found: Awaited<ReturnType<SuggestPorts['workflows']>>;
    try {
      found = await ports.workflows(input.projectId);
    } catch (e) {
      ports.onError(e);
      return NOTHING;
    }
    if (!ticket.live) return NOTHING;
    if (found.denied) return skip('disabled');
    const items = askable(found.items);
    if (items.length < LIMITS.minWorkflows) return skip('too_few');
    if (items.length > LIMITS.maxWorkflows) return skip('too_many');
    // Cài đặt có thể đã đổi trong lúc đọc git. Từ đây tới lúc gửi không chờ gì nữa nên trần ngày không bị vượt.
    const late = refused(input) ?? (dayFull() ? 'day_limit' : null);
    if (late) return skip(late);
    try {
      ports.assertWritable();
    } catch (e) {
      ports.onError(e);
      return NOTHING;
    }
    const rec = await send(ports, unsaved, ticket, items, input.request);
    const { label, probability } = rec ?? { label: null, probability: null };
    const show = label !== null && probability !== null && ticket.live && refused(input) === null;
    return { suggestion: show ? { workflowId: label, probability } : null, sent: true };
  };

  const drop = (ticket: Ticket | undefined): void => {
    if (!ticket) return;
    ticket.live = false;
    ticket.stop?.('cancelled');
  };
  router.handle('workflow.suggest', async (input) => {
    const key = input.dialog ?? '';
    drop(waiting.get(key));
    const ticket: Ticket = { live: true };
    waiting.set(key, ticket);
    try {
      return await ask(ticket, input);
    } finally {
      if (waiting.get(key) === ticket) waiting.delete(key);
    }
  });
  return () => [...waiting.values()].forEach(drop);
}
