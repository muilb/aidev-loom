// Bản cài chép luôn `node` đang chạy, nên mọi máy đóng gói phải dùng đúng một phiên bản, ghi ở `apps/station/.node-version`. CI đọc cùng file.
import fs from 'node:fs';
import path from 'node:path';

const FILE = path.resolve(import.meta.dirname, '..', '.node-version');

export const pinnedNode = (): string => fs.readFileSync(FILE, 'utf8').trim();

/** Khác phiên bản thì dừng, không tự tải: người đóng gói tự cài đúng bản. */
export function requireNode(running: string, pinned: string): void {
  if (running === pinned) return;
  throw new Error(`Bản cài trạm phải đóng gói bằng Node ${pinned} (apps/station/.node-version), máy này đang chạy Node ${running}. Cài đúng bản đó rồi chạy lại.`);
}
