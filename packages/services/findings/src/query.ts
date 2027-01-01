// `session.findings` (T-09-15, 02 §11, F09 R12, F03 R13): finding đã lưu của một session, trang theo `id` (ULID, thứ tự
// tạo). `firstSeenIteration` / `lastSeenIteration` = `iteration` của step run thấy đầu / cuối; `note` = `resolution_note`.
// Bảng `findings` không có cột xác suất: `markedProbability` lấy từ bản ghi `decisions` điểm `review.finding_resolved`
// (F14) mới nhất có xác suất của finding đó (`subject = ('finding', id)`, 02 §10.1).
// Dữ liệu không đủ cho `FindingViewSchema` (thiếu xác suất khi `marked_resolved`, thiếu lý do khi `dismissed`, step run
// mất…) là lỗi dữ liệu → `internal` reason `finding_invalid`, không trả mục sai.
import { ApiFailure, apiError, type ApiParsedInput, type Db, type FindingView, FindingViewSchema } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { shown } from './shown.ts';

type Input = ApiParsedInput<'session.findings'>;
export interface FindingsPage {
  items: FindingView[];
  nextCursor: string | null;
}

interface Row {
  id: string;
  severity: string;
  file: string | null;
  line: number | null;
  message: string;
  source: string;
  state: string;
  note: string | null;
  mergedInto: string | null;
  updatedAt: number;
  firstSeenIteration: number | null;
  lastSeenIteration: number | null;
  probability: number | null;
}

const SELECT = /* sql */ `
SELECT f.id, f.severity, f.file, f.line, f.message, f.source, f.state, f.resolution_note AS note, f.merged_into AS mergedInto,
       f.updated_at AS updatedAt, a.iteration AS firstSeenIteration, b.iteration AS lastSeenIteration,
       CASE WHEN f.state = 'marked_resolved' THEN (
         SELECT d.probability FROM decisions d
          WHERE d.session_id = f.session_id AND d.point = 'review.finding_resolved' AND d.subject_type = 'finding'
            AND d.subject_id = f.id AND d.probability IS NOT NULL
          ORDER BY d.created_at DESC, d.id DESC LIMIT 1
       ) END AS probability
  FROM findings f
  LEFT JOIN step_runs a ON a.id = f.first_seen_run
  LEFT JOIN step_runs b ON b.id = f.last_seen_run`;

function toView(r: Row): FindingView {
  const view = {
    id: r.id,
    severity: r.severity,
    file: r.file,
    line: r.line,
    message: r.message,
    source: r.source,
    state: r.state,
    firstSeenIteration: r.firstSeenIteration,
    lastSeenIteration: r.lastSeenIteration,
    // Cột cũ của trạng thái trước (vd `resolution_note` sau khi mở lại) không đi ra ngoài trạng thái của nó.
    markedProbability: r.state === 'marked_resolved' ? r.probability : null,
    note: r.state === 'dismissed' ? r.note : null,
    mergedInto: r.state === 'merged_into' ? r.mergedInto : null,
    updatedAt: r.updatedAt,
  };
  const parsed = FindingViewSchema.safeParse(view);
  if (parsed.success) return { ...parsed.data, ...shown(parsed.data) };
  const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '$'))].join(', ');
  throw new ApiFailure(apiError('internal', `finding ${r.id} (${r.state}) thiếu hoặc sai dữ liệu: ${fields}`, { reason: 'finding_invalid' }));
}

export function sessionFindings(db: Db, input: Input): FindingsPage {
  if (!db.prepare('SELECT 1 AS ok FROM sessions WHERE id = ?').get(input.sessionId)) {
    throw new ApiFailure(apiError('not_found', `không có session ${input.sessionId}`));
  }
  const where = ['f.session_id = ?'];
  const params: (string | number)[] = [input.sessionId];
  if (input.states) {
    where.push(`f.state IN (${input.states.map(() => '?').join(', ')})`);
    params.push(...input.states);
  }
  if (input.cursor) {
    where.push('f.id > ?');
    params.push(input.cursor);
  }
  const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY f.id LIMIT ?`).all<Row>(...params, input.limit + 1);
  const page = rows.slice(0, input.limit).map(toView);
  const last = page.at(-1);
  return { items: page, nextCursor: rows.length > input.limit && last ? last.id : null };
}

/** Query đọc, không ghi gì: đăng ký ở mọi router của engine (khác command người tham gia, INV-10). */
export function registerFindingsQuery(router: KernelRouter): void {
  router.handle('session.findings', (input) => sessionFindings(router.services.db, input));
}
