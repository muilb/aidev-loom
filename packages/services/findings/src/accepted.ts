// Bước tự báo chưa đạt mà người đã bỏ qua hết lỗi (F06 R18): bước được tính là đạt. Chỉ đọc DB, gọi trong transaction kết quả bước.
import type { Db, Finding } from '@aidev/contracts';
import type { StepRunRow } from '@aidev/kernel';
import { fingerprint } from './fingerprint.ts';
import { existing } from './lifecycle.ts';

/**
 * Người vừa bỏ qua finding dự phòng của lần chạy trước và chưa có bước nào khác chạy từ đó. Lần trước = lần gần nhất bước này cho ra
 * kết quả; lần bị huỷ hay lỗi giữa chừng không có output nên không tính.
 */
function fallbackAccepted(db: Db, sr: StepRunRow): boolean {
  const prev = db.prepare(
    `SELECT id FROM step_runs WHERE session_id = ? AND step_id = ? AND id < ? AND output_json IS NOT NULL
        AND (state = 'passed' OR (state = 'failed' AND reason IN ('step_failed', 'stuck'))) ORDER BY id DESC LIMIT 1`,
  ).get<{ id: string }>(sr.sessionId, sr.stepId, sr.id);
  if (!prev) return false;
  if (db.prepare('SELECT 1 AS found FROM step_runs WHERE session_id = ? AND step_id <> ? AND id > ? AND id < ? LIMIT 1').get(sr.sessionId, sr.stepId, prev.id, sr.id)) return false;
  const said = db.prepare(
    `SELECT f.state AS state, json_extract(o.raw_json, '$.fallback') AS fallback
       FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id WHERE o.step_run_id = ?`,
  ).all<{ state: string; fallback: number | null }>(prev.id);
  return said.length > 0 && said.every((f) => f.state === 'dismissed' && f.fallback === 1);
}

/** Mọi finding vừa báo đang bị bỏ qua. Finding dự phòng không khớp theo chữ: việc bỏ qua nó chỉ có giá trị cho lần chạy kế tiếp. */
export function isAccepted(db: Db, sr: StepRunRow, reported: readonly Finding[]): boolean {
  if (reported.length === 0) return false;
  if (reported.some((f) => f.fallback)) return fallbackAccepted(db, sr);
  return reported.every((f) => existing(db, sr.sessionId, f, fingerprint(f.source, f.file, f.message))?.state === 'dismissed');
}
