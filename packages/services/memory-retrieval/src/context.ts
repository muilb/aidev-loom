// Phần dùng chung của các chiến lược truy xuất (F15 R23, R24, R25; T-15-11): file trong ngữ cảnh và cách so `tags`.
// `score@1` (T-15-06) và `navigate@1` cùng đọc ngữ cảnh theo một cách, để eval (T-15-15) so hai chiến lược trên cùng tín hiệu.
import type { RetrievalContext } from '@aidev/contracts';

/** File ở R23: file trong diff, file nhắc trong yêu cầu, file của finding đang mở. Không trùng, theo thứ tự chuỗi. */
export function contextFiles(ctx: RetrievalContext): string[] {
  const all = [...ctx.diffFiles, ...ctx.requestFiles, ...ctx.findings.flatMap((f) => f.files)];
  return [...new Set(all.filter((f) => f !== ''))].sort();
}

/** Chữ để so tag: NFKC, chữ thường, bỏ khoảng trắng hai đầu. */
export const norm = (s: string): string => s.normalize('NFKC').toLowerCase().trim();
/** Chữ Hán, kana, Hangul: không tách từ bằng khoảng trắng, nên so tag bằng chuỗi con. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Bộ so `tags` của R24: tag trùng một từ trong yêu cầu, hoặc trùng `id` workflow, hoặc trùng vai trò. Không phân biệt hoa
 * thường (NFKC). Tag có chữ Hán / kana / Hangul khớp khi là chuỗi con của yêu cầu, vì yêu cầu tiếng Nhật không có khoảng trắng.
 */
export function tagMatcher(ctx: RetrievalContext): (tag: string) => boolean {
  const request = norm(ctx.request);
  const words = new Set(request.split(/[^\p{L}\p{N}_-]+/u).filter((w) => w !== ''));
  const exact = new Set([norm(ctx.workflowId), norm(ctx.role)].filter((w) => w !== ''));
  return (tag) => {
    const t = norm(tag);
    if (t === '') return false;
    return words.has(t) || exact.has(t) || (NO_SPACES.test(t) && request.includes(t));
  };
}

/** Tag cho tín hiệu "episode có finding hoặc check fail" (R24). Có `:` nên không trùng từ nào trong yêu cầu. */
export const EPISODE_TAGS = { finding: 'episode:finding', checkFailed: 'episode:check-failed' } as const;
