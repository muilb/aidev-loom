// Nơi phần sửa của một thẻ được đẩy lên (F17 R23, F10 R8b; T-10-41): sửa tiếp trong PR đang review, hay mở PR mới.
import { z } from 'zod';
import { CommitShaSchema } from '../api/trust.ts';
import { PR_NEW_REASONS, PrForeignCommitsSchema } from '../pr-feedback.ts';
import { PrUrlInputSchema } from './card.ts';

/** Chưa bắt đầu được lúc này. `fix_running`: PR đang có session sửa theo góp ý (R23c); `pr_unreadable`: lần đọc gần nhất hỏng, chỉ chặn "sửa tiếp". */
export const REWORK_BLOCKS = ['fix_running', 'pr_unreadable'] as const;
export const ReworkPrSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  /** Commit cuối của PR ở lần đọc gần nhất; `null` = chưa đọc được lần nào. */
  headSha: CommitShaSchema.nullable(),
  /** `null` = sửa tiếp trong PR này được; có lý do = chỉ mở được PR mới. */
  newPrReason: z.enum(PR_NEW_REASONS).nullable(),
  /** Commit không do app đẩy. */
  foreign: PrForeignCommitsSchema.nullable(),
  block: z.enum(REWORK_BLOCKS).nullable(),
});
export type ReworkPr = z.infer<typeof ReworkPrSchema>;

/** Điều người dùng chọn lúc nhận; `headSha`: commit cuối đang hiện, chỉ so khi sửa tiếp. */
export const ReworkChoiceSchema = z.strictObject({ target: z.enum(['continue', 'new_pr']), headSha: CommitShaSchema.nullable() });
export type ReworkChoice = z.infer<typeof ReworkChoiceSchema>;

/** Chọn được lúc này không: sửa tiếp cần PR đã đọc được và đủ bốn điều kiện; mở PR mới thì luôn được. */
export const canChoose = (pr: ReworkPr, { target, headSha }: ReworkChoice): boolean =>
  target === 'new_pr' || (pr.newPrReason === null && pr.block !== 'pr_unreadable' && headSha !== null && headSha === pr.headSha);
