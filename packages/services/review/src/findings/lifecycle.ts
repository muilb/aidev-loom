// Vòng đời finding (02 §10.3, F06 T-06-12): tính chuyển trạng thái sau mỗi step run báo finding; phần ghi chạy trong
// transaction kết quả bước của lõi (INV-03, INV-18). `dismissed`, `merged_into` là trạng thái cuối: báo lại chỉ thêm
// occurrence, không mở lại.
import type { Db, Finding } from '@aidev/contracts';
import { newId, type FindingScope, type ReviewWrite, type StepRunRow } from '@aidev/kernel';
import { fingerprint } from './fingerprint.ts';

interface Row {
  id: string;
  state: string;
}

const LIVE = ['open', 'reopened', 'marked_resolved'] as const;
const REOPEN = new Set(['resolved', 'marked_resolved']);

/**
 * Finding báo lại có `id` (ref, F07 R2) → dùng nếu thuộc session và chưa ở trạng thái cuối; ref trỏ tới finding
 * `dismissed` / `merged_into` thì bỏ ref, tìm theo fingerprint (AC-07-20).
 */
function existing(db: Db, sessionId: string, f: Finding, fp: string): Row | undefined {
  const byId = f.id
    ? db.prepare("SELECT id, state FROM findings WHERE id = ? AND session_id = ? AND state NOT IN ('dismissed', 'merged_into')").get<Row>(f.id, sessionId)
    : undefined;
  return byId ?? db.prepare('SELECT id, state FROM findings WHERE session_id = ? AND fingerprint = ?').get<Row>(sessionId, fp);
}

function record(db: Db, sr: StepRunRow, f: Finding, now: number): string {
  const fp = fingerprint(f.source, f.file, f.message);
  const cur = existing(db, sr.sessionId, f, fp);
  let id: string;
  if (!cur) {
    id = newId(now);
    db.prepare(
      `INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    ).run(id, sr.sessionId, fp, f.file, f.line, f.severity, f.message, f.source, sr.id, sr.id, now, now);
  } else {
    id = cur.id;
    const reopen = REOPEN.has(cur.state);
    db.prepare('UPDATE findings SET line = ?, severity = ?, last_seen_run = ?, updated_at = ? WHERE id = ?').run(f.line, f.severity, sr.id, now, id);
    if (reopen) db.prepare("UPDATE findings SET state = 'reopened', resolved_in_run = NULL, resolved_by = NULL WHERE id = ?").run(id);
  }
  db.prepare('INSERT OR IGNORE INTO finding_occurrences (finding_id, step_run_id, severity, raw_json) VALUES (?, ?, ?, ?)')
    .run(id, sr.id, f.severity, JSON.stringify(f));
  return id;
}

/**
 * Finding `open` / `reopened` / `marked_resolved` cùng nguồn (đã từng được chính bước này báo) mà lần chạy này không
 * báo lại → `resolved`. Chỉ gọi khi bước chạy đủ phạm vi; `covered` có → chỉ finding thuộc các nguồn đã chạy hết.
 */
function resolveMissing(db: Db, sr: StepRunRow, seen: ReadonlySet<string>, covered: ReadonlySet<string> | null, now: number): void {
  const rows = db.prepare(
    `SELECT DISTINCT f.id AS id, f.source AS source FROM findings f
       JOIN finding_occurrences o ON o.finding_id = f.id JOIN step_runs r ON r.id = o.step_run_id
      WHERE f.session_id = ? AND r.step_id = ? AND f.state IN (${LIVE.map(() => '?').join(', ')})`,
  ).all<{ id: string; source: string }>(sr.sessionId, sr.stepId, ...LIVE);
  const upd = db.prepare("UPDATE findings SET state = 'resolved', resolved_in_run = ?, resolved_by = ?, updated_at = ? WHERE id = ?");
  for (const r of rows) {
    if (!seen.has(r.id) && (!covered || covered.has(r.source))) upd.run(sr.id, r.source === 'review' ? 'reviewer' : 'check', now, r.id);
  }
}

/**
 * Phần ghi cho một step run vừa xong (02 §10.3). `partial` (huỷ, lỗi môi trường) → chỉ ghi finding báo ra, không
 * `resolved`; `{ covered }` → chỉ `resolved` finding thuộc nguồn đã chạy hết (F08 R2).
 */
export function findingsWrite(sr: StepRunRow, reported: readonly Finding[], scope: FindingScope, now: () => number): ReviewWrite {
  return (db) => {
    const t = now();
    const seen = new Set(reported.map((f) => record(db, sr, f, t)));
    if (scope === 'full') resolveMissing(db, sr, seen, null, t);
    else if (scope !== 'partial') resolveMissing(db, sr, seen, new Set(scope.covered), t);
    return 'ok';
  };
}
