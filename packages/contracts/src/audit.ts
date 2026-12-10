// Khoá audit và giới hạn event (02 §10.2, F13 R2/R3/R4b, ADR-007).
// Keyring do main giải mã rồi gửi cho engine qua MessagePort; engine chỉ giữ trong bộ nhớ.
import { z } from 'zod';
import type { AuditUnavailableReason } from './api/envelope.ts';

/** Payload event tối đa 8 KB (F13 R2, AC-13-06), đo trên JSON chuẩn hoá (UTF-8). */
export const EVENT_PAYLOAD_MAX_BYTES = 8 * 1024;
/** Ghi neo hash đầu chuỗi mỗi 100 event và khi tắt (F13 R3). */
export const AUDIT_ANCHOR_EVERY = 100;
/** `hash_prev` của event đầu chuỗi (ADR-007 Quyết định 3). */
export const GENESIS_HASH = '0'.repeat(64);

export const AuditKeyIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
/** Khoá HMAC 32 byte dạng hex; `null` = khoá có trong tệp nhưng không giải mã được. */
export const AuditKeyHexSchema = z.string().regex(/^[0-9a-fA-F]{64}$/);

/** Thông điệp keyring main → engine (ADR-007 Quyết định 2). */
export const AuditKeyringSchema = z
  .strictObject({
    activeKeyId: AuditKeyIdSchema,
    keys: z.array(z.strictObject({ id: AuditKeyIdSchema, keyHex: AuditKeyHexSchema.nullable() })).min(1),
  })
  .refine((r) => r.keys.some((k) => k.id === r.activeKeyId), { message: 'activeKeyId không có trong keys' })
  .refine((r) => new Set(r.keys.map((k) => k.id)).size === r.keys.length, { message: 'id khoá bị trùng' });
export type AuditKeyring = z.infer<typeof AuditKeyringSchema>;

/**
 * Trạng thái khoá audit (01 §4, F13 R4b): MỘT bộ tên cho cả bridge `window.aidev.audit` lẫn kênh điều khiển
 * main ⇄ engine — không có bộ tên nội bộ thứ hai cần ánh xạ.
 * - `ok`: ghi được event;
 * - `no_safe_storage`: không có keyring (không có safeStorage / thiếu `AIDEV_AUDIT_KEY_HEX`; ADR-007 gọi là
 *   `unavailable`) → không ghi event;
 * - `active_key_lost`: khoá đang hiệu lực của chuỗi không còn vật liệu → ngừng ghi tới khi có `key_reset`.
 */
export const AUDIT_KEY_STATUSES = ['ok', 'no_safe_storage', 'active_key_lost'] as const;
export type AuditKeyStatus = (typeof AUDIT_KEY_STATUSES)[number];

/** Trạng thái khoá → `reason` của lỗi API `audit_unavailable` (02 §13); `ok` → null (ghi được). */
export function auditUnavailableReason(state: AuditKeyStatus): AuditUnavailableReason | null {
  if (state === 'no_safe_storage') return 'no_safe_storage';
  if (state === 'active_key_lost') return 'active_key_lost';
  return null;
}
