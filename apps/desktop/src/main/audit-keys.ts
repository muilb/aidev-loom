// Keyring HMAC của audit (T-16-12, ADR-007, spike S7): tệp `<AIDEV_HOME>/audit-keys.json`, mỗi khoá 32 byte ngẫu nhiên
// mã hoá bằng `safeStorage` (CHỈ API async — API đồng bộ đã deprecated ở Electron 45). Main giải mã rồi gửi cho engine
// qua kênh điều khiển (contracts/engine-wire.ts); engine giữ trong bộ nhớ. Không bao giờ lưu khoá rõ, không ghi đè
// một tệp đọc không được, không log vật liệu khoá. Không import electron: `Cipher` được tiêm vào (test chạy bằng Vitest).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';

/** Phần của `electron.safeStorage` (API async) mà keyring cần. */
export interface Cipher {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plain: string): Promise<Buffer>;
  decryptStringAsync(blob: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Hệ có hướng dẫn riêng khi không cất được khoá; vắng = hướng dẫn chung. */
  readonly help?: 'linux';
}

/** Máy không có chỗ cất khoá an toàn: là `no_safe_storage`, không phải mất khoá. */
export class NoSafeStorageError extends Error {}

export interface KeyFileEntry {
  id: string;
  createdAt: string;
  retiredAt?: string;
  /** base64 của `safeStorage.encryptStringAsync(hex(khoá))`. */
  blob: string;
}

export interface KeyFile {
  version: 1;
  activeKeyId: string;
  keys: KeyFileEntry[];
}

export const KEY_FILE = 'audit-keys.json';
export const KEY_BYTES = 32;

/**
 * Trạng thái keyring phía main:
 * - `ok`: khoá active giải mã được (có thể vài khoá cũ đã mất — `lost`, chỉ ảnh hưởng verify đoạn cũ);
 * - `active_key_lost`: khoá active không giải mã được, hoặc tệp hỏng không đọc được (`file: 'unreadable'`);
 * - `no_safe_storage`: `isAsyncEncryptionAvailable()` false → không có keyring.
 */
export type KeyringLoad =
  | { status: 'ok'; file: KeyFile; ring: AuditKeyring; lost: string[]; created: boolean; reEncrypted: number }
  | { status: 'active_key_lost'; file: KeyFile | 'unreadable'; ring: AuditKeyring | null; lost: string[] }
  | { status: 'no_safe_storage' };

const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function newKeyId(now: Date, rnd: Buffer = randomBytes(3)): string {
  return `k${now.toISOString().slice(0, 10).replaceAll('-', '')}-${rnd.toString('hex')}`;
}

export function keyFilePath(home: string): string {
  return path.join(home, KEY_FILE);
}

/**
 * Ghi thay tệp: tmp → (tệp cũ → `.prev`) → tmp thành tệp chính → xoá `.prev`. Không `rename` đè lên tệp đang có:
 * trên Windows có phần mềm bảo vệ, `MoveFileEx(REPLACE_EXISTING)` lên tệp vừa ghi bị treo tới ~20 s (đo trên máy dev),
 * còn đổi sang tên chưa có thì tức thì. Crash giữa chừng → luôn còn tệp chính hoặc `.prev` (xem `recoverPrev`).
 */
export function writeAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const prev = `${file}.prev`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  if (fs.existsSync(file)) {
    fs.rmSync(prev, { force: true });
    fs.renameSync(file, prev);
  }
  fs.renameSync(tmp, file);
  fs.rmSync(prev, { force: true });
}

/** Crash sau khi đổi tệp cũ sang `.prev` mà chưa kịp đưa tệp mới vào → khôi phục, KHÔNG coi là "chưa có keyring". */
export function recoverPrev(file: string): void {
  const prev = `${file}.prev`;
  if (!fs.existsSync(file) && fs.existsSync(prev)) fs.renameSync(prev, file);
}

function isEntry(v: unknown): v is KeyFileEntry {
  const e = v as Partial<KeyFileEntry> | null;
  return (
    typeof e === 'object' && e !== null && typeof e.id === 'string' && ID_RE.test(e.id) &&
    typeof e.createdAt === 'string' && typeof e.blob === 'string' &&
    (e.retiredAt === undefined || typeof e.retiredAt === 'string')
  );
}

