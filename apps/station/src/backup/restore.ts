// Khôi phục một bản sao lưu (F17 R32). Làm trên bản chép, xong hết mới đổi chỗ; dữ liệu đang có được giữ lại dưới tên khác.
import fs from 'node:fs';
import path from 'node:path';
import { type Db, openDb } from '@aidev/adapter-store';
import { listDevices, openStationStore, renewEpoch } from '@aidev/station-board';
import { readBackupDir, requireHome, stationDbFile } from '../setup/home.ts';
import { openWithCopy, stampOf, type UpgradeReport } from './snapshot.ts';

export class NotABackupError extends Error {
  constructor(file: string, cause?: unknown) {
    super(file, { cause });
    this.name = 'NotABackupError';
  }
}

/** Kiểm trước khi chạy migration: file rỗng hay DB của chương trình khác mà chạy migration thì thành một trạm trống trông như thật. */
function assertStationDb(file: string): void {
  let db: Db | undefined;
  try {
    db = openDb(file);
    const intact = db.prepare('PRAGMA integrity_check').get<{ integrity_check: string }>()?.integrity_check === 'ok';
    const epoch = db.prepare("SELECT value FROM meta WHERE key = 'epoch'").get();
    db.prepare('SELECT COUNT(*) FROM claims').get();
    if (!intact || !epoch) throw new Error('station: bản sao lưu hỏng');
  } catch (e) {
    throw new NotABackupError(file, e);
  } finally {
    db?.close();
  }
}

/**
 * Phần của dữ liệu đang có mà bản cũ không được làm mất hiệu lực: khoá đã thu hồi. Trả máy vào trạm sau lúc chụp, phải mời lại; `null` khi
 * trạm đang trống, tức là khôi phục sang máy mới nên không biết gì về khoá.
 */
function carryAccess(current: Db, restored: Db): string[] | null {
  const known = new Set(listDevices(restored).map((d) => d.id));
  const devices = listDevices(current);
  if (devices.length === 0 && known.size > 0) return null;
  for (const d of devices) if (d.revokedAt !== null) restored.prepare('UPDATE devices SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?').run(d.revokedAt, d.id);
  return devices.filter((d) => d.revokedAt === null && !known.has(d.id)).map((d) => `${d.memberName} · ${d.name}`);
}

export interface Restored {
  /** Dữ liệu trước khi khôi phục; `null` = trước đó không có. */
  previous: string | null;
  /** `null` = dữ liệu đang có trống, mất hoặc hỏng, nên không biết khoá nào đã thu hồi sau lúc chụp. */
  toInviteAgain: string[] | null;
}

/** Trạm phải đang dừng; bên gọi giữ khoá của trạm. */
export function restoreBackup(dir: string, source: string, now: number, onUpgrade: UpgradeReport = () => undefined): Restored {
  requireHome(dir);
  const live = stationDbFile(dir);
  const next = `${live}.restoring`;
  const suffixes = ['', '-wal', '-shm'];
  for (const s of suffixes) fs.rmSync(`${next}${s}`, { force: true });
  if (!fs.existsSync(source)) throw new NotABackupError(source);
  fs.copyFileSync(source, next);
  fs.chmodSync(next, 0o600);
  try {
    assertStationDb(next);
  } catch (e) {
    for (const s of suffixes) fs.rmSync(`${next}${s}`, { force: true });
    throw e;
  }

  const restored = openStationStore(next, now);
  let toInviteAgain: string[] | null = null;
  try {
    const current = fs.existsSync(live) ? openWithCopy(live, readBackupDir(dir), now, onUpgrade) : undefined;
    try {
      toInviteAgain = current ? carryAccess(current, restored) : null;
    } finally {
      current?.close();
    }
  } catch {
    // DB đang có hỏng: đó thường là lý do phải khôi phục.
  }
  // Mã mời trong bản cũ có thể đã được dùng sau lúc chụp.
  restored.prepare('UPDATE invites SET used_at = ? WHERE used_at IS NULL').run(now);
  renewEpoch(restored, now);
  restored.close();

  const aside = path.join(dir, `station-before-restore-${stampOf(now)}.db`);
  const previous = fs.existsSync(live) ? aside : null;
  // Cả khi chỉ còn file `-wal`: SQLite sẽ ghép nó vào DB vừa khôi phục và làm hỏng.
  for (const s of suffixes) if (fs.existsSync(`${live}${s}`)) fs.renameSync(`${live}${s}`, `${aside}${s}`);
  fs.renameSync(next, live);
  return { previous, toInviteAgain };
}
