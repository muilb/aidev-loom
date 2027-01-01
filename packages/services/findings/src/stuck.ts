// Phát hiện kẹt (F07 R6): hai lần review trượt liên tiếp của cùng một bước còn mở đúng một tập finding → sửa thêm vòng nữa cũng vậy.
import type { Db } from '@aidev/contracts';
import type { StepRunRow } from '@aidev/kernel';
import { kept, type Row } from './lifecycle.ts';

/** Finding mà step run báo ra và người dùng chưa bỏ qua; finding đã gộp từ đó tới nay tính là finding được giữ (F07 R5). */
function openInRun(db: Db, stepRunId: string): string {
  const said = db.prepare('SELECT DISTINCT f.id AS id, f.state AS state FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id WHERE o.step_run_id = ?').all<Row>(stepRunId);
  const now = said.map((f) => kept(db, f)).filter((f) => f !== undefined && f.state !== 'dismissed');
  return [...new Set(now.map((f) => f?.id))].sort().join();
}

/**
 * Gọi sau khi đã ghi finding của `sr`, bước này vừa trượt vì chưa đạt. Lần trước = lần gần nhất bước này cho ra kết quả; lần bị huỷ,
 * lỗi môi trường hay reviewer không ra kết quả thì không tính. Người dùng vừa bỏ qua hoặc mở lại một finding của hai lần đó → tập đã đổi, chưa phải kẹt.
 */
export function isStuck(db: Db, sr: StepRunRow): boolean {
  const prev = db.prepare(
    `SELECT id, state, ended_at AS endedAt FROM step_runs
      WHERE session_id = ? AND step_id = ? AND id < ? AND (state = 'passed' OR (state = 'failed' AND reason IN ('step_failed', 'stuck')
              AND EXISTS (SELECT 1 FROM finding_occurrences o WHERE o.step_run_id = step_runs.id)))
      ORDER BY id DESC LIMIT 1`,
  ).get<{ id: string; state: string; endedAt: number }>(sr.sessionId, sr.stepId, sr.id);
  if (prev?.state !== 'failed') return false;
  const now = openInRun(db, sr.id);
  if (now === '' || now !== openInRun(db, prev.id)) return false;
  return !db.prepare(
    `SELECT 1 AS found FROM events WHERE session_id = ? AND type IN ('finding_dismissed', 'finding_reopened') AND ts >= ?
        AND json_extract(payload_json, '$.findingId') IN (SELECT finding_id FROM finding_occurrences WHERE step_run_id IN (?, ?)) LIMIT 1`,
  ).get(sr.sessionId, prev.endedAt, sr.id, prev.id);
}