/** `null` = chưa có tệp; `'unreadable'` = có tệp nhưng hỏng / phiên bản lạ (không bao giờ ghi đè). */
export function readKeyFile(home: string): KeyFile | null | 'unreadable' {
  const file = keyFilePath(home);
  let text: string;
  try {
    recoverPrev(file);
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return 'unreadable';
  }
  try {
    const v = JSON.parse(text) as Partial<KeyFile>;
    const ids = Array.isArray(v.keys) ? v.keys.map((k: KeyFileEntry) => k?.id) : [];
    const ok =
      v.version === 1 && Array.isArray(v.keys) && v.keys.length > 0 && v.keys.every(isEntry) &&
      new Set(ids).size === ids.length && typeof v.activeKeyId === 'string' && ids.includes(v.activeKeyId);
    return ok ? (v as KeyFile) : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

async function seal(cipher: Cipher, key: Buffer): Promise<string> {
  return (await cipher.encryptStringAsync(key.toString('hex'))).toString('base64');
}

async function open(cipher: Cipher, e: KeyFileEntry): Promise<{ hex: string; reEncrypt: boolean } | null> {
  try {
    const out = await cipher.decryptStringAsync(Buffer.from(e.blob, 'base64'));
    return /^[0-9a-f]{64}$/i.test(out.result) ? { hex: out.result.toLowerCase(), reEncrypt: out.shouldReEncrypt } : null;
  } catch {
    return null;
  }
}

/**
 * Mở keyring; chưa có tệp → tạo khoá đầu tiên (`firstKey` chỉ dùng ở bản E2E để có khoá thử nghiệm đã biết,
 * AC-12-36; mặc định 32 byte ngẫu nhiên). Blob `shouldReEncrypt` → mã hoá lại và ghi tệp (ADR-007 Quyết định 7).
 */
export async function loadKeyring(
  home: string,
  cipher: Cipher,
  opts: { now?: Date; firstKey?: Buffer } = {},
): Promise<KeyringLoad> {
  if (!(await cipher.isAsyncEncryptionAvailable())) return { status: 'no_safe_storage' };
  const now = opts.now ?? new Date();
  const existing = readKeyFile(home);
  if (existing === 'unreadable') return { status: 'active_key_lost', file: 'unreadable', ring: null, lost: [] };
  if (existing === null) {
    const id = newKeyId(now);
    const key = opts.firstKey ?? randomBytes(KEY_BYTES);
    const file: KeyFile = { version: 1, activeKeyId: id, keys: [{ id, createdAt: now.toISOString(), blob: await seal(cipher, key) }] };
    writeAtomic(keyFilePath(home), file);
    return { status: 'ok', file, ring: { activeKeyId: id, keys: [{ id, keyHex: key.toString('hex') }] }, lost: [], created: true, reEncrypted: 0 };
  }
  const keys: AuditKeyring['keys'] = [];
  const entries: KeyFileEntry[] = [];
  const lost: string[] = [];
  let reEncrypted = 0;
  for (const e of existing.keys) {
    const opened = await open(cipher, e);
    if (!opened) lost.push(e.id);
    keys.push({ id: e.id, keyHex: opened?.hex ?? null });
    if (opened?.reEncrypt) {
      reEncrypted++;
      entries.push({ ...e, blob: await seal(cipher, Buffer.from(opened.hex, 'hex')) });
    } else entries.push(e);
  }
  const file: KeyFile = reEncrypted > 0 ? { ...existing, keys: entries } : existing;
  if (reEncrypted > 0) writeAtomic(keyFilePath(home), file);
  const ring: AuditKeyring = { activeKeyId: existing.activeKeyId, keys };
  if (lost.includes(existing.activeKeyId)) return { status: 'active_key_lost', file, ring, lost };
  return { status: 'ok', file, ring, lost, created: false, reEncrypted };
}

/**
 * Thêm khoá mới làm active, khoá active cũ được đánh `retiredAt` (giữ lại để verify chuỗi cũ, ADR-007 Quyết định 4).
 * Tệp hỏng (`'unreadable'`) → đổi tên thành `audit-keys.json.unreadable-<ts>` (không xoá, không ghi đè) rồi tạo tệp mới.
 * Trả keyring mới cho engine: khoá cũ giải mã được giữ vật liệu, khoá mất là `null`. `beforeWrite` chạy ngay trước khi
 * đụng tới tệp (sau bước mã hoá bất đồng bộ); ném lỗi → không đổi gì trên đĩa.
 */
export async function addKey(
  home: string,
  cipher: Cipher,
  current: { file: KeyFile | 'unreadable'; ring: AuditKeyring | null },
  now = new Date(),
  beforeWrite: () => void = () => undefined,
): Promise<{ file: KeyFile; ring: AuditKeyring }> {
  const id = newKeyId(now);
  const key = randomBytes(KEY_BYTES);
  const entry: KeyFileEntry = { id, createdAt: now.toISOString(), blob: await seal(cipher, key) };
  const target = keyFilePath(home);
  let file: KeyFile;
  let oldKeys: AuditKeyring['keys'] = [];
  beforeWrite();
  if (current.file === 'unreadable') {
    if (fs.existsSync(target)) fs.renameSync(target, `${target}.unreadable-${now.getTime()}`);
    file = { version: 1, activeKeyId: id, keys: [entry] };
  } else {
    const prev = current.file;
    const retired = prev.keys.map((k) => (k.id === prev.activeKeyId && !k.retiredAt ? { ...k, retiredAt: now.toISOString() } : k));
    file = { version: 1, activeKeyId: id, keys: [...retired, entry] };
    oldKeys = current.ring?.keys ?? prev.keys.map((k) => ({ id: k.id, keyHex: null }));
  }
  writeAtomic(target, file);
  return { file, ring: { activeKeyId: id, keys: [...oldKeys, { id, keyHex: key.toString('hex') }] } };
}
