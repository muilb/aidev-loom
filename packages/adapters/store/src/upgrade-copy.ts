// Chép `aidev.db` trước khi nâng cấu trúc dữ liệu (F16 R32, T-16-73), để quay lại được bản app trước. Dùng backup API của SQLite:
// gồm cả phần còn trong WAL và giữ nguyên `rowid` (`memory_fts` nối với `memory_units` bằng `rowid`, mà tài liệu SQLite không hứa `VACUUM` giữ số đó).
// Gọi khi đang giữ khoá engine. Không chép được thì vẫn nâng: bên gọi báo cho người dùng.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { schemaVersion } from './migrate.ts';
import { MIGRATIONS } from './migrations/index.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
export const UPGRADE_COPY_LIMITS = { keep: 2, maxAgeMs: 30 * DAY_MS, pagesPerStep: 5000 } as const;

/** Tên bản chép: số cấu trúc cũ và giờ UTC lúc chép. Thời gian đọc từ tên, vì chép file qua lại thì giờ của file đổi. */
const COPY_NAME = /^aidev-v(\d+)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.db$/;
const PARTIAL_NAME = /^aidev-v\d+-.*Z\.db\.partial$/;
interface Copy { name: string; version: number; at: number }

function listCopies(dir: string): Copy[] {
  return fs.readdirSync(dir).flatMap((name) => {
    const [, version, day, h, m, s] = COPY_NAME.exec(name) ?? [];
    return day === undefined ? [] : [{ name, version: Number(version), at: Date.parse(`${day}T${h}:${m}:${s}Z`) }];
  }).sort((a, b) => b.at - a.at || b.version - a.version);
}

/** Bỏ bản dở dang và bản quá hạn. Chạy mỗi lần mở app, không chỉ lúc nâng. */
function sweep(dir: string, now: number): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) if (PARTIAL_NAME.test(name)) fs.rmSync(path.join(dir, name), { force: true });
  for (const c of listCopies(dir)) if (now - c.at > UPGRADE_COPY_LIMITS.maxAgeMs) fs.rmSync(path.join(dir, c.name), { force: true });
}

/**
 * Giữ bản mới nhất của hai số cấu trúc gần nhất và của số thấp nhất. Mỗi migration một transaction nên tắt ngang giữa chừng để lại
 * số trung gian, không bản app nào đã phát mở được; số thấp nhất là của bản app trước lúc nâng.
 */
function prune(dir: string): void {
  const copies = listCopies(dir);
  const newest = copies.filter((c, i) => copies.findIndex((x) => x.version === c.version) === i);
  const lowest = Math.min(...newest.map((c) => c.version));
  const kept = new Set(newest.filter((c, i) => i < UPGRADE_COPY_LIMITS.keep || c.version === lowest));
  for (const c of copies) if (!kept.has(c)) fs.rmSync(path.join(dir, c.name), { force: true });
}

const sizeOf = (file: string): number => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
function freeBytes(dir: string): number {
  const { bavail, bsize } = fs.statfsSync(dir);
  return bavail * bsize;
}

async function writeCopy(raw: Database.Database, file: string, target: string, free: (dir: string) => number): Promise<void> {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Chừa thêm một lần cỡ dữ liệu cho chính việc nâng: thà không có bản chép còn hơn chép xong thì không nâng được.
  if (free(dir) < 2 * (sizeOf(file) + sizeOf(`${file}-wal`))) throw new Error('store: không đủ chỗ để chép dữ liệu trước khi nâng');
  const partial = `${target}.partial`;
  try {
    // Tạo file rỗng với đúng quyền của file gốc trước, để không có lúc nào bản chép mở rộng hơn.
    const mode = fs.statSync(file).mode & 0o777;
    fs.writeFileSync(partial, '', { mode });
    fs.chmodSync(partial, mode);
    await raw.backup(partial, { progress: () => UPGRADE_COPY_LIMITS.pagesPerStep });
    const fd = fs.openSync(partial, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(partial, target);
  } catch (e) {
    fs.rmSync(partial, { force: true });
    throw e;
  }
}

export interface UpgradeCopyOptions {
  /** DB của app. Chưa có file thì không làm gì. */
  file: string;
  dir: string;
  now: number;
  onError(err: unknown): void;
  /** Số cấu trúc mà bản app này nâng tới; mặc định bản mới nhất. */
  latest?: number;
  free?: (dir: string) => number;
  /** Ngay trước khi chép (chỉ khi cần chép). Việc chép chặn cả tiến trình, nên hẹn giờ nào cũng phải nằm ở phía ngoài (F16 R32). */
  onStart?: () => void | Promise<void>;
}

/** `failed` = cần nâng mà không giữ được bản cũ. DB không đọc được, hay mới hơn app → `none`: để lúc mở DB báo đúng lỗi. */
export async function copyBeforeUpgrade(opts: UpgradeCopyOptions): Promise<'none' | 'made' | 'failed'> {
  const { file, dir, now, onError, latest = MIGRATIONS.length, free = freeBytes, onStart } = opts;
  const tidy = (work: () => void): void => {
    try {
      work();
    } catch (e) {
      onError(e);
    }
  };
  tidy(() => sweep(dir, now));
  if (!fs.existsSync(file)) return 'none';
  let raw: Database.Database | undefined;
  try {
    let version: number;
    try {
      raw = new Database(file);
      version = schemaVersion(raw as never);
    } catch {
      return 'none';
    }
    if (version === 0 || version >= latest) return 'none';
    const stamp = new Date(now).toISOString().slice(0, 19).replaceAll(':', '-');
    // Báo hỏng thì vẫn chép: câu báo không được làm mất bản để quay lại.
    try {
      await onStart?.();
    } catch (e) {
      onError(e);
    }
    await writeCopy(raw, file, path.join(dir, `aidev-v${version}-${stamp}Z.db`), free);
    tidy(() => prune(dir));
    return 'made';
  } catch (e) {
    onError(e);
    return 'failed';
  } finally {
    raw?.close();
  }
}
