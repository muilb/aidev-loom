// Spike S7 — tệp keyring `<AIDEV_HOME>/audit-keys.json`: mỗi khoá HMAC 32 byte lưu dạng đã mã hoá bằng safeStorage (DPAPI).
// Chỉ main process gọi (safeStorage chỉ có ở main — 01 §2). `Cipher` được tiêm vào để test bằng Vitest không cần Electron.
// Electron 45: API đồng bộ (`encryptString`, `isEncryptionAvailable`) đã deprecated → dùng API async.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { KeyEntry, Keyring } from './chain.ts';

/** Hình dạng con của `electron.safeStorage` (API async) mà keystore cần. */
export interface Cipher {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plain: string): Promise<Buffer>;
  decryptStringAsync(blob: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface KeyFileEntry {
  id: string;
  createdAt: string;
  retiredAt?: string;
  /** base64 của `safeStorage.encryptStringAsync(hex(key))`. Không bao giờ lưu khoá rõ. */
  blob: string;
}

export interface KeyFile {
  version: 1;
  activeKeyId: string;
  keys: KeyFileEntry[];
}

export const KEY_FILE = 'audit-keys.json';
export const KEY_BYTES = 32;

export type LoadResult =
  | { kind: 'ok'; ring: Keyring; created: boolean; reEncrypted: number }
  /** Một số khoá cũ không giải mã được (blob hỏng). Khoá active còn → vẫn ký được; đoạn chuỗi cũ chỉ kiểm hash. */
  | { kind: 'degraded'; ring: Keyring; lost: string[] }
  /** Khoá active không giải mã được (đổi user/máy, mất `Local State`, blob hỏng) → cần `key_reset` có xác nhận của người dùng. */
  | { kind: 'active_key_lost'; ring: Keyring; lost: string[] }
  /** safeStorage không khả dụng → không ký được; không bao giờ rơi về lưu khoá rõ. */
  | { kind: 'unavailable' };

export function newKeyId(now: Date, rnd: Buffer = randomBytes(3)): string {
  return `k${now.toISOString().slice(0, 10).replaceAll('-', '')}-${rnd.toString('hex')}`;
}

function writeAtomic(file: string, data: KeyFile): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function readKeyFile(home: string): KeyFile | null {
  const file = path.join(home, KEY_FILE);
  if (!fs.existsSync(file)) return null;
  const v = JSON.parse(fs.readFileSync(file, 'utf8')) as KeyFile;
  if (v.version !== 1 || !Array.isArray(v.keys)) throw new Error(`${KEY_FILE}: phiên bản không hỗ trợ`);
  return v;
}

async function sealKey(cipher: Cipher, id: string, key: Buffer, now: Date): Promise<KeyFileEntry> {
  const blob = await cipher.encryptStringAsync(key.toString('hex'));
  return { id, createdAt: now.toISOString(), blob: blob.toString('base64') };
}

async function openKey(cipher: Cipher, e: KeyFileEntry): Promise<{ key: Buffer; reEncrypt: boolean } | null> {
  try {
    const out = await cipher.decryptStringAsync(Buffer.from(e.blob, 'base64'));
    const key = Buffer.from(out.result, 'hex');
    return key.length === KEY_BYTES ? { key, reEncrypt: out.shouldReEncrypt } : null;
  } catch {
    return null;
  }
}

/** Giải mã mọi khoá; khoá nào safeStorage báo `shouldReEncrypt` thì mã hoá lại và ghi tệp. */
async function toRing(home: string, file: KeyFile, cipher: Cipher): Promise<{ ring: Keyring; lost: string[]; reEncrypted: number }> {
  const keys = new Map<string, KeyEntry>();
  const lost: string[] = [];
  const entries: KeyFileEntry[] = [];
  let reEncrypted = 0;
  for (const e of file.keys) {
    const opened = await openKey(cipher, e);
    if (!opened) lost.push(e.id);
    keys.set(e.id, { id: e.id, key: opened?.key ?? null });
    if (opened?.reEncrypt) {
      reEncrypted++;
      entries.push({ ...e, blob: (await cipher.encryptStringAsync(opened.key.toString('hex'))).toString('base64') });
    } else entries.push(e);
  }
  if (reEncrypted > 0) writeAtomic(path.join(home, KEY_FILE), { ...file, keys: entries });
  return { ring: { activeKeyId: file.activeKeyId, keys }, lost, reEncrypted };
}

/** Mở keyring; chưa có tệp → sinh khoá 32 byte ngẫu nhiên đầu tiên. Không bao giờ ghi đè tệp đọc không được. */
export async function loadOrCreate(home: string, cipher: Cipher, now = new Date()): Promise<LoadResult> {
  if (!(await cipher.isAsyncEncryptionAvailable())) return { kind: 'unavailable' };
  const existing = readKeyFile(home);
  if (!existing) {
    fs.mkdirSync(home, { recursive: true });
    const id = newKeyId(now);
    const key = randomBytes(KEY_BYTES);
    writeAtomic(path.join(home, KEY_FILE), { version: 1, activeKeyId: id, keys: [await sealKey(cipher, id, key, now)] });
    return { kind: 'ok', ring: { activeKeyId: id, keys: new Map([[id, { id, key }]]) }, created: true, reEncrypted: 0 };
  }
  const { ring, lost, reEncrypted } = await toRing(home, existing, cipher);
  if (lost.includes(existing.activeKeyId)) return { kind: 'active_key_lost', ring, lost };
  if (lost.length > 0) return { kind: 'degraded', ring, lost };
  return { kind: 'ok', ring, created: false, reEncrypted };
}

/**
 * Thêm khoá mới, đặt làm active, đánh dấu khoá cũ `retiredAt`. Khoá cũ giữ lại để verify chuỗi cũ.
 * Thứ tự an toàn khi crash: (1) ghi tệp có khoá mới, (2) engine ghi event `key_rotated` / `key_reset`.
 * Crash giữa (1) và (2): khoá mới thừa trong tệp nhưng chuỗi vẫn dùng khoá cũ (verify theo chuỗi, không theo `activeKeyId`).
 */
export async function addKey(home: string, cipher: Cipher, now = new Date()): Promise<{ id: string; key: Buffer }> {
  const file = readKeyFile(home);
  if (!file) throw new Error('Chưa có keyring');
  const id = newKeyId(now);
  const key = randomBytes(KEY_BYTES);
  const keys = file.keys.map((k) => (k.id === file.activeKeyId ? { ...k, retiredAt: now.toISOString() } : k));
  writeAtomic(path.join(home, KEY_FILE), { version: 1, activeKeyId: id, keys: [...keys, await sealKey(cipher, id, key, now)] });
  return { id, key };
}

/** Dạng gửi qua MessagePort cho engine: hex, chỉ trong bộ nhớ, không log. */
export function exportForEngine(ring: Keyring): { activeKeyId: string; keys: { id: string; keyHex: string | null }[] } {
  return {
    activeKeyId: ring.activeKeyId,
    keys: [...ring.keys.values()].map((k) => ({ id: k.id, keyHex: k.key ? k.key.toString('hex') : null })),
  };
}

export function importInEngine(msg: ReturnType<typeof exportForEngine>): Keyring {
  return {
    activeKeyId: msg.activeKeyId,
    keys: new Map(msg.keys.map((k) => [k.id, { id: k.id, key: k.keyHex ? Buffer.from(k.keyHex, 'hex') : null }])),
  };
}
