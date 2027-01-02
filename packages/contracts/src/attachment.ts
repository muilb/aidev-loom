// Ảnh và file chữ đính kèm (F18, ADR-032): kiểu và giới hạn. Cửa sổ và engine dùng chung file này; engine luôn tự kiểm lại (R6).
import { z } from 'zod';
import { IdSchema } from './common.ts';

const MB = 1024 * 1024;

/** R7, R10, R19. **Tạm**, tới khi có số đo thật (T-18-01): mọi nơi đọc từ đây, không chép số. */
export const ATTACHMENT_LIMITS = {
  /** Mỗi tin chat, hoặc mỗi yêu cầu của session. */
  imagesPerInput: 5,
  textsPerInput: 5,
  imagesPerSession: 20,
  /** Ảnh gốc, cửa sổ kiểm trước khi vẽ lại. */
  sourceImageBytes: 20 * MB,
  sourceImagePixels: 50_000_000,
  /** Ảnh sau khi vẽ lại, engine kiểm. */
  imageBytes: 3.5 * MB,
  imageEdge: 2576,
  /** File chữ gốc, trước khi đọc. */
  textBytes: 10 * MB,
  /** Tổng chữ của các file đính kèm (sau khi che), không tính chữ gõ tay. */
  messageChars: 60_000,
  requestChars: 120_000,
  /** Ước lượng vượt phần này của token còn lại thì nhắc (R10). */
  tokenWarnRatio: 0.2,
  /** Số ngày giữ file sau khi session kết thúc (R19). */
  keepDays: 30,
  /** Bản nháp chưa gửi mà engine giữ cùng lúc, tính cả app. */
  drafts: 40,
  /** Số mục tối đa ở `SessionDetail.attachments`. */
  listed: 100,
} as const;
/** Số đính kèm tối đa của một tin hoặc một yêu cầu. */
export const ATTACHMENTS_PER_INPUT = ATTACHMENT_LIMITS.imagesPerInput + ATTACHMENT_LIMITS.textsPerInput;

/** Ảnh người dùng đưa vào được; cửa sổ vẽ lại thành một loại của `IMAGE_MEDIA_TYPES`. */
export const SOURCE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
/** Ảnh engine nhận và gửi cho hãng. */
export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg'] as const;
export const ImageMediaTypeSchema = z.enum(IMAGE_MEDIA_TYPES);
export type ImageMediaType = z.infer<typeof ImageMediaTypeSchema>;

export const TEXT_ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'shift_jis'] as const;
export const TextEncodingSchema = z.enum(TEXT_ENCODINGS);
export type TextEncoding = z.infer<typeof TextEncodingSchema>;

export const ATTACHMENT_KINDS = ['image', 'text'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

const count = z.number().int().nonnegative();
const size = z.number().int().positive();

/** Chỉ tên file, không có đường dẫn. Tên là chữ của người dùng: nơi hiện và nơi đưa vào prompt tự làm sạch. */
export const AttachmentNameSchema = z.string().min(1).max(255).regex(/^[^\\/\p{Cc}]+$/u);

/** File chữ app soạn từ PR mà session bắt đầu (F10 R19): không tính vào số file của người dùng, vẫn tính vào tổng chữ. */
export const ATTACHMENT_FROM_PR = 'pr' as const;

const common = { id: IdSchema, name: AttachmentNameSchema, bytes: size };
/** Một đính kèm đã nhận. `bytes` là cỡ của bản đang giữ: ảnh đã vẽ lại, chữ đã che. */
export const AttachmentSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...common, kind: z.literal('image'), mediaType: ImageMediaTypeSchema, width: size.max(ATTACHMENT_LIMITS.imageEdge), height: size.max(ATTACHMENT_LIMITS.imageEdge),
  }),
  /**
   * `masked`: số chỗ đã che (R8). `encoding`: bảng mã đã dùng để đọc, cho người dùng chọn lại. `origin: 'pr'`: file app tự soạn từ một PR
   * (F10 R19), không phải file người dùng chọn; chỉ engine đặt được.
   */
  z.strictObject({
    ...common, kind: z.literal('text'), mediaType: z.literal('text/plain'), chars: size, masked: count, encoding: TextEncodingSchema,
    origin: z.literal(ATTACHMENT_FROM_PR).optional(),
  }),
]);
export type Attachment = z.infer<typeof AttachmentSchema>;

/**
 * Đính kèm đã gửi, ở `SessionDetail` và mục "Bạn" của hội thoại (R22). `cleaned` = file đã dọn, chỉ còn tên và cỡ. File transcript
 * ghi `kept`; engine điền trạng thái hiện tại khi trả ra.
 */
export const AttachmentRefSchema = z.strictObject({ ...common, kind: z.enum(ATTACHMENT_KINDS), state: z.enum(['kept', 'cleaned']) });
export type AttachmentRef = z.infer<typeof AttachmentRefSchema>;

/** Đính kèm của một tin hay một yêu cầu, theo mã bản nháp và theo thứ tự hiển thị. */
export const AttachmentIdsSchema = z
  .array(IdSchema)
  .min(1)
  .max(ATTACHMENTS_PER_INPUT)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate_attachment' });

/** Ảnh gửi cho provider (02 §5): đường dẫn tuyệt đối của file engine giữ. File chữ không đi qua đây vì đã nằm trong prompt. */
export interface AgentImage {
  kind: 'image';
  path: string;
  mediaType: ImageMediaType;
}

