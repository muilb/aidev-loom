// "Đang làm gì" ở cuối hội thoại (F03 R4b, F04 R5b): suy từ dữ liệu engine đã đẩy — state session, dải bước, transcript.
// Thuần, không gọi engine. Trạng thái cuối, `paused`, chat rảnh → null (không vẽ).
// Chờ người / chờ chỗ chạy / chờ hạn mức là `waiting: true`: giao diện không được vẽ như đang chạy.
// Engine bị ngắt (F16 R29): dòng còn đó nhưng chỉ báo engine đã dừng, không spinner, không đồng hồ.
import { CHAT_WORKFLOW_ID, RETRYABLE_ERROR_CODES, type AgentChoice, type QueueReason, type SessionDetail, type StepView, type TranscriptEntry } from '@aidev/contracts';
import { toolTarget } from '../transcript/model.ts';

export type LiveKind =
  /** Tin vừa gửi, engine chưa nhận xong. */
  | 'sending'
  /** Session có lượt agent sắp mở. */
  | 'preparing'
  | 'thinking'
  | 'tool'
  /** Lỗi tạm thời, engine đang chờ để chạy lại lượt. */
  | 'retrying'
  /** Bước đang chạy, không biết (hoặc không cần) chi tiết hơn. */
  | 'step'
  /** Chưa bước nào chạy: đang tạo worktree. */
  | 'starting'
  | 'between'
  | 'queued'
  | 'human'
  | 'children'
  /** Engine bị ngắt (thoát / đang chạy lại, F16 R29): việc đang dở không tiến triển. */
  | 'engine_down';

export interface Live {
  kind: LiveKind;
  waiting: boolean;
  /** Mốc tính "đã bao lâu" (epoch ms); null = không có mốc đáng tin nên không hiện giờ. */
  since: number | null;
  stepId: string | null;
  uses: string | null;
  agent: AgentChoice | null;
  tool: { name: string; target: string } | null;
  reason: QueueReason | null;
}

export interface LiveInput {
  session: SessionDetail;
  /** `session.steps`; vắng = chưa tải (hoặc chat). */
  steps?: readonly StepView[] | undefined;
  /** Mục transcript đang có; null = màn đang xem không có mục của bước đang chạy (tab khác, lọc theo bước khác). */
  entries: readonly TranscriptEntry[] | null;
  /** Tin vừa gửi: `sending` tới khi `input.submit` trả lời; `shown` = mục thật chưa tới. */
  outgoing?: { sentAt: number; sending: boolean; shown: boolean } | null | undefined;
  /** Engine bị ngắt (`useEngineConnection().up === false`). */
  engineDown?: boolean;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Thời điểm tạo ghi trong ULID (02 §2.1): với step run là lúc bước bắt đầu (`StepView` không có `startedAt`). */
export function ulidTime(id: string): number {
  return [...id.slice(0, 10)].reduce((t, c) => t * 32 + CROCKFORD.indexOf(c), 0);
}

/** Tool chưa có kết quả, gọi sớm nhất (tool chạy song song: đây là cái đang giữ lượt). */
function pendingTool(entries: readonly TranscriptEntry[]): TranscriptEntry | undefined {
  const closed = new Set(entries.flatMap(({ item: i }) => (i.type === 'tool_result' || i.type === 'tool_blocked' ? [i.id] : [])));
  const turn = entries.findLastIndex((e) => e.item.type === 'turn');
  return entries.slice(turn + 1).find((e) => e.item.type === 'tool_call' && !closed.has(e.item.id));
}

type Base = Omit<Live, 'kind'>;

/** Lượt agent của bước đang chạy (hoặc của chat), theo mục cuối. `null` = lượt đã xong, không còn gì để báo. */
function agentPhase(base: Base, mine: readonly TranscriptEntry[], fallback: AgentChoice | null): Live | null {
  const last = mine.at(-1);
  if (last === undefined) return { ...base, kind: 'preparing' };
  if (last.item.type === 'error' && RETRYABLE_ERROR_CODES.includes(last.item.code)) return { ...base, kind: 'retrying' };
  if (last.item.type === 'error' || last.item.type === 'done') return null;
  const opened = mine.findLast((e) => e.item.type === 'turn')?.item;
  const agent = opened?.type === 'turn' ? opened.agent : fallback;
  const call = pendingTool(mine);
  if (call?.item.type === 'tool_call') {
    return { ...base, kind: 'tool', agent, since: Math.max(call.ts, base.since ?? 0), tool: { name: call.item.name, target: toolTarget(call.item.input) } };
  }
  return { ...base, kind: 'thinking', agent, since: Math.max(last.ts, base.since ?? 0) };
}

export function liveOf(input: LiveInput): Live | null {
  const live = liveOfSession(input);
  if (live === null || !input.engineDown) return live;
  return { ...live, kind: 'engine_down', waiting: true, since: null, agent: null, tool: null, reason: null };
}

function liveOfSession({ session, steps, entries, outgoing }: LiveInput): Live | null {
  const chat = session.workflow.id === CHAT_WORKFLOW_ID;
  const base: Base = { waiting: false, since: session.updatedAt, stepId: null, uses: null, agent: null, tool: null, reason: null };
  if (outgoing?.sending) return { ...base, kind: 'sending', since: outgoing.sentAt };
  if (session.state === 'waiting') {
    if (chat || session.waitingFor === null) return null;
    return { ...base, kind: session.waitingFor === 'children' ? 'children' : 'human', waiting: true, stepId: session.currentStepId };
  }
  // Chat vừa gửi đi qua `queued` trong chớp mắt: không có lý do chờ thì chưa gọi là xếp hàng.
  if (session.state === 'queued') return chat && !session.queueReason ? { ...base, kind: 'preparing' } : { ...base, kind: 'queued', waiting: true, reason: session.queueReason };
  if (session.state !== 'running') return null;

  if (chat) {
    if (session.queueReason) return { ...base, kind: 'queued', waiting: true, reason: session.queueReason };
    return agentPhase(base, entries ?? [], session.agent) ?? (outgoing?.shown ? { ...base, kind: 'preparing' } : null);
  }
  if (steps === undefined) return { ...base, kind: session.currentStepId === null ? 'starting' : 'step', stepId: session.currentStepId, since: null };
  const step = steps.find((s) => s.state === 'running');
  if (!step?.lastStepRunId) return steps.every((s) => s.state === 'not_started') ? { ...base, kind: 'starting' } : { ...base, kind: 'between', since: null };
  const runId = step.lastStepRunId;
  const at: Base = { ...base, stepId: step.stepId, uses: step.uses, since: ulidTime(runId) };
  if (session.queueReason) return { ...at, kind: 'queued', waiting: true, reason: session.queueReason };
  if (step.uses !== 'agent' || entries === null) return { ...at, kind: 'step' };
  return agentPhase(at, entries.filter((e) => e.stepRunId === runId), session.agent) ?? { ...at, kind: 'step' };
}
