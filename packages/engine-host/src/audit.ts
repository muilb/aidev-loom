// Cổng của engine-host cho service-audit (F13 R3, R4; T-13-03): đọc neo `logs/audit-anchors.log` mà `anchorFileSink` ghi.
import fs from 'node:fs';
import type { AnchorSource } from '@aidev/service-audit';

/** Neo hợp lệ: `id` nguyên dương, `hash` 64 ký tự hex. */
function anchorOf(line: string): { id: number; hash: string } | null {
  try {
    const v = JSON.parse(line) as { id?: unknown; hash?: unknown };
    if (typeof v.id !== 'number' || !Number.isSafeInteger(v.id) || v.id <= 0) return null;
    if (typeof v.hash !== 'string' || !/^[0-9a-f]{64}$/.test(v.hash)) return null;
    return { id: v.id, hash: v.hash };
  } catch {
    return null;
  }
}

/** Đọc file neo mỗi lần `read()` (job verify gọi một lần lúc bắt đầu): bỏ dòng hỏng, file thiếu / không đọc được → `[]`. */
export function anchorFileReader(file: string): AnchorSource {
  return {
    read() {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        return [];
      }
      return text.split(/\r?\n/).flatMap((l) => {
        const a = l.trim() === '' ? null : anchorOf(l);
        return a ? [a] : [];
      });
    },
  };
}
