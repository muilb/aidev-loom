// Cài đặt app, hàng "Cần bạn" và một approval, kiểm kết nối (F12 §6, F16 §6, F09 §5, T-04-07).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { APPROVAL_DECISIONS, ApprovalKindSchema, ApprovalPayloadSchema, ApprovalStateSchema, COMMENT_MAX_CHARS } from '../human.ts';
import { AppSettingsSchema, SettingsPatchSchema, SettingsViewSchema } from '../settings.ts';
import { API_VERSION } from './envelope.ts';
import { EmptyInputSchema, endpoint } from './endpoint.ts';

/**
 * Một việc "Cần bạn" (F16 R6, R13; T-16-23, T-16-32). `approvals.pending` trả **cũ nhất trước** (theo `createdAt`, rồi `id`);
 * `projectId` null = session không gắn project.
 */
export const ApprovalSummarySchema = z.strictObject({
  id: IdSchema,
  sessionId: IdSchema,
  sessionTitle: z.string().min(1).max(200),
  projectId: IdSchema.nullable(),
  kind: ApprovalKindSchema,
  title: z.string().min(1).max(200),
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema.nullable(),
});
export type ApprovalSummary = z.infer<typeof ApprovalSummarySchema>;

export const APPROVALS_PAGE_MAX = 100;

/**
 * `approval.get` (F09 §5, F03 R3, F09 R8; Owner chốt 2026-12-17): một approval đủ để vẽ thẻ — tóm tắt như
 * `approvals.pending`, `payload` theo loại (cùng `kind` với tóm tắt), trạng thái và quyết định khi đã quyết (thẻ hiện lại
 * ở tab Sự kiện). `decision` có khi và chỉ khi `state = decided`; `submit` = trả lời `input` / `decision`. Không có →
 * `not_found`. Chỉ đọc (INV-15).
 */
export const ApprovalGetInputSchema = z.strictObject({ approvalId: IdSchema });
export const ApprovalViewSchema = z
  .strictObject({
    approval: ApprovalSummarySchema,
    stepRunId: IdSchema,
    state: ApprovalStateSchema,
    payload: ApprovalPayloadSchema,
    decision: z
      .strictObject({
        decision: z.enum([...APPROVAL_DECISIONS, 'submit']),
        comment: z.string().max(COMMENT_MAX_CHARS).nullable(),
        decidedAt: TimestampSchema,
      })
      .nullable(),
  })
  .refine((v) => v.payload.kind === v.approval.kind, { message: 'kind_mismatch', path: ['payload', 'kind'] })
  .refine((v) => (v.state === 'decided') === (v.decision !== null), { message: 'decision_iff_decided', path: ['decision'] });
export type ApprovalView = z.infer<typeof ApprovalViewSchema>;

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
  /** Việc đang chờ, cũ nhất trước (F16 R13: `Ctrl+Shift+N` mở mục đầu). Phase 1 luôn trả trang rỗng. */
  'approvals.pending': endpoint(
    z.strictObject({ cursor: CursorSchema.optional(), limit: limitSchema(APPROVALS_PAGE_MAX, 50) }),
    pageSchema(ApprovalSummarySchema, APPROVALS_PAGE_MAX),
  ),
  'approval.get': endpoint(ApprovalGetInputSchema, ApprovalViewSchema),
} as const;
