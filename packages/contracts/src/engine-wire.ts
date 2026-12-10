// Kênh điều khiển main ⇄ engine (01 §2, ADR-001, ADR-007) — tách khỏi kênh Engine API.
// - main → engine: `child.postMessage(init, [port])` qua `process.parentPort`; `port` mang ClientMessage / EngineMessage.
// - Sau init, main gửi `keyring` (xoay / tạo khoá mới) và `shutdown` qua parentPort; engine báo `ready` / `audit` / `fatal`.
// Keyring đi kèm init (cùng lần chuyển MessagePort), engine chỉ giữ trong bộ nhớ (ADR-007 Quyết định 2).
import { z } from 'zod';
import { API_VERSION } from './api/envelope.ts';
import { AUDIT_KEY_STATUSES, AuditKeyringSchema } from './audit.ts';

export const EngineInitSchema = z.strictObject({
  type: z.literal('init'),
  /** `<AIDEV_HOME>` đã resolve (01 §5.1): DB `aidev.db`, neo `logs/audit-anchors.log`. */
  aidevHome: z.string().min(1),
  isPackaged: z.boolean(),
  /** `process.resourcesPath` của main — engine tính đường dẫn binary trong `app.asar.unpacked` (ADR-001). */
  resourcesPath: z.string(),
  /** `Date.now()` lúc main gọi `utilityProcess.fork`, để đo khởi động. */
  forkedAt: z.number().int().nonnegative(),
  /** `null` = `safeStorage` không khả dụng (`no_safe_storage`): engine không ghi event (F13 R4b). */
  keyring: AuditKeyringSchema.nullable(),
  /**
   * `app.getPreferredSystemLanguages()` của main, theo thứ tự ưu tiên (F12 plan §3, R13): settings chọn ngôn ngữ
   * mặc định (vi / ja, khác → vi). Thiếu → `[]` (main cũ, headless).
   */
  systemLanguages: z.array(z.string()).max(32).default([]),
});
/** Thông điệp main gửi (`systemLanguages` có thể bỏ). Engine parse ra `EngineInitParsed`, luôn có mảng. */
export type EngineInit = z.input<typeof EngineInitSchema>;
export type EngineInitParsed = z.output<typeof EngineInitSchema>;

/** main → engine sau init. `confirmReset` = người dùng đã bấm "Tạo khoá mới" (lý do ghi vào `key_reset`). */
export const MainControlSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('keyring'),
    keyring: AuditKeyringSchema.nullable(),
    confirmReset: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
  }),
  z.strictObject({ type: z.literal('shutdown') }),
]);
export type MainControl = z.infer<typeof MainControlSchema>;

export const AuditKeyStatusSchema = z.enum(AUDIT_KEY_STATUSES);

/** engine → main qua parentPort. */
export const EngineStatusSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('ready'),
    apiVersion: z.literal(API_VERSION),
    pid: z.number().int(),
    startupMs: z.number().int().nonnegative(),
    /** Trạng thái khoá audit; khác `ok` → UI báo lỗi khoá audit (AC-13-09, AC-13-11). */
    audit: AuditKeyStatusSchema,
  }),
  z.strictObject({ type: z.literal('audit'), audit: AuditKeyStatusSchema }),
  /** Engine không khởi động được (DB hỏng, schema mới hơn app…); `message` đã che secret. */
  z.strictObject({ type: z.literal('fatal'), code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), message: z.string().max(4000) }),
  z.strictObject({ type: z.literal('stopped') }),
]);
export type EngineStatus = z.infer<typeof EngineStatusSchema>;
