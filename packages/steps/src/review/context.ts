// Ngữ cảnh để đối chiếu của bước `review` (F07 R1b, T-07-08): chữ khai trong workflow và file của repo đọc ở đúng commit được review.
// Đọc một lần cho cả bước, mọi reviewer dùng chung.
import { type AbortSignalLike, escapeFrameAttr, escapeFrameText, redactSecrets, REVIEW_LIMITS, type ReviewContext, type ReviewGateway, type ReviewStepOutput, TURN_NOTES } from '@aidev/contracts';
import { framedRaw } from '../agent/prompt.ts';
import { policyGlob } from '../policy/rules.ts';
import { lfsPointerSize } from './lfs.ts';

/** Số đường dẫn tối đa liệt kê trong prompt; phần còn lại chỉ ghi số lượng. */
const LISTED = 200;
/** Trần của `ReviewStepOutputSchema.context`. */
const ENTRIES = 1000;
const PATH_CHARS = 1024;

/** Mẫu của `context.files`: tính từ gốc repo, nhận cả `./` và `\\`. */
export const contextGlob = (pattern: string): ((path: string) => boolean) => policyGlob([pattern.replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '')]);

export interface ReviewContextResult {
  /** Các khối đã đóng khung, theo thứ tự: chữ rồi file; rỗng = không có gì. */
  blocks: readonly string[];
  /** Ghi vào `output_json.context`; `inlined: false` = không vào trọn trong prompt. */
  entries: ReviewStepOutput['context'];
  /** Dòng cảnh báo cho người dùng (R1b), tối đa `TURN_NOTES.count` dòng: chữ bị cắt, mẫu không khớp file nào, file ở LFS, file nhạy cảm bị bỏ. */
  warnings: readonly string[];
}

/** Tên file do repo đặt: không để xuống dòng hay đóng thẻ sớm. Ký tự điều khiển thành `?` để còn thấy là tên có ký tự lạ. */
const safePath = (path: string): string => escapeFrameAttr(path.replace(/[\p{Cc}\u2028\u2029]/gu, '?'));

/** Quá số dòng cho phép thì dòng cuối ghi còn bao nhiêu. */
const fold = (all: readonly string[]): string[] =>
  all.length <= TURN_NOTES.count ? [...all] : [...all.slice(0, TURN_NOTES.count - 1), `context: … và ${all.length - TURN_NOTES.count + 1} cảnh báo khác`];

/** Cắt mà không để lại nửa ký tự ngoài BMP. */
const clip = (s: string, max: number): string => s.slice(0, /[\ud800-\udbff]/.test(s[max - 1] ?? '') ? max - 1 : max);

/**
 * Chữ được giữ chỗ trước vì reviewer không tự đọc lại được; file vào sau, hết chỗ thì chỉ có đường dẫn để reviewer mở bằng tool. Tổng
 * nội dung đưa thẳng ≤ `REVIEW_LIMITS.context`.
 */
export async function reviewContext(review: Pick<ReviewGateway, 'files'>, sha: string, items: readonly ReviewContext[], signal?: AbortSignalLike): Promise<ReviewContextResult> {
  const blocks: string[] = [];
  const entries: ReviewStepOutput['context'] = [];
  const warnings: string[] = [];
  let room: number = REVIEW_LIMITS.context;
  for (const item of items) {
    if (!('text' in item) || item.text.trim() === '') continue;
    // Che khoá trước khi cắt: cắt trước thì một khoá đứt đôi không còn khớp mẫu.
    const safe = redactSecrets(item.text);
    const text = clip(safe, room);
    const cut = safe.length - text.length;
    room -= text.length;
    entries.push({ kind: 'text', chars: safe.length, inlined: cut === 0 });
    if (text !== '') blocks.push(framedRaw('context', escapeFrameText(text)) + (cut > 0 ? `\n(${cut} more characters did not fit)` : ''));
    if (cut > 0) warnings.push(`context: chữ dài quá trần ${REVIEW_LIMITS.context} ký tự, ${cut} ký tự cuối không gửi cho reviewer`);
  }
  const patterns = items.flatMap((i) => ('files' in i ? i.files : []));
  if (patterns.length === 0) return { blocks, entries, warnings: fold(warnings) };

  const { files, dropped } = await review.files(sha, patterns, room, signal);
  const later: string[] = [];
  const lfs: string[] = [];
  for (const f of files) {
    const stored = f.text === null ? null : lfsPointerSize(f.text);
    entries.push({ kind: 'file', path: f.path.slice(0, PATH_CHARS), chars: stored ?? f.chars, inlined: f.text !== null && stored === null });
    if (stored !== null) lfs.push(f.path);
    else if (f.text === null) later.push(safePath(f.path));
    else blocks.push(framedRaw(`file ${safePath(f.path)}`, escapeFrameText(f.text)));
  }
  const listed = (names: readonly string[]): string => [...names.slice(0, LISTED), ...(names.length > LISTED ? [`… +${names.length - LISTED} files`] : [])].join('\n');
  if (later.length) blocks.push(`These files are part of the context too but are not included here. Read them yourself when they matter:\n${framedRaw('context-files', listed(later))}`);
  if (lfs.length) blocks.push(`These files are part of the context but are stored in Git LFS, so their content is not available:\n${framedRaw('context-lfs', listed(lfs.map(safePath)))}`);
  const found = [...files.map((f) => f.path), ...dropped];
  for (const p of new Set(patterns)) if (!found.some(contextGlob(p))) warnings.push(`context: ${p} không khớp file nào ở commit được review`);
  for (const p of lfs) warnings.push(`context: ${p} ở Git LFS, reviewer không có nội dung`);
  for (const p of dropped) warnings.push(`context: bỏ ${p} vì là file nhạy cảm`);
  return { blocks, entries: entries.slice(0, ENTRIES), warnings: fold(warnings) };
}
