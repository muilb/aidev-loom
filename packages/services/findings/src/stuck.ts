// Phát hiện kẹt (F07 R6): hai lần review trượt liên tiếp của cùng một bước còn mở đúng một tập finding → sửa thêm vòng nữa cũng vậy.
import type { Db } from '@aidev/contracts';
import type { StepRunRow } from '@aidev/kernel';

/** Finding mà step run báo ra và người dùng chưa bỏ qua. */
const OPEN_IN_RUN = `SELECT o.finding_id FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
  WHERE o.step_run_id = ? AND f.state <> 'dismissed'`;

/**
 * Gọi sau khi đã ghi finding của `sr`, bước này vừa trượt vì chưa đạt. Lần trước = lần gần nhất bước này cho ra kết quả; lần bị huỷ
 * hay lỗi môi trường không tính. Người dùng vừa bỏ qua hoặc mở lại một finding của hai lần đó → tập đã đổi, chưa phải kẹt.
 */
export function isStuck(db: Db, sr: StepRunRow): boolean {
  const prev = db.prepare(
    `SELECT id, state, ended_at AS endedAt FROM step_runs
      WHERE session_id = ? AND step_id = ? AND id < ? AND (state = 'passed' OR (state = 'failed' AND reason IN ('step_failed', 'stuck')))
      ORDER BY id DESC LIMIT 1`,
  ).get<{ id: string; state: string; endedAt: number }>(sr.sessionId, sr.stepId, sr.id);
  if (prev?.state !== 'failed') return false;
  const open = (id: string) => db.prepare(`${OPEN_IN_RUN} GROUP BY o.finding_id ORDER BY o.finding_id`).all<{ finding_id: string }>(id).map((r) => r.finding_id);
  const now = open(sr.id);
  if (now.length === 0 || now.join() !== open(prev.id).join()) return false;
  return !db.prepare(
    `SELECT 1 AS found FROM events WHERE session_id = ? AND type IN ('finding_dismissed', 'finding_reopened') AND ts >= ?
        AND json_extract(payload_json, '$.findingId') IN (SELECT finding_id FROM finding_occurrences WHERE step_run_id IN (?, ?)) LIMIT 1`,
  ).get(sr.sessionId, prev.endedAt, sr.id, prev.id);
}
