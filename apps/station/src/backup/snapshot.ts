// Sao lưu DB của trạm (F17 R32, R32b): mỗi ngày một bản ở thư mục khác, giữ 14 bản. Chỉ có DB, nên không bao giờ kèm khoá riêng của chứng chỉ.
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '@aidev/adapter-store';
import { assertPrivate, makePrivateDir } from '../setup/private-path.ts';

const KEEP = 14;
const CHECK_EVERY_MS = 60 * 60 * 1000;

/** `manual` = người giữ trạm bấm chụp. Giữ riêng 14 bản mỗi loại, để chụp tay nhiều lần không đẩy mất bản của các ngày trước. */
type Kind = 'daily' | 'manual';
/** Giờ máy đặt trạm, dạng dùng được trong tên file. */
export const stampOf = (now: number): string => new Date(now).toLocaleString('sv-SE').replace(' ', 'T').replaceAll(':', '-');
const nameOf = (kind: Kind, now: number): string => `station-${kind}-${kind === 'daily' ? stampOf(now).slice(0, 10) : stampOf(now)}.db`;
const BACKUP_NAME = /^station-(daily|manual)-\d{4}-\d{2}-\d{2}(T\d{2}-\d{2}-\d{2})?\.db$/;

/** Tên các bản sao lưu, mới nhất trước. File khác trong thư mục thì bỏ qua. */
export function listBackups(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const stamp = (name: string) => name.replace(/^station-[a-z]+-/, '');
  return fs.readdirSync(dir).filter((name) => BACKUP_NAME.test(name)).sort((a, b) => (stamp(a) < stamp(b) ? 1 : -1));
}

/** Thư mục có sẵn thì chỉ kiểm, không tự siết quyền: đó có thể là chỗ người giữ trạm dùng chung cho việc khác. */
function requireBackupDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    makePrivateDir(dir);
  }
  assertPrivate(dir);
}

/** Chụp một bản, trả đường dẫn. Trạm đang chạy vẫn chụp được. Ghi xong hẳn mới đổi sang tên thật, nên không có bản dở dang. */
export function writeBackup(db: Db, dir: string, kind: Kind, now: number): string {
  requireBackupDir(dir);
  const file = path.join(dir, nameOf(kind, now));
  const partial = `${file}.partial`;
  fs.rmSync(partial, { force: true });
  db.prepare('VACUUM INTO ?').run(partial);
  fs.chmodSync(partial, 0o600);
  const fd = fs.openSync(partial, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(partial, file);
  for (const old of listBackups(dir).filter((name) => name.startsWith(`station-${kind}-`)).slice(KEEP)) fs.rmSync(path.join(dir, old));
  return file;
}

/** Chụp bản của hôm nay nếu chưa có, rồi mỗi giờ xem lại. Lỗi thì báo và thử lại ở giờ sau; trạm vẫn chạy. Trả hàm dừng. */
export function startDailyBackup(db: Db, dir: string, onError: (error: unknown) => void, clock: () => number = Date.now): () => void {
  const check = (): void => {
    try {
      if (!fs.existsSync(path.join(dir, nameOf('daily', clock())))) writeBackup(db, dir, 'daily', clock());
    } catch (e) {
      onError(e);
    }
  };
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
