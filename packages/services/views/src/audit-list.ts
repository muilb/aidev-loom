// @aidev/service-views (audit) — `audit.list` (F13 R5, T-13-05): màn Audit đọc bảng `events` theo bộ lọc, `id` giảm
// dần, ≤ 200 event mỗi trang (INV-11), kèm `#seq` + tiêu đề session để bấm mở session. `auditEventQuery` là phần lọc dùng
// chung với `audit.export` (`service-audit`, T-13-06): cùng bộ lọc → cùng tập event.
import {
  ApiFailure, apiError,
  type ApiOutput, type ApiParsedInput, type AuditEventView, type AuditFilter, type DomainEventType, type EventActor,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

/** Phần `FROM … WHERE …` của truy vấn lọc: bí danh `e` = `events`, `s` = `sessions` (LEFT JOIN, event không session → null). */
export interface AuditEventQuery {
  sql: string;
  params: (string | number)[];
}

/**
 * Dựng truy vấn lọc event (F13 R5). Bên gọi tự thêm `SELECT`, điều kiện cursor (`AND e.id < ?`), `ORDER BY`, `LIMIT`.
 * - `projectId`: event của session thuộc project; event không gắn session thì theo `payload.projectId` (vd.
 *   `project_registered`, `trust_granted`, `repo_lock_wait`).
 * - `actor: 'agent'` = mọi `agent:<role>`; actor khác so khớp nguyên văn.
 * - `from` / `to`: mốc `ts` tính cả hai đầu.
 */
export function auditEventQuery(filter: AuditFilter): AuditEventQuery {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.projectId !== undefined) {
    where.push("(s.project_id = ? OR (e.session_id IS NULL AND json_extract(e.payload_json, '$.projectId') = ?))");
    params.push(filter.projectId, filter.projectId);
  }
  if (filter.sessionId !== undefined) {
    where.push('e.session_id = ?');
    params.push(filter.sessionId);
  }
  if (filter.types !== undefined) {
    const types = [...new Set(filter.types)];
    where.push(`e.type IN (${types.map(() => '?').join(', ')})`);
    params.push(...types);
  }
  if (filter.actor === 'agent') where.push("substr(e.actor, 1, 6) = 'agent:'");
  else if (filter.actor !== undefined) {
    where.push('e.actor = ?');
    params.push(filter.actor);
  }
  if (filter.from !== undefined) {
    where.push('e.ts >= ?');
    params.push(filter.from);
  }
  if (filter.to !== undefined) {
    where.push('e.ts <= ?');
    params.push(filter.to);
  }
  const cond = where.length === 0 ? '1 = 1' : where.join(' AND ');
  return { sql: `FROM events e LEFT JOIN sessions s ON s.id = e.session_id WHERE ${cond}`, params };
}

interface Row {
  id: number;
  ts: number;
  sessionId: string | null;
  type: string;
  actor: string;
  payloadJson: string;
  seq: number | null;
  title: string | null;
  projectId: string | null;
}

function parseCursor(cursor: string): number {
  if (!/^[1-9]\d{0,14}$/.test(cursor)) {
    throw new ApiFailure(apiError('invalid_input', 'Cursor không hợp lệ', { reason: 'cursor', fieldErrors: { cursor: 'invalid' } }));
  }
  return Number(cursor);
}

function viewOf(r: Row): AuditEventView {
  return {
    id: r.id,
    ts: r.ts,
    sessionId: r.sessionId,
    type: r.type as DomainEventType,
    actor: r.actor as EventActor,
    payload: JSON.parse(r.payloadJson) as unknown,
    session: r.sessionId !== null && r.seq !== null ? { seq: r.seq, title: r.title ?? '', projectId: r.projectId } : null,
  };
}

export function auditList(services: KernelServices, input: ApiParsedInput<'audit.list'>): ApiOutput<'audit.list'> {
  const q = auditEventQuery(input.filter);
  const before = input.cursor === undefined ? '' : ' AND e.id < ?';
  const params = input.cursor === undefined ? q.params : [...q.params, parseCursor(input.cursor)];
  const rows = services.db
    .prepare(
      `SELECT e.id, e.ts, e.session_id AS sessionId, e.type, e.actor, e.payload_json AS payloadJson, s.seq, s.title,
         s.project_id AS projectId ${q.sql}${before} ORDER BY e.id DESC LIMIT ?`,
    )
    .all<Row>(...params, input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return { items: page.map(viewOf), nextCursor: rows.length > input.limit && last ? String(last.id) : null };
}

/** Đăng ký `audit.list`: chỉ cần DB; vẫn chạy khi khoá audit mất (AC-13-11, chỉ đọc). */
export function registerAuditViewHandlers(router: KernelRouter): void {
  router.handle('audit.list', (input) => auditList(router.services, input));
}
