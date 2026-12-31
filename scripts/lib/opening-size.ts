// Số byte JS + CSS mà app nạp lúc mở (T-05-64): khung, màn đầu tiên và chữ của một ngôn ngữ (ngôn ngữ nặng nhất).
// Đọc `manifest.json` của Vite nên không phụ thuộc tên tệp đã băm. Màn khác, ô soạn, hộp thoại nạp sau không tính ở đây.
import fs from 'node:fs';
import path from 'node:path';

export const MANIFEST = '.vite/manifest.json';
/** Khung và màn mặc định (Sessions). Đổi màn mặc định hay đổi tên file thì sửa ở đây; thiếu một mục là lỗi, không đo hụt. */
export const OPENING_ENTRIES = ['index.html', 'src/screens/sessions/index.tsx', 'src/screens/sessions/SessionsBody.tsx'];
const TEXTS = /^aidev-strings-/;

interface Chunk {
  file: string;
  imports?: string[];
  css?: string[];
}

/** `null` = bản build không có manifest (chạy `vite build` thường). */
export function openingBytes(dist: string): number | null {
  const file = path.join(dist, MANIFEST);
  if (!fs.existsSync(file)) return null;
  const chunks = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Chunk>;
  const size = (f: string): number => fs.statSync(path.join(dist, f)).size;
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = chunks[key];
    if (!chunk) throw new Error(`manifest của apps/ui không có "${key}": xem lại OPENING_ENTRIES trong scripts/lib/opening-size.ts`);
    for (const f of [chunk.file, ...(chunk.css ?? [])]) files.add(f);
    chunk.imports?.forEach(visit);
  };
  OPENING_ENTRIES.forEach(visit);
  const texts = Object.entries(chunks).filter(([key]) => TEXTS.test(key)).map(([, chunk]) => size(chunk.file));
  if (texts.length === 0) throw new Error('manifest của apps/ui không có tệp chữ theo ngôn ngữ: xem lại splitLocales trong apps/ui/vite-bundle.ts');
  return [...files].reduce((sum, f) => sum + size(f), Math.max(...texts));
}
