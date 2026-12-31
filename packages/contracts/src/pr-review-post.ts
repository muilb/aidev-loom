// Đăng nhận xét của AI lên một PR (F10 R21–R24; ADR-036; T-10-63). Hàm ở đây thuần: màn xem trước và engine cùng gọi, nên chữ GitHub
// nhận trùng từng ký tự với chữ người dùng đã xem (AC-10-56). File này không gọi mạng và không biết `gh`.
import { z } from 'zod';
import { PrUrlInputSchema } from './board/card.ts';
import { IdSchema } from './common.ts';
import { type FindingSeverity, FindingSeveritySchema } from './finding.ts';
import { redactSecrets } from './redact.ts';
import type { Locale } from './settings.ts';

/** R21: vượt thì không đăng, app không tự cắt. `totalChars` tính phần chung cộng mọi nhận xét gắn dòng. */
export const PR_REVIEW_POST_LIMITS = { items: 50, itemChars: 4000, totalChars: 60_000 } as const;

/** Câu mở đầu phần chung, theo ngôn ngữ app; người dùng không bỏ được (R21). */
export const PR_REVIEW_LEAD: Record<Locale, (account: string) => string> = {
  vi: (account) => `AI review qua aidev, ${account} đã xem trước khi đăng.`,
  ja: (account) => `aidev による AI レビューです。投稿前に ${account} が確認しました。`,
};

const MARKER_LINE = /^<!-- aidev-review:([0-9A-HJKMNP-TV-Z]{26}) -->$/;
/** Dòng ẩn cuối phần chung (R23): mã của lần bấm, để không đăng hai lần và để máy người viết nhận ra nhận xét của AI (R24). */
export const prReviewMarker = (postId: string): string => `<!-- aidev-review:${postId} -->`;
/**
 * Mã ở **dòng cuối cùng** của phần chung một bản review trên GitHub; `null` = không phải bản do app đăng. Không nhận mã ở chỗ khác: chữ của
 * một nhận xét có thể chép lại dòng mã của lần đăng khác.
 */
export const prReviewMarkerId = (body: string): string | null => MARKER_LINE.exec(body.trimEnd().split('\n').at(-1)?.trim() ?? '')?.[1] ?? null;

/** Phần chung của một bản do app đăng, bỏ dòng mã; bản khác thì để nguyên. */
export const withoutPrReviewMarker = (body: string): string => (prReviewMarkerId(body) === null ? body : body.trimEnd().split('\n').slice(0, -1).join('\n').trimEnd());

/** Chữ người dùng có dạng dòng mã thì làm mất hiệu lực, để phần chung chỉ có đúng một dòng mã. */
const disarmMarkers = (text: string): string => text.replace(/(<!--\s*aidev-review)\s*:/g, '$1 :');

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** Đoạn mã trong dòng: hai dãy dấu mã dài bằng nhau. Chỉ tìm trong một đoạn văn, vì đoạn mã không kéo dài qua dòng trống. */
const CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
/**
 * `@` viết thẳng hoặc viết bằng mã ký tự, GitHub đều coi là nhắc người. Đứng sau chữ hoặc số thì là email, để nguyên. Tên viết liền nhau
 * (`@a@b`) lấy cả chuỗi: bọc riêng tên đầu thì tên sau thành một lời nhắc mới.
 */
