// Vòng đời finding (02 §10.3, F06 T-06-12): tính chuyển trạng thái sau mỗi step run báo finding; phần ghi chạy trong
// transaction kết quả bước của lõi (INV-03, INV-18). `dismissed` là trạng thái cuối: báo lại chỉ thêm occurrence, không mở
// lại. Báo lại finding đã gộp (`merged_into`) thì tính cho finding được giữ (F07 R5).
import { type Db, type Finding } from '@aidev/contracts';
import { newId, type FindingScope, type ReviewWrite, type StepRunRow } from '@aidev/kernel';
import { rankOf, severityRank } from './feedback.ts';
import { fingerprint } from './fingerprint.ts';

/** Finding một bước báo ra. `reporter`: khoá của reviewer trong bước `review` (F07 R5); vắng = bước chỉ có một nguồn báo. */
export type ReportedFinding = Finding & { readonly reporter?: string };

export interface Row {
  id: string;
  state: string;
}

const LIVE = ['open', 'reopened', 'marked_resolved'] as const;
const REOPEN = new Set(['resolved', 'marked_resolved']);

/** Finding được giữ sau khi gộp, đi hết chuỗi `merged_into`. Chuỗi hỏng (thiếu đích, trỏ vòng) → chính `row`. */
export function kept(db: Db, row: Row | undefined): Row | undefined {
  if (row?.state !== 'merged_into') return row;
  return db.prepare(
    `WITH RECURSIVE chain(id, state, next) AS (
       SELECT id, state, merged_into FROM findings WHERE id = ?
       UNION SELECT f.id, f.state, f.merged_into FROM findings f JOIN chain c ON c.state = 'merged_into' AND f.id = c.next
     ) SELECT id, state FROM chain WHERE state <> 'merged_into'`,
  ).get<Row>(row.id) ?? row;
}

/**
 * Finding báo lại có `id` (ref, F07 R2) → dùng nếu thuộc session và chưa ở trạng thái cuối; ref trỏ tới finding
 * `dismissed` / `merged_into` thì bỏ ref, tìm theo fingerprint (AC-07-20), rồi đi tới finding được giữ.
 */
export function existing(db: Db, sessionId: string, f: Finding, fp: string): Row | undefined {
  const byId = f.id
    ? db.prepare("SELECT id, state FROM findings WHERE id = ? AND session_id = ? AND state NOT IN ('dismissed', 'merged_into')").get<Row>(f.id, sessionId)
    : undefined;
  return byId ?? kept(db, db.prepare('SELECT id, state FROM findings WHERE session_id = ? AND fingerprint = ?').get<Row>(sessionId, fp));
}

/**
 * Finding được giữ mà `sameAs` trỏ tới. Phép gộp luôn giữ finding đã lưu, hoặc finding mới được báo trước, nên lúc ghi
 * finding trùng thì nó đã có trong DB.
 */
function keeperOf(db: Db, sessionId: string, sameAs: string | undefined): Row | undefined {
  if (sameAs === undefined) return undefined;
  return kept(db, db.prepare('SELECT id, state FROM findings WHERE session_id = ? AND (id = ? OR fingerprint = ?)').get<Row>(sessionId, sameAs, sameAs));
}

/**
 * Ghi một lần báo. Có `sameAs` (F07 R5) → finding này thành `merged_into`, lần báo tính cho finding được giữ; một trong
 * hai vừa bị người dùng bỏ qua lúc review đang chạy thì không gộp, để `dismissed` vẫn là trạng thái cuối. `top`: mức
 * nặng nhất đã thấy của từng finding trong step run này; dòng và mức của finding theo lần báo nặng nhất.
 */
