// File log của trạm khi chạy bằng Task Scheduler (T-17-75). Trạm lỗi thì Windows gọi lại mãi, nên file phải có giới hạn.
import fs from 'node:fs';

/** Quá cỡ này thì file đang ghi thành `<tên>.1`, đè bản `.1` trước: hai file cộng lại không quá khoảng hai lần cỡ này. */
export const LOG_MAX_BYTES = 1024 * 1024;

export function appendLog(file: string, line: string, now: number): void {
  try {
    if (fs.statSync(file).size >= LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`);
  } catch {
    // Chưa có file, hoặc file đang mở ở chương trình khác nên chưa đổi tên được: ghi tiếp, lần sau thử lại.
  }
  fs.appendFileSync(file, `${new Date(now).toLocaleString('sv-SE')} ${line}\n`, { mode: 0o600 });
}
