// Spike S7 — prototype chuỗi hash + HMAC cho `events` (02 §10.2, 01 §6.2 L5, F13 R3/R4) có xoay khoá.
// Hàm thuần, không I/O. Không phải code kernel: kernel sẽ viết lại theo ADR-007 khi được duyệt.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);
export const ROTATION_DOMAIN = 'aidev.key_rotated.v1';

/** Một dòng `events` (02 §10.1) + cột đề xuất `key_id`. */
export interface EventRow {
  id: number;
  ts: string;
  sessionId: string | null;
  type: string;
  actor: string;
  payloadJson: string;
  keyId: string;
  hashPrev: string;
  hash: string;
  mac: string;
}

export type EventInput = Pick<EventRow, 'ts' | 'sessionId' | 'type' | 'actor'> & { payload: unknown };

/** Khoá đã giải mã. `key: null` = khoá đã mất (DPAPI không giải mã được) — chỉ còn kiểm được chuỗi hash. */
export interface KeyEntry {
  id: string;
  key: Buffer | null;
}

export interface Keyring {
  activeKeyId: string;
  keys: ReadonlyMap<string, KeyEntry>;
}

export interface ChainHead {
  lastId: number;
  lastHash: string;
  /** Khoá đang dùng để ký event kế tiếp (theo chuỗi, không theo keyring). */
  keyId: string | null;
}

export const EMPTY_HEAD: ChainHead = { lastId: 0, lastHash: GENESIS_HASH, keyId: null };

/** JSON ổn định: khoá object sắp xếp đệ quy. */
export function canonical(value: unknown): string {
  return JSON.stringify(value === undefined ? null : value, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

/** `hash = sha256(hash_prev ‖ canonical(row))`; `key_id` nằm trong phần băm để không tráo khoá được. */
export function computeHash(row: Omit<EventRow, 'hash' | 'mac'>): string {
  const body = canonical({
    id: row.id, ts: row.ts, session_id: row.sessionId, type: row.type, actor: row.actor,
    payload_json: row.payloadJson, key_id: row.keyId,
  });
  return createHash('sha256').update(row.hashPrev).update(body).digest('hex');
}

export function computeMac(key: Buffer, hash: string): string {
  return createHmac('sha256', key).update(hash).digest('hex');
}

/** Bằng chứng khoá mới: HMAC(khoá mới, domain ‖ from ‖ to ‖ hash_prev) — gắn khoá mới vào đúng vị trí trong chuỗi. */
export function rotationProof(newKey: Buffer, fromKeyId: string, toKeyId: string, hashPrev: string): string {
  return createHmac('sha256', newKey).update(`${ROTATION_DOMAIN}|${fromKeyId}|${toKeyId}|${hashPrev}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

function requireKey(ring: Keyring, id: string): Buffer {
  const k = ring.keys.get(id)?.key;
  if (!k) throw new Error(`Không có khoá ${id} để ký`);
  return k;
}

function seal(head: ChainHead, keyId: string, key: Buffer, input: EventInput): EventRow {
  const base = {
    id: head.lastId + 1, ts: input.ts, sessionId: input.sessionId, type: input.type, actor: input.actor,
    payloadJson: canonical(input.payload), keyId, hashPrev: head.lastHash,
  };
  const hash = computeHash(base);
  return { ...base, hash, mac: computeMac(key, hash) };
}

function advance(row: EventRow, keyId: string): ChainHead {
  return { lastId: row.id, lastHash: row.hash, keyId };
}

/** Ghi thêm một event miền, ký bằng khoá đang hiệu lực của chuỗi (hoặc khoá active của keyring nếu chuỗi rỗng). */
export function appendEvent(head: ChainHead, ring: Keyring, input: EventInput): { row: EventRow; head: ChainHead } {
  const keyId = head.keyId ?? ring.activeKeyId;
  const row = seal(head, keyId, requireKey(ring, keyId), input);
  return { row, head: advance(row, keyId) };
}

/**
 * Xoay khoá: event `key_rotated` ký (mac) bằng khoá CŨ và mang `proof` tính bằng khoá MỚI.
 * Từ event kế tiếp, chuỗi dùng khoá mới. Cả hai khoá phải có trong keyring.
 */
export function rotateKey(head: ChainHead, ring: Keyring, toKeyId: string, ts: string): { row: EventRow; head: ChainHead } {
  const fromKeyId = head.keyId ?? ring.activeKeyId;
  const proof = rotationProof(requireKey(ring, toKeyId), fromKeyId, toKeyId, head.lastHash);
  const payload = { fromKeyId, toKeyId, proof };
  const row = seal(head, fromKeyId, requireKey(ring, fromKeyId), { ts, sessionId: null, type: 'key_rotated', actor: 'system', payload });
  return { row, head: advance(row, toKeyId) };
}

/**
 * Khoá cũ mất (DPAPI hỏng / đổi user / đổi máy): không ký được bằng khoá cũ. Event `key_reset` ký bằng khoá MỚI,
 * ghi rõ khoá bị mất. Verify chấp nhận nó chỉ khi khoá đang hiệu lực thật sự không có trong keyring (key: null).
 */
export function resetKey(head: ChainHead, ring: Keyring, toKeyId: string, ts: string, reason: string): { row: EventRow; head: ChainHead } {
  const lostKeyId = head.keyId ?? '';
  const payload = { lostKeyId, toKeyId, reason };
  const row = seal(head, toKeyId, requireKey(ring, toKeyId), { ts, sessionId: null, type: 'key_reset', actor: 'system', payload });
  return { row, head: advance(row, toKeyId) };
}
