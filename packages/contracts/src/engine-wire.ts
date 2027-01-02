// Kênh điều khiển main ⇄ engine (01 §2, ADR-001, ADR-007) — tách khỏi kênh Engine API.
// - main → engine: `child.postMessage(init, [port])` qua `process.parentPort`; `port` mang ClientMessage / EngineMessage.
// - Sau init, main gửi `keyring` (xoay / tạo khoá mới) và `shutdown` qua parentPort; engine báo `ready` / `audit` / `fatal`.
// Keyring đi kèm init (cùng lần chuyển MessagePort), engine chỉ giữ trong bộ nhớ (ADR-007 Quyết định 2).
import { z } from 'zod';
import { API_VERSION } from './api/envelope.ts';
import { AUDIT_KEY_STATUSES, AuditKeyringSchema } from './audit.ts';
import { DeviceKeySchema } from './board/station-api.ts';
import { IdSchema } from './common.ts';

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
  /** `app.getVersion()` của main, ghi vào gói chẩn đoán (01 §11). Thiếu → `unknown` (main cũ, headless). */
  appVersion: z.string().min(1).max(64).optional(),
  /** Khoá máy để nối trạm tin (F17 R31), gửi lại mỗi lần engine khởi động như keyring. Thiếu → `null` = chưa nối trạm. */
  stationKey: DeviceKeySchema.nullable().default(null),
});
/** Thông điệp main gửi (`systemLanguages` có thể bỏ). Engine parse ra `EngineInitParsed`, luôn có mảng. */
export type EngineInit = z.input<typeof EngineInitSchema>;
export type EngineInitParsed = z.output<typeof EngineInitSchema>;

// ─── Khoá máy để nối trạm tin (F17 R4, R31; plan F17 §5.2) ───
// Trạm cấp khoá cho engine, main mới cất được (`safeStorage`). Engine chỉ báo "Đã nối" sau khi main trả `ok: true`. Ngắt trạm
// hoặc bị thu hồi thì engine xin xoá.

/** engine → main: cất khoá, hoặc xoá khi `key` là `null`. */
export const StationKeyRequestSchema = z.strictObject({ type: z.literal('station_key'), requestId: IdSchema, key: DeviceKeySchema.nullable() });
export type StationKeyRequest = z.infer<typeof StationKeyRequestSchema>;

/** main → engine: kết quả của đúng `requestId`. Không gửi lại khoá và không kèm chi tiết lỗi. */
export const StationKeyResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ type: z.literal('station_key'), requestId: IdSchema, ok: z.literal(true) }),
  z.strictObject({ type: z.literal('station_key'), requestId: IdSchema, ok: z.literal(false), reason: z.enum(['no_safe_storage', 'write_failed']) }),
]);
export type StationKeyResult = z.infer<typeof StationKeyResultSchema>;
/** Kết quả cất hoặc xoá, không kèm phần của kênh. */
export type StationKeyOutcome = { ok: true } | { ok: false; reason: Extract<StationKeyResult, { ok: false }>['reason'] };

/** Lý do người dùng gõ khi "Tạo khoá mới" (F12 R12b, AC-12-42): văn bản tự do, ≤ 500 ký tự, không rỗng sau khi bỏ khoảng trắng. */
export const KEY_RESET_REASON_MAX = 500;
export const KeyResetReasonSchema = z
  .string()
  .max(KEY_RESET_REASON_MAX)
  .refine((s) => s.trim().length > 0, { message: 'lý do không được rỗng' });

/**
 * main → engine sau init. `confirmReset` = người dùng đã bấm "Tạo khoá mới" kèm lý do; engine ghi chuỗi đã trim vào
 * `key_reset.reason`.
 */
export const MainControlSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('keyring'),
    keyring: AuditKeyringSchema.nullable(),
    confirmReset: KeyResetReasonSchema.optional(),
  }),
  z.strictObject({ type: z.literal('shutdown') }),
  StationKeyResultSchema,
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
    /** Vừa nâng cấu trúc dữ liệu mà không chép được dữ liệu cũ (F16 R32). */
    oldDataNotKept: z.literal(true).optional(),
  }),
  z.strictObject({ type: z.literal('audit'), audit: AuditKeyStatusSchema }),
  /** Trước `ready`, nhiều nhất một lần: engine bắt đầu chép dữ liệu cũ (F16 R32). Main tự đếm giờ: lúc chép, engine không chạy được hẹn giờ nào. */
  z.strictObject({ type: z.literal('copying_old_data') }),
  /** Engine không khởi động được (DB hỏng, schema mới hơn app…); `message` đã che secret. */
  z.strictObject({ type: z.literal('fatal'), code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), message: z.string().max(4000) }),
  z.strictObject({ type: z.literal('stopped') }),
  StationKeyRequestSchema,
]);
export type EngineStatus = z.infer<typeof EngineStatusSchema>;
