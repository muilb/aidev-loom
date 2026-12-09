// Log kỹ thuật của main: mỗi dòng một JSON `{ t, event, data }` (t = ms từ lúc main khởi động).
// Smoke test bản phát hành (ADR-008) đọc file này. Không ghi secret vào đây.
import fs from 'node:fs';
import path from 'node:path';

export type Log = (event: string, data?: Record<string, unknown>) => void;

export function createLog(file: string, t0: number, now: () => number = Date.now): Log {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return (event, data = {}) => {
    const line = JSON.stringify({ t: now() - t0, event, data });
    try {
      fs.appendFileSync(file, `${line}\n`);
    } catch {
      // Không làm sập main vì không ghi được log (đĩa đầy, file bị khoá).
    }
  };
}