/**
 * Adapter đọc các ảnh của lượt, giữ thứ tự (F18 R15). Một ảnh lỗi thì ném, không gửi thiếu ảnh. Câu lỗi vào transcript nên chỉ nói ảnh
 * thứ mấy, không kèm đường dẫn.
 */
export function readImages<T>(images: readonly AgentImage[], read: (image: AgentImage) => Promise<T>): Promise<T[]> {
  return Promise.all(images.map(async (image, i) => {
    try {
      return await read(image);
    } catch {
      throw new Error(`không đọc được ảnh thứ ${i + 1}`);
    }
  }));
}

/** Vượt trần số lượng hay tổng chữ (R7). Lỗi API mang `limit` và `actual` ở `details`. */
export const ATTACHMENT_LIMIT_REASONS = ['too_many_images', 'too_many_texts', 'too_many_session_images', 'too_much_text'] as const;
export type AttachmentLimitReason = (typeof ATTACHMENT_LIMIT_REASONS)[number];

/**
 * `reason` của `validation_failed` (02 §13).
 * - `attachment.add`: `unsupported_type` (theo nội dung, không theo đuôi file), `sensitive_name`, `empty_file`, `image_too_large`,
 *   `text_too_large`, `unreadable_text` (không bảng mã nào đọc được → cho người dùng chọn; đã chọn thì nhận, kể cả có chữ lỗi, vì
 *   người dùng xem đúng chữ sẽ gửi), `too_many_drafts` (đang giữ quá `ATTACHMENT_LIMITS.drafts` bản nháp chưa gửi).
 * - `session.create`, `input.submit`: `unknown_attachment` (mã lạ hoặc bản nháp đã gửi), `request_not_used` (workflow có
 *   `input.request: none`, R5), và các lý do vượt trần.
 */
export const ATTACHMENT_ERROR_REASONS = [
  'unsupported_type', 'sensitive_name', 'empty_file', 'image_too_large', 'text_too_large', 'unreadable_text', 'unknown_attachment', 'request_not_used', 'too_many_drafts',
  ...ATTACHMENT_LIMIT_REASONS,
] as const;
export type AttachmentErrorReason = (typeof ATTACHMENT_ERROR_REASONS)[number];
/** `reason` của `not_found` ở `attachment.get`: file đã dọn (R19). */
export const ATTACHMENT_CLEANED = 'cleaned' as const;

export interface AttachmentLimitProblem {
  reason: AttachmentLimitReason;
  limit: number;
  actual: number;
}

/**
 * R7, chung cho cửa sổ và engine. `sessionImages`: số ảnh session đã gửi trước đó. Trả trần đầu tiên bị vượt; `null` = gửi được.
 * File của PR (`origin: 'pr'`, F10 R19) không tính vào số file chữ, nhưng chữ của nó vẫn tính vào tổng.
 */
export function attachmentLimitProblem(
  items: readonly (Pick<Attachment, 'kind'> & { chars?: number; origin?: typeof ATTACHMENT_FROM_PR | undefined })[], to: 'message' | 'request', sessionImages = 0,
): AttachmentLimitProblem | null {
  const L = ATTACHMENT_LIMITS;
  const images = items.filter((a) => a.kind === 'image').length;
  const texts = items.filter((a) => a.kind === 'text' && a.origin !== ATTACHMENT_FROM_PR).length;
  const checks: AttachmentLimitProblem[] = [
    { reason: 'too_many_images', limit: L.imagesPerInput, actual: images },
    { reason: 'too_many_texts', limit: L.textsPerInput, actual: texts },
    // Tin không có ảnh thì không bị trần ảnh của session chặn.
    { reason: 'too_many_session_images', limit: L.imagesPerSession, actual: images === 0 ? 0 : sessionImages + images },
    { reason: 'too_much_text', limit: to === 'message' ? L.messageChars : L.requestChars, actual: items.reduce((n, a) => n + (a.chars ?? 0), 0) },
  ];
  return checks.find((c) => c.actual > c.limit) ?? null;
}

/** Cách hãng tính token của ảnh (R10): mỗi ô vuông `patch` px là một token, sau khi thu về `maxEdge` và cắt ở `maxTokens`. */
export const ImageTokenRuleSchema = z.strictObject({ patch: size, maxEdge: size, maxTokens: size });
export type ImageTokenRule = z.infer<typeof ImageTokenRuleSchema>;
/** Phần ảnh trong `ModelInfo.capabilities` (01 §3.3). */
export const IMAGE_CAPABILITIES = {
  /** Nhận ảnh đính kèm (F18 R11); vắng = chưa biết, vẫn cho gửi. */
  image: z.boolean().optional(),
  /** Vắng = chưa có cách tính đã đo, UI không hiện số (F18 R10). */
  imageTokens: ImageTokenRuleSchema.optional(),
};

export function imageTokens(rule: ImageTokenRule, width: number, height: number): number {
  const scale = Math.min(1, rule.maxEdge / Math.max(width, height));
  const cells = (px: number): number => Math.ceil(Math.max(1, Math.round(px * scale)) / rule.patch);
  return Math.min(rule.maxTokens, cells(width) * cells(height));
}

/** Event `attachments_sent` (F13 R1, R23): một lần cho mỗi lượt có gửi. **Không** có tên file, vì tên hay có tên khách hàng. */
export const AttachmentsSentPayloadSchema = z.strictObject({
  stepRunId: IdSchema,
  provider: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  model: z.string().min(1).max(200),
  items: z.array(z.strictObject({ kind: z.enum(ATTACHMENT_KINDS), bytes: size, hash: z.string().regex(/^[0-9a-f]{64}$/) })).min(1).max(ATTACHMENTS_PER_INPUT),
});