const MENTION = /(?<![\p{L}\p{N}])(@|&#0*64;|&#[xX]0*40;|&commat;)([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?(?:(?:@|&#0*64;|&#[xX]0*40;|&commat;)[A-Za-z0-9][A-Za-z0-9-]*)*)/gu;
/** Ký tự ẩn (WORD JOINER) chèn giữa `@` và tên ở chỗ hàm coi là mã. */
export const MENTION_BREAK = '\u2060';
/**
 * Chỗ hàm coi là mã: không thêm dấu mã, chỉ tách `@` khỏi tên bằng ký tự ẩn. GitHub ngắt khối mã ở nhiều chỗ hàm này không đoán được (danh
 * sách, bảng, tiêu đề, trích dẫn), nên đoán sai cũng không nhắc ai.
 */
const breakMentions = (code: string): string => code.replace(MENTION, `$1${MENTION_BREAK}$2`);

/** Một đoạn văn ngoài khối mã: bọc `@tên` bằng dãy dấu mã dài hơn mọi dấu mã lẻ trong đoạn, để dấu lẻ không ghép được với dấu vừa thêm. */
function quoteParagraph(text: string): string {
  const spans = [...text.matchAll(CODE)];
  const plain: string[] = [];
  let from = 0;
  for (const span of spans) {
    plain.push(text.slice(from, span.index));
    from = span.index + span[0].length;
  }
  plain.push(text.slice(from));
  const stray = Math.max(0, ...plain.flatMap((part) => [...part.matchAll(/`+/g)].map((run) => run[0].length)));
  const tick = '`'.repeat(stray + 1);
  return plain.map((part, i) => part.replace(MENTION, `${tick}@$2${tick}`) + breakMentions(spans[i]?.[0] ?? '')).join('');
}

/**
 * Không để GitHub nhắc ai (R21, AC-10-62). `@tên` ở chữ thường được đặt trong dấu mã. `@tên` ở chỗ hàm coi là đoạn mã hoặc khối mã được
 * tách bằng {@link MENTION_BREAK}. Email không bị đụng. Bản xem trước hiện đúng chữ đã đổi này.
 */
export function quoteMentions(text: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (paragraph.length > 0) out.push(quoteParagraph(paragraph.join('\n')));
    paragraph = [];
  };
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      out.push(breakMentions(line));
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (mark !== undefined) {
      flush();
      out.push(breakMentions(line));
      fence = mark;
    } else if (line.trim() === '') {
      flush();
      out.push(line);
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return out.join('\n');
}

/** Chữ người dùng gõ → chữ sẽ gửi: che khoá trước, rồi mới bọc `@tên`. */
export const prReviewText = (text: string): string => quoteMentions(disarmMarkers(redactSecrets(text))).trim();

/** Các khoảng dòng (bản mới, tính cả hai đầu) mà PR đổi ở mỗi file: chỉ những dòng này GitHub nhận nhận xét gắn dòng (R22). */
export const PrDiffLinesSchema = z.record(z.string().min(1).max(1024), z.array(z.tuple([z.number().int().positive(), z.number().int().positive()])).max(2000));
export type PrDiffLines = z.infer<typeof PrDiffLinesSchema>;
export const inPrDiff = (diff: PrDiffLines, file: string | null, line: number | null): boolean =>
  file !== null && line !== null && Object.hasOwn(diff, file) && (diff[file] ?? []).some(([from, to]) => line >= from && line <= to);

export interface PrReviewItem {
  id: string;
  severity: FindingSeverity;
  file: string | null;
  line: number | null;
  /** Chữ của nhận xét, người dùng có thể đã sửa. */
  text: string;
}
export interface PrReviewComposeInput {
  items: readonly PrReviewItem[];
  /** Phần chung người dùng viết; rỗng thì phần chung chỉ có câu mở đầu. */
  summary: string;
  /** Tài khoản `gh` của người bấm. */
  account: string;
  locale: Locale;
  postId: string;
  diff: PrDiffLines;
}
export interface PrReviewPost {
  /** Phần chung: câu mở đầu, chữ của người dùng, các nhận xét không gắn được dòng, rồi dòng mã. */
  body: string;
  /** Nhận xét gắn dòng, theo thứ tự người dùng thấy. */
  comments: { id: string; path: string; line: number; body: string }[];
  /** Mã các nhận xét đã chuyển vào phần chung vì dòng nằm ngoài phần PR đổi, hoặc không có file, dòng. */
  moved: string[];
}

const where = ({ file, line }: Pick<PrReviewItem, 'file' | 'line'>): string => (file === null ? '' : `\`${file}${line === null ? '' : `:${line}`}\` `);

/** Soạn đúng một bản review (R22). Không cắt, không bỏ mục nào: kiểm trần bằng {@link prReviewPostProblems}. */
export function composePrReview({ items, summary, account, locale, postId, diff }: PrReviewComposeInput): PrReviewPost {
  const comments: PrReviewPost['comments'] = [];
  const general: string[] = [];
  const moved: string[] = [];
  for (const item of items) {
    const text = `**${item.severity}**: ${prReviewText(item.text)}`;
    if (item.file !== null && item.line !== null && inPrDiff(diff, item.file, item.line)) {
      comments.push({ id: item.id, path: item.file, line: item.line, body: text });
    } else {
      general.push(`${where(item)}${text}`);
      moved.push(item.id);
    }
  }
  const own = prReviewText(summary);
  const body = [PR_REVIEW_LEAD[locale](account), ...(own === '' ? [] : [own]), ...general, prReviewMarker(postId)].join('\n\n');
  return { body, comments, moved };
}

export type PrReviewPostProblem =
  | { reason: 'no_items' }
  | { reason: 'too_many_items'; limit: number; actual: number }
  | { reason: 'item_empty'; id: string }
  | { reason: 'item_too_long'; id: string; limit: number; actual: number }
  | { reason: 'post_too_long'; limit: number; actual: number };

/** Mọi trần bị vượt, để màn hình ghi rõ vượt ở đâu (AC-10-60). Rỗng = đăng được. Độ dài tính trên chữ sẽ gửi. */
export function prReviewPostProblems(items: readonly PrReviewItem[], post: PrReviewPost): PrReviewPostProblem[] {
  const L = PR_REVIEW_POST_LIMITS;
  const out: PrReviewPostProblem[] = [];
  if (items.length === 0) out.push({ reason: 'no_items' });
  if (items.length > L.items) out.push({ reason: 'too_many_items', limit: L.items, actual: items.length });
  for (const item of items) {
    const actual = prReviewText(item.text).length;
    if (actual === 0) out.push({ reason: 'item_empty', id: item.id });
    if (actual > L.itemChars) out.push({ reason: 'item_too_long', id: item.id, limit: L.itemChars, actual });
  }
  const total = post.body.length + post.comments.reduce((n, c) => n + c.body.length, 0);
  if (total > L.totalChars) out.push({ reason: 'post_too_long', limit: L.totalChars, actual: total });
  return out;
}

/** Chuỗi để băm (SHA-256) thành `previewHash`: engine soạn lại rồi so, khác thì không gửi (AC-10-56). */
export const prReviewHashInput = (post: PrReviewPost): string => JSON.stringify([post.body, post.comments.map((c) => [c.path, c.line, c.body])]);

/** Một finding ở màn chọn (R21). `posted`: đã nằm trong một lần đăng trước của cùng session (R23). */
export const PrReviewDraftItemSchema = z.strictObject({
  id: IdSchema,
  severity: FindingSeveritySchema,
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  message: z.string().min(1).max(4000),
  dismissed: z.boolean(),
  posted: z.boolean(),
});
export type PrReviewDraftItem = z.infer<typeof PrReviewDraftItemSchema>;

/** Chọn sẵn `critical`, `major`, `minor`; không chọn sẵn `info`, finding đã bỏ qua và nhận xét đã đăng (R21, R23). */
export const prReviewPreselected = (item: Pick<PrReviewDraftItem, 'severity' | 'dismissed' | 'posted'>): boolean =>
  item.severity !== 'info' && !item.dismissed && !item.posted;

/** `pr_review_posted` (R22): `actor = user`. Không có chữ của nhận xét. */
export const PrReviewPostedPayloadSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  sessionId: IdSchema,
  count: z.number().int().positive().max(PR_REVIEW_POST_LIMITS.items),
  reviewUrl: z.string().url().max(2048),
});
export type PrReviewPostedPayload = z.infer<typeof PrReviewPostedPayloadSchema>;
