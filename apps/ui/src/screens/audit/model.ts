// Session chứa một dòng Audit (F13 R5): để lọc theo session và mở session tại event.
import type { AuditEventView, Id } from '@aidev/contracts';

export type SessionRef = NonNullable<AuditEventView['session']> & { id: Id };

/** Event không thuộc session nào (`settings_changed`, `project_registered`…) → null. */
export const sessionRef = (e: AuditEventView): SessionRef | null => (e.session && e.sessionId !== null ? { ...e.session, id: e.sessionId } : null);
