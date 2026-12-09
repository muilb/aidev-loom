// Kiểu dùng chung: agent provider (02 §5), decision provider (02 §5b), ID / cursor / phân trang của Engine API (02 §11).
import { z } from 'zod';

/** Trạng thái đăng nhập / khoá của một provider. Kiểm không tốn token. */
export interface AuthStatus {
  state: 'ok' | 'missing' | 'invalid' | 'unknown';
  method?: 'cli-login' | 'env-key';
  /** Thông tin hiển thị (đã che secret), ví dụ gợi ý đăng nhập. */
  detail?: string;
}

/**
 * Tập con cấu trúc của `AbortSignal`: `contracts` dùng chung cho UI (DOM) và engine (Node) và không kéo type
 * của môi trường nào. `AbortSignal` thật gán được vào đây. Dùng chung cho agent provider (02 §5) và decision provider (02 §5b).
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

// ─── ID, cursor, phân trang (02 §2.1, §10.2, INV-11) ────────────────────────────────────────────────────────────

/** ULID (02 §2.1): 26 ký tự Crockford base32, chữ hoa. Dùng cho session, project, step run, event, approval. */
export const IdSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ulid');
export type Id = z.infer<typeof IdSchema>;

/** Cursor phân trang: chuỗi mờ do engine sinh; client chỉ gửi lại nguyên văn. */
export const CursorSchema = z.string().min(1).max(512);
export type Cursor = z.infer<typeof CursorSchema>;

/** Trần cứng của mọi truy vấn danh sách (02 §10.2, INV-11). */
export const MAX_PAGE_LIMIT = 500;

/** Schema `limit` của một query: số nguyên 1…`max` (`max` ≤ 500, INV-11), có mặc định. */
export function limitSchema(max: number = MAX_PAGE_LIMIT, fallback: number = Math.min(50, max)) {
  if (!Number.isInteger(max) || max < 1 || max > MAX_PAGE_LIMIT) throw new Error(`limitSchema: max ${max} ngoài 1…${MAX_PAGE_LIMIT} (INV-11)`);
  if (!Number.isInteger(fallback) || fallback < 1 || fallback > max) throw new Error(`limitSchema: mặc định ${fallback} ngoài 1…${max}`);
  return z.number().int().min(1).max(max).default(fallback);
}

/** Một trang kết quả: `nextCursor = null` khi hết. */
export function pageSchema<T extends z.ZodType>(item: T, max: number = MAX_PAGE_LIMIT) {
  return z.strictObject({ items: z.array(item).max(max), nextCursor: CursorSchema.nullable() });
}

/** Mốc thời gian: mili giây epoch (UTC). */
export const TimestampSchema = z.number().int().nonnegative();
