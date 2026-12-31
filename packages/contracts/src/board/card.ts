// Hình dạng thẻ và sprint của bảng việc nhóm (F17 §6, ADR-019 §2), app và trạm dùng chung. Luật chuyển trạng thái ở `moves.ts`.
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { SESSION_FAIL_REASONS } from '../session.ts';
import { MAX_REQUEST_CHARS, WorkflowIdSchema } from '../workflow.ts';

/** Năm cột của bảng (F17 §5), đúng thứ tự hiện; `cancelled` là trạng thái cuối, không có cột riêng. */
export const CARD_COLUMNS = ['backlog', 'ready', 'doing', 'review', 'done'] as const;
export const CARD_STATES = [...CARD_COLUMNS, 'cancelled'] as const;
export const CardStateSchema = z.enum(CARD_STATES);
export type CardState = z.infer<typeof CardStateSchema>;

/** Cỡ L không chạy được, phải tách nhỏ (R6). */
export const CARD_SIZES = ['S', 'M', 'L'] as const;
export const CardSizeSchema = z.enum(CARD_SIZES);
export type CardSize = z.infer<typeof CardSizeSchema>;

/** `agent` = máy tạo session; `self` = người phụ trách tự làm, không có session (R19). */
export const CARD_MODES = ['agent', 'self'] as const;
export const CardModeSchema = z.enum(CARD_MODES);

export const CARD_LIMITS = {
  title: 200, request: MAX_REQUEST_CHARS, criteria: 50, criterion: 1000,
  /** `reason`: lý do trả lại, bị chặn, cần sửa. `rework`: số lần "Cần sửa" của một thẻ. */
  reason: 2000, rework: 50,
  sprintName: 100, sprintGoal: 2000,
} as const;

/** Workflow của thẻ khi người tạo không chọn (F17 §6). */
export const DEFAULT_CARD_WORKFLOW = 'implement';

/** Lý do bắt buộc: không chỉ có khoảng trắng. */
export const CardReasonSchema = z.string().max(CARD_LIMITS.reason).refine((s) => s.trim() !== '', { message: 'blank' });

/**
 * Mã app gửi làm lý do "bị chặn" (R20), để mỗi máy hiện theo ngôn ngữ của mình. `cancelled`: người dùng huỷ session; `report_invalid`: tiến độ
 * hay kết quả của session không đúng dạng trạm nhận nên không gửi được. Trạm không kiểm danh sách này: gặp mã lạ thì hiện nguyên.
 */
export const CARD_BLOCK_CODES = [...SESSION_FAIL_REASONS, 'cancelled', 'report_invalid'] as const;
export type CardBlockCode = (typeof CARD_BLOCK_CODES)[number];

/** Link PR lúc đọc thẻ: http(s), không kèm tên hay mật khẩu trong địa chỉ. Nhận cả http để một thẻ cũ không làm hỏng cả bảng. */
export const PrUrlSchema = z.url().max(2000).regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]|$)/i, 'credentials');
/** Link PR lúc ghi: chỉ https như link PR của session, vì app chỉ mở link https. */
export const PrUrlInputSchema = PrUrlSchema.regex(/^https:/i, 'https_only');

/** Một lần "Cần sửa" (R22, R23): lý do, và PR đã được review ở lần đó. */
export const CardReworkSchema = z.strictObject({ reason: CardReasonSchema, prUrl: PrUrlSchema });

/** Một điều kiện xong: đúng một dòng. */
export const CriterionSchema = z.string().trim().min(1).max(CARD_LIMITS.criterion).regex(/^[^\r\n]*$/, 'single_line');
/** Các dòng điều kiện xong vừa nhận từ gợi ý của AI (F17 R49). Chỉ để ghi lịch sử, không đổi quyền hay luật chuyển cột. */
export const SuggestedCriteriaSchema = z.array(CriterionSchema).min(1).max(CARD_LIMITS.criteria);

/** Phần thẻ do thành viên viết; mỗi điều kiện xong một dòng. Backlog được để trống yêu cầu, cỡ, người phụ trách (R5 chỉ đòi khi sang "Sẵn sàng"). */
export const CardDraftSchema = z.strictObject({
  title: z.string().trim().min(1).max(CARD_LIMITS.title),
  request: z.string().max(CARD_LIMITS.request),
  criteria: z.array(CriterionSchema).max(CARD_LIMITS.criteria),
  workflow: WorkflowIdSchema,
  size: CardSizeSchema.nullable(),
  mode: CardModeSchema,
  assigneeId: IdSchema.nullable(),
});
export type CardDraft = z.infer<typeof CardDraftSchema>;

export const CardSchema = CardDraftSchema.extend({
  id: IdSchema, projectId: IdSchema,
  /** Số việc trong project, ví dụ 12 của `WS-12`. */
  number: z.number().int().positive(),
  state: CardStateSchema,
  sprintId: IdSchema.nullable(),
  /** Thứ tự trong cột, nhỏ đứng trước. */
  position: z.number().int().nonnegative(),
  /** Session lỗi hoặc bị từ chối (R20); `null` = không bị chặn. */
  blocked: z.strictObject({ reason: CardReasonSchema }).nullable(),
  /** PR của lần làm mới nhất (R19); các PR cũ đã được thay nằm ở `rework` (R23). */
  prUrl: PrUrlSchema.nullable(),
  rework: z.array(CardReworkSchema).max(CARD_LIMITS.rework),
  /** Số bản, tăng mỗi lần thẻ đổi (R28). */
  rev: z.number().int().positive(),
  createdAt: TimestampSchema, updatedAt: TimestampSchema,
});
export type Card = z.infer<typeof CardSchema>;

/** Phần sprint do thành viên nhập. Ngày theo lịch `YYYY-MM-DD`, không có giờ. */
export const SprintDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(CARD_LIMITS.sprintName),
  goal: z.string().max(CARD_LIMITS.sprintGoal),
  startsOn: z.iso.date(), endsOn: z.iso.date(),
}).refine((s) => s.startsOn <= s.endsOn, { message: 'ends_before_start', path: ['endsOn'] });
/** `safeExtend` giữ luôn bước kiểm ngày của `SprintDraftSchema`. */
export const SprintSchema = SprintDraftSchema.safeExtend({
  id: IdSchema, projectId: IdSchema,
  /** Mỗi project tối đa một sprint `open` (R8); trạm giữ luật này. */
  state: z.enum(['open', 'closed']),
});
export type Sprint = z.infer<typeof SprintSchema>;

export const CARD_TOKENS = { S: 500_000, M: 2_000_000 } as const;
/** Budget token của session tạo từ thẻ: trần theo cỡ, hoặc trần session của app nếu thấp hơn (R6). Cỡ L → `null`, không chạy. */
export function cardTokens(size: CardSize, sessionCap: number): number | null {
  return size === 'L' ? null : Math.min(CARD_TOKENS[size], sessionCap);
}
