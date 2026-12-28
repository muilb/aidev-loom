// Bộ lọc màn Audit (F13 R5, T-13-15): ô nhập của thanh lọc → `AuditFilter` của `audit.list`. Ngày là ngày địa phương
// (`<input type="date">`, `YYYY-MM-DD`), tính cả hai đầu: từ 00:00 ngày đầu tới hết ngày cuối.
import { DOMAIN_EVENT_TYPES, type AuditFilter, type DomainEventType } from '@aidev/contracts';

/** Nhóm `decision_*` (R8): hai loại event của Jev / người quyết định. */
export const DECISION_TYPES = ['decision_made', 'decision_escalated'] as const satisfies readonly DomainEventType[];
/** `''` = mọi loại; `decision` = nhóm `decision_*`; còn lại một loại event. */
export type TypeChoice = '' | 'decision' | DomainEventType;
/** `agent` = mọi `agent:<role>` (contracts). */
export const ACTOR_CHOICES = ['user', 'agent', 'system', 'check'] as const;
export type ActorChoice = '' | (typeof ACTOR_CHOICES)[number];

export interface AuditDraft {
  /** Bỏ project của màn, xem mọi project và event không thuộc project nào (`settings_changed`…). */
  allProjects: boolean;
  session: { id: string; seq: number; title: string } | null;
  type: TypeChoice;
  actor: ActorChoice;
  from: string;
  to: string;
}

export const EMPTY_DRAFT: AuditDraft = { allProjects: false, session: null, type: '', actor: '', from: '', to: '' };

/** Số bộ lọc đang đặt, cho nút "Bộ lọc (N)" (R5); khoảng ngày tính là một. */
export const countFilters = (d: AuditDraft): number =>
  [d.allProjects, d.session !== null, d.type !== '', d.actor !== '', d.from !== '' || d.to !== ''].filter(Boolean).length;

export const isTypeChoice = (v: string): v is TypeChoice => v === '' || v === 'decision' || (DOMAIN_EVENT_TYPES as readonly string[]).includes(v);
export const isActorChoice = (v: string): v is ActorChoice => v === '' || (ACTOR_CHOICES as readonly string[]).includes(v);

/** `YYYY-MM-DD` → mốc 00:00 địa phương; `endOfDay` → mốc cuối ngày đó. Chuỗi rỗng / sai → `undefined`. */
export function localDay(value: string, endOfDay = false): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const t = endOfDay ? new Date(y, mo, d + 1).getTime() - 1 : new Date(y, mo, d).getTime();
  return Number.isFinite(t) && t >= 0 ? t : undefined;
}

export type FilterResult = { ok: true; filter: AuditFilter } | { ok: false; error: 'rangeInvalid' };

/** Ô nhập → bộ lọc; `projectId` null (chưa có project) hoặc `allProjects` → không lọc project. */
export function toAuditFilter(d: AuditDraft, projectId: string | null): FilterResult {
  const from = localDay(d.from);
  const to = localDay(d.to, true);
  if (from !== undefined && to !== undefined && from > to) return { ok: false, error: 'rangeInvalid' };
  const types = d.type === '' ? undefined : d.type === 'decision' ? [...DECISION_TYPES] : [d.type];
  return {
    ok: true,
    filter: {
      ...(projectId !== null && !d.allProjects ? { projectId } : {}),
      ...(d.session ? { sessionId: d.session.id } : {}),
      ...(types ? { types } : {}),
      ...(d.actor === '' ? {} : { actor: d.actor }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    },
  };
}

/** Lý do của `policy_override` (F08 R10: ≥ 10 ký tự); payload khác dạng → null. */
export function overrideReason(type: DomainEventType, payload: unknown): string | null {
  if (type !== 'policy_override' || payload === null || typeof payload !== 'object') return null;
  const r = (payload as { reason?: unknown }).reason;
  return typeof r === 'string' && r !== '' ? r : null;
}
