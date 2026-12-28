// `session.events` giả (F03 R7): event miền của session theo `order`, cursor = `id` của event cuối trang (như kernel
// `sessionEvents`: `asc` → `id > cursor ORDER BY id`, `desc` → `id < cursor ORDER BY id DESC`). Không có session → `not_found`.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type DomainEventType, type DomainEventView, type Id } from '@aidev/contracts';

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`, như `fake/steps.ts`). */
export interface EventsHandlerHost {
  handle(name: 'session.events', fn: (input: ApiParsedInput<'session.events'>) => ApiOutput<'session.events'>): void;
}

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

export function fakeEvent(sessionId: Id, id: number, type: DomainEventType, actor: DomainEventView['actor'], payload: unknown): DomainEventView {
  return { id, ts: T0 + id * 1_000, sessionId, type, actor, payload };
}

/** Một session `implement` ngắn: tạo, workspace, bước, check, approval đã quyết định. */
export function fakeImplementEvents(sessionId: Id): DomainEventView[] {
  const e = (id: number, type: DomainEventType, actor: DomainEventView['actor'], payload: unknown) => fakeEvent(sessionId, id, type, actor, payload);
  return [
    e(1, 'session_created', 'user', { workflowId: 'implement', title: 'Thêm validate email' }),
    e(2, 'workspace_created', 'system', { branch: 'aidev/s-1-validate-email', baseSha: 'c0ffee1' }),
    e(3, 'step_started', 'system', { stepId: 'code', attempt: 1 }),
    e(4, 'agent_turn', 'agent:coder', { turn: 1, tokens: 12_400, tools: ['edit', 'bash'] }),
    e(5, 'check_result', 'check', { stepId: 'test', status: 'failed', failed: ['unit'] }),
    e(6, 'approval_decided', 'user', { kind: 'pr', decision: 'approve', comment: 'Ổn, gộp được' }),
  ];
}

/** Trang theo `limit`; cursor phải là số như engine thật (sai → `invalid_input`). */
export function registerFakeEvents(engine: EventsHandlerHost, store: Map<Id, DomainEventView[]>): void {
  engine.handle('session.events', ({ sessionId, cursor, order, limit }) => {
    const all = store.get(sessionId);
    if (all === undefined) throw new ApiFailure(apiError('not_found', `session ${sessionId}`));
    if (cursor !== undefined && !/^\d{1,15}$/.test(cursor)) throw new ApiFailure(apiError('invalid_input', 'cursor không hợp lệ', { fieldErrors: { cursor: 'invalid' } }));
    const sorted = [...all].sort((a, b) => (order === 'desc' ? b.id - a.id : a.id - b.id));
    const rest = cursor === undefined ? sorted : sorted.filter((x) => (order === 'desc' ? x.id < Number(cursor) : x.id > Number(cursor)));
    const items = rest.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rest.length > limit && last ? String(last.id) : null };
  });
}
