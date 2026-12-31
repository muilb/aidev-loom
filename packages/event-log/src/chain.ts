// Chuỗi hash + HMAC của bảng `events` (02 §10.2, ADR-007 Quyết định 3). Hàm thuần, không I/O.
// Viết lại từ spike S7 (`spikes/s7-safestorage/src/chain.ts`), ts là epoch ms như migration 001.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AuditKeyring } from '@aidev/contracts';

export const ROTATION_DOMAIN = 'aidev.key_rotated.v1';

/** Một dòng `events` (02 §10.1), tên cột đổi sang camelCase. */
export interface EventRow {
  id: number;
  ts: number;
  sessionId: string | null;
  type: string;
  actor: string;
  payloadJson: string;
  keyId: string;
  hashPrev: string;
  hash: string;
  mac: string;
}

/** Keyring đã giải mã trong bộ nhớ engine. `null` = khoá có trong tệp nhưng mất vật liệu. */
export interface Keyring {
  activeKeyId: string;
  keys: ReadonlyMap<string, Buffer | null>;
}

/** Chuyển thông điệp keyring (hex) thành Buffer. Không log, không giữ chuỗi hex. */
export function toKeyring(msg: AuditKeyring): Keyring {
  return {
    activeKeyId: msg.activeKeyId,
    keys: new Map(msg.keys.map((k) => [k.id, k.keyHex === null ? null : Buffer.from(k.keyHex, 'hex')])),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** JSON ổn định: khoá object sắp xếp đệ quy; `undefined` ở gốc thành `null`. */
export function canonical(value: unknown): string {
  return JSON.stringify(value === undefined ? null : value, (_k, v: unknown) => {
    if (!isPlainObject(v)) return v;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}

/** `hash = sha256(hash_prev ‖ canonical({id, ts, session_id, type, actor, payload_json, key_id}))`. */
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

/** Bằng chứng khoá mới: HMAC(khoá mới, domain ‖ from ‖ to ‖ hash_prev) — gắn khoá mới vào đúng vị trí chuỗi. */
export function rotationProof(newKey: Buffer, fromKeyId: string, toKeyId: string, hashPrev: string): string {
  return createHmac('sha256', newKey).update(`${ROTATION_DOMAIN}|${fromKeyId}|${toKeyId}|${hashPrev}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Đọc payload đã ghi; hỏng → object rỗng (verify sẽ báo qua hash). */
export function parsePayload(payloadJson: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(payloadJson);
    return isPlainObject(v) ? v : {};
  } catch {
    return {};
  }
}

/** Khoá ký event kế tiếp sau `row`, theo chuỗi (không theo `activeKeyId`, ADR-007 Quyết định 4). */
export function nextChainKey(row: Pick<EventRow, 'type' | 'keyId' | 'payloadJson'>): string {
  if (row.type !== 'key_rotated') return row.keyId;
  const to = parsePayload(row.payloadJson)['toKeyId'];
  return typeof to === 'string' ? to : row.keyId;
}

/** Niêm phong một dòng: tính hash rồi MAC bằng `key`. */
export function sealRow(base: Omit<EventRow, 'hash' | 'mac'>, key: Buffer): EventRow {
  const hash = computeHash(base);
  return { ...base, hash, mac: computeMac(key, hash) };
}
