// Tập lệnh cần tin cậy (F12 R2, INV-21): hash tất định của danh sách lệnh, không phụ thuộc thứ tự khai báo.
import { createHash } from 'node:crypto';
import type { TrustCommand } from '@aidev/contracts';

const key = (c: TrustCommand) => `${c.kind}\u0000${c.name}\u0000${c.file}`;

/** Sắp theo (kind, name, file) để hash không đổi khi chỉ đổi thứ tự trong file. */
export function sortCommands(commands: readonly TrustCommand[]): TrustCommand[] {
  return [...commands].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** SHA-256 hex của tập lệnh (chỉ các trường quyết định hành vi: kind, name, run, file, env). Lệnh không có `env` cho đúng hash cũ, nên không phải tin cậy lại. */
export function commandsHash(commands: readonly TrustCommand[]): string {
  const canonical = JSON.stringify(sortCommands(commands).map((c) => [c.kind, c.name, c.run, c.file, ...(c.env ? [c.env] : [])]));
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
