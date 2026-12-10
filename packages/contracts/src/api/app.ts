// Cài đặt app, hàng "Cần bạn", kiểm kết nối (F12 §6, F16 §6, T-04-07).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { AppSettingsSchema, SettingsPatchSchema, SettingsViewSchema } from '../settings.ts';
import { API_VERSION } from './envelope.ts';
import { EmptyInputSchema, endpoint } from './endpoint.ts';

/** Loại việc chờ người (F16 R6). */
export const APPROVAL_KINDS = ['plan', 'changes', 'policy_override', 'input', 'decision', 'memory_proposal'] as const;

export const ApprovalSummarySchema = z.strictObject({
  id: IdSchema,
  sessionId: IdSchema,
  kind: z.enum(APPROVAL_KINDS),
  title: z.string().min(1).max(200),
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema.nullable(),
});
export type ApprovalSummary = z.infer<typeof ApprovalSummarySchema>;

export const APPROVALS_PAGE_MAX = 100;

/**
 * `diagnostics.export` (01 §11, F12 R12): engine ghi `aidev-diagnostics-<thời điểm>.zip` vào `targetDir` (UI chọn bằng
 * `window.aidev.dialog.pickFolder()`): log + phiên bản + cấu hình đã che secret, không bao giờ gồm mã nguồn. Transcript
 * chỉ khi người dùng đánh dấu và xác nhận. Thư mục không ghi được → `invalid_input`.
 */
export const DiagnosticsExportInputSchema = z.strictObject({
  targetDir: z.string().min(1).max(4096),
  includeTranscripts: z.boolean().default(false),
});
export const DiagnosticsExportOutputSchema = z.strictObject({
  /** Đường dẫn đầy đủ của file zip đã ghi. */
  path: z.string().min(1).max(4096),
  bytes: z.number().int().nonnegative(),
});

export const appCommands = {
  'settings.update': endpoint(SettingsPatchSchema, AppSettingsSchema),
  'diagnostics.export': endpoint(DiagnosticsExportInputSchema, DiagnosticsExportOutputSchema),
} as const;

export const appQueries = {
  /** Kiểm kết nối renderer ↔ main ↔ engine (M0). */
  ping: endpoint(EmptyInputSchema, z.strictObject({ pong: z.literal(true), apiVersion: z.literal(API_VERSION) })),
  /** F12 R6: kèm `agentDefaults` chỉ đọc + cờ mặc định / đã sửa theo vai trò. */
  'settings.get': endpoint(EmptyInputSchema, SettingsViewSchema),
  /** Phase 1 luôn trả trang rỗng (chưa có approval). */
  'approvals.pending': endpoint(
    z.strictObject({ cursor: CursorSchema.optional(), limit: limitSchema(APPROVALS_PAGE_MAX, 50) }),
    pageSchema(ApprovalSummarySchema, APPROVALS_PAGE_MAX),
  ),
} as const;
