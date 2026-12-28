// `audit.list` giả (F13 R5) cho dev server và test: lọc giống `auditEventQuery` của `service-views` — project theo session,
// event không session theo `payload.projectId`; `actor: 'agent'` = mọi `agent:<role>`; `from` / `to` tính cả hai đầu;
// `id` giảm dần, cursor = `id` của event cuối trang (sai dạng → `invalid_input`).
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type AuditEventView, type AuditFilter, type DomainEventType } from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';

type AuditHandlers = { 'audit.list': (input: ApiParsedInput<'audit.list'>) => ApiOutput<'audit.list'> };

function matches(e: AuditEventView, f: AuditFilter): boolean {
  const project = e.session ? e.session.projectId : ((e.payload as { projectId?: unknown } | null)?.projectId ?? null);
  if (f.projectId !== undefined && project !== f.projectId) return false;
  if (f.sessionId !== undefined && e.sessionId !== f.sessionId) return false;
  if (f.types !== undefined && !f.types.includes(e.type)) return false;
  if (f.actor === 'agent' ? !e.actor.startsWith('agent:') : f.actor !== undefined && e.actor !== f.actor) return false;
  return (f.from === undefined || e.ts >= f.from) && (f.to === undefined || e.ts <= f.to);
}

export function createFakeAudit(events: readonly AuditEventView[] = defaultFakeAuditEvents()): { handlers: AuditHandlers } {
  const sorted = [...events].sort((a, b) => b.id - a.id);
  return {
    handlers: {
      'audit.list': ({ filter, cursor, limit }) => {
        if (cursor !== undefined && !/^[1-9]\d{0,14}$/.test(cursor)) {
          throw new ApiFailure(apiError('invalid_input', 'Cursor không hợp lệ', { reason: 'cursor', fieldErrors: { cursor: 'invalid' } }));
        }
        const rows = sorted.filter((e) => (cursor === undefined || e.id < Number(cursor)) && matches(e, filter));
        const page = rows.slice(0, limit);
        return { items: page, nextCursor: rows.length > limit ? String(page.at(-1)?.id) : null };
      },
    },
  };
}

const T0 = Date.UTC(2026, 11, 8, 3, 0, 0);
const S42 = '01JC0000000000000000000042';
const S37 = '01JC0000000000000000000037';

/** Event mẫu: hai session của `web-shop` (có `policy_override` kèm lý do), một event không session. */
export function fakeAuditEvent(id: number, type: DomainEventType, actor: AuditEventView['actor'], payload: unknown, session: { id: string; seq: number; title: string; projectId: string | null } | null, ts = T0 + id * 60_000): AuditEventView {
  return { id, ts, type, actor, payload, sessionId: session?.id ?? null, session: session ? { seq: session.seq, title: session.title, projectId: session.projectId } : null };
}

export function defaultFakeAuditEvents(): AuditEventView[] {
  const web = FAKE_PROJECT_IDS.webShop;
  const s42 = { id: S42, seq: 42, title: 'Sửa lỗi ABC-123', projectId: web };
  const s37 = { id: S37, seq: 37, title: 'Thêm validate email', projectId: web };
  return [
    fakeAuditEvent(1, 'project_registered', 'user', { projectId: web }, null),
    fakeAuditEvent(2, 'session_created', 'user', { workflowId: 'implement' }, s37),
    fakeAuditEvent(3, 'agent_turn', 'agent:coder', { turn: 1, tokens: 12_400 }, s37),
    fakeAuditEvent(4, 'policy_override', 'user', { approvalId: 'a1', checkedSha: 'c0ffee1', reason: 'cần sửa workflow CI theo ticket 120', violations: 1 }, s37),
    fakeAuditEvent(5, 'settings_changed', 'user', { keys: ['language'] }, null),
    fakeAuditEvent(6, 'session_created', 'user', { workflowId: 'fix-ticket' }, s42),
    fakeAuditEvent(7, 'check_result', 'check', { stepId: 'test', status: 'passed' }, s42),
    fakeAuditEvent(8, 'policy_override', 'user', { approvalId: 'a2', checkedSha: 'beef002', reason: 'cần sửa workflow CI theo ticket 123', violations: 2 }, s42),
  ];
}