function record(db: Db, sr: StepRunRow, { sameAs, ...f }: ReportedFinding, top: Map<string, number>, now: number): void {
  let fp = fingerprint(f.source, f.file, f.message);
  let own = existing(db, sr.sessionId, f, fp);
  // Finding dự phòng trùng chữ với cái đã bỏ qua vẫn là lỗi mới (F06 R18): nếu không, bỏ qua một lần là không bao giờ thấy lại.
  if (f.fallback && own?.state === 'dismissed') [fp, own] = [fingerprint(f.source, f.file, `${f.message}\n${sr.id}`), undefined];
  const keeper = keeperOf(db, sr.sessionId, sameAs);
  const apart = keeper === undefined || keeper.id === own?.id || keeper.state === 'dismissed' || own?.state === 'dismissed';
  const into = apart ? null : keeper.id;
  const insert = (): string => {
    const id = newId(now);
    db.prepare(
      `INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, merged_into, first_seen_run, last_seen_run, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, sr.sessionId, fp, f.file, f.line, f.severity, f.message, f.source, into === null ? 'open' : 'merged_into', into, sr.id, sr.id, now, now);
    return id;
  };
  if (into !== null) {
    if (!own) insert();
    else db.prepare("UPDATE findings SET state = 'merged_into', merged_into = ?, updated_at = ? WHERE id = ?").run(into, now, own.id);
  }
  const cur = into === null ? own : keeper;
  const rank = rankOf(f.severity);
  let id: string;
  if (!cur) {
    id = insert();
  } else {
    id = cur.id;
    const reopen = REOPEN.has(cur.state);
    if (rank < (top.get(id) ?? Infinity)) {
      db.prepare('UPDATE findings SET line = ?, severity = ?, last_seen_run = ?, updated_at = ? WHERE id = ?').run(f.line, f.severity, sr.id, now, id);
    }
    if (reopen) db.prepare("UPDATE findings SET state = 'reopened', resolved_in_run = NULL, resolved_by = NULL WHERE id = ?").run(id);
  }
  top.set(id, Math.min(rank, top.get(id) ?? Infinity));
  db.prepare(
    `INSERT INTO finding_occurrences (finding_id, step_run_id, reporter, severity, raw_json) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (finding_id, step_run_id, reporter) DO UPDATE SET severity = excluded.severity, raw_json = excluded.raw_json
      WHERE ${severityRank('excluded.severity')} < ${severityRank('finding_occurrences.severity')}`,
  ).run(id, sr.id, f.reporter ?? '', f.severity, JSON.stringify(f));
}

/**
 * Finding `open` / `reopened` / `marked_resolved` cùng nguồn (đã từng được chính bước này báo) mà lần chạy này không
 * báo lại → `resolved`. Chỉ gọi khi bước chạy đủ phạm vi, với phần được xét của `scope`.
 */
function resolveMissing(db: Db, sr: StepRunRow, seen: ReadonlyMap<string, number>, scope: Exclude<FindingScope, 'partial'>, now: number): void {
  const covered = scope !== 'full' && 'covered' in scope ? new Set<string>(scope.covered) : null;
  const except = new Set(scope !== 'full' && 'except' in scope ? scope.except : []);
  const rows = db.prepare(
    `SELECT DISTINCT f.id AS id, f.source AS source FROM findings f
       JOIN finding_occurrences o ON o.finding_id = f.id JOIN step_runs r ON r.id = o.step_run_id
      WHERE f.session_id = ? AND r.step_id = ? AND f.state IN (${LIVE.map(() => '?').join(', ')})`,
  ).all<{ id: string; source: string }>(sr.sessionId, sr.stepId, ...LIVE);
  const upd = db.prepare("UPDATE findings SET state = 'resolved', resolved_in_run = ?, resolved_by = ?, updated_at = ? WHERE id = ?");
  for (const r of rows) {
    if (!seen.has(r.id) && !except.has(r.id) && (!covered || covered.has(r.source))) upd.run(sr.id, r.source === 'review' || r.source.startsWith('agent:') ? 'reviewer' : 'check', now, r.id);
  }
}

/**
 * Finding mà Jev được phép quyết và thấy đã xử lý ở đầu lần chạy này → `marked_resolved` (F07 R9). Lõi ghi bản ghi
 * quyết định trước, cùng transaction (INV-16). Trạng thái tạm: phần sau chốt lại theo reviewer. Reviewer không xong
 * thì không đánh dấu, để finding vẫn vào prompt và được hỏi lại ở lần review sau.
 */
function markResolved(db: Db, sr: StepRunRow, now: number): void {
  db.prepare(
    `UPDATE findings SET state = 'marked_resolved', updated_at = ? WHERE session_id = ? AND state IN ('open', 'reopened') AND id IN (
       SELECT subject_id FROM decisions WHERE step_run_id = ? AND point = 'review.finding_resolved' AND subject_type = 'finding' AND label = 'yes' AND cause IS NULL)`,
  ).run(now, sr.sessionId, sr.id);
}

/**
 * Phần ghi cho một step run vừa xong (02 §10.3). `partial` (huỷ, lỗi môi trường) → chỉ ghi finding báo ra, không
 * `resolved`; `{ covered }` → chỉ `resolved` finding thuộc nguồn đã chạy hết (F08 R2); `{ except }` → trừ các finding đó (F06 R20).
 */
export function findingsWrite(sr: StepRunRow, reported: readonly ReportedFinding[], scope: FindingScope, now: () => number): ReviewWrite {
  return (db) => {
    const t = now();
    const seen = new Map<string, number>();
    if (scope !== 'partial') markResolved(db, sr, t);
    for (const f of reported) record(db, sr, f, seen, t);
    if (scope !== 'partial') resolveMissing(db, sr, seen, scope, t);
    return 'ok';
  };
}
