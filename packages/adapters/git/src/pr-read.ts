// Đọc một PR trên GitHub (F10 R11, R13; T-10-35): một lần `gh api graphql`, chỉ truy vấn. Bên gọi chỉ đưa vào link do bước
// `git.pr` tạo; ở đây kiểm thêm host của link trùng host của `origin`. Chữ đọc về đi qua bộ che secret trước khi trả (INV-12).
import { createHash } from 'node:crypto';
import {
  type AbortSignalLike, PR_FEEDBACK_LIMITS, type PrFeedbackItem, PrFeedbackItemSchema, type PrReadError, type PrReading, PrReadingSchema, prFeedbackHashInput,
  prReviewMarkerId, redactSecrets, webUrlOf, withoutPrReviewMarker,
} from '@aidev/contracts';
import type { GhClient } from './gh.ts';
import { ghQuery, PR_LINK } from './gh-query.ts';

const PAGE = PR_FEEDBACK_LIMITS.perKind;
export const AUTHOR = 'author{__typename login}';
/** Phần góp ý của một PR; `pr-source.ts` dùng chung. */
export const PR_FEEDBACK_FIELDS = `state isCrossRepository headRefName headRefOid updatedAt ${AUTHOR}
    latestOpinionatedReviews(last:${PAGE}){nodes{state}}
    reviews(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id state body submittedAt url ${AUTHOR}}}
    comments(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id body createdAt url ${AUTHOR}}}
    reviewThreads(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id isResolved isOutdated path line
      comments(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id state body createdAt url diffHunk pullRequestReview{id} ${AUTHOR}}}}}`;
export const PR_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  rateLimit{cost remaining limit resetAt}
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    ${PR_FEEDBACK_FIELDS}
  }}
}`;

export type Author = { __typename: string; login: string } | null;
interface Page<T> { pageInfo: { hasPreviousPage: boolean }; nodes: T[] }
interface Post { id: string; body: string; createdAt: string; url: string; author: Author }
export interface PullRequest {
  state: string; isCrossRepository: boolean; headRefName: string; headRefOid: string; updatedAt: string; author: Author;
  latestOpinionatedReviews: { nodes: { state: string }[] } | null;
  reviews: Page<Omit<Post, 'createdAt'> & { state: string; submittedAt: string | null }>;
  comments: Page<Post>;
  reviewThreads: Page<{ id: string; isResolved: boolean; isOutdated: boolean; path: string; line: number | null; comments: Page<Post & { state: string; diffHunk: string; pullRequestReview?: { id: string } | null }> }>;
}

/** Số lượt gọi GitHub còn lại của tài khoản (R12); null = máy chủ không tính lượt. */
export interface GhRate { cost: number; remaining: number; limit: number; resetAt: number }
/** `skipped`: số mục GitHub trả mà app không đọc được khuôn, đã bỏ riêng từng mục. */
export type PrReadResult = { ok: true; reading: PrReading; skipped: number; rate: GhRate | null } | { ok: false; error: PrReadError };

/** Giữ 100 mục mới nhất, cũ trước. */
const newest = (items: readonly PrFeedbackItem[]): PrFeedbackItem[] => [...items].sort((a, b) => a.createdAt - b.createdAt).slice(-PAGE);

export function readingOf(pr: PullRequest): { reading: PrReading; skipped: number } {
  type Extra = Pick<PrFeedbackItem, 'kind' | 'resolved'> & Partial<Pick<PrFeedbackItem, 'ai' | 'at' | 'reviewState'>>;
  const item = (p: Post, extra: Extra): PrFeedbackItem => {
    const body = redactSecrets(p.body).slice(0, PR_FEEDBACK_LIMITS.body);
    return {
      id: p.id, contentHash: createHash('sha256').update(prFeedbackHashInput({ body, at: extra.at })).digest('hex'),
      author: p.author?.login ?? 'ghost', bot: p.author?.__typename === 'Bot', prAuthor: p.author !== null && p.author.login === pr.author?.login,
      body, createdAt: Date.parse(p.createdAt), url: p.url, ...extra,
    };
  };
  // Bản review do app đăng (R24): app chỉ gửi loại bình luận, có dòng mã ở phần chung. Duyệt hay yêu cầu sửa luôn là của người, dù có dòng mã; góp ý theo dòng nhận theo bản review chứa nó. Trả lời của người là bản khác.
  const byApp = new Set(pr.reviews.nodes.filter((r) => r.state === 'COMMENTED' && prReviewMarkerId(r.body) !== null).map((r) => r.id));
  const ai = (reviewId: string | undefined) => (reviewId !== undefined && byApp.has(reviewId) ? { ai: true as const } : {});
  // Bản nháp chưa gửi (`PENDING`) chỉ chủ tài khoản thấy, chưa phải góp ý.
  const reviews = pr.reviews.nodes.flatMap(({ submittedAt, state, ...r }) =>
    submittedAt === null ? [] : [item({ ...r, body: byApp.has(r.id) ? withoutPrReviewMarker(r.body) : r.body, createdAt: submittedAt }, { kind: 'review', ...ai(r.id), resolved: false, reviewState: state.toLowerCase() as PrFeedbackItem['reviewState'] })]);
  const comments = pr.comments.nodes.map((c) => item(c, { kind: 'comment', resolved: false }));
  const lines = pr.reviewThreads.nodes.flatMap((t) => t.comments.nodes.filter((c) => c.state !== 'PENDING').map((c) => item(c, {
    kind: 'line', ...ai(c.pullRequestReview?.id), resolved: t.isResolved,
    at: {
      path: redactSecrets(t.path), ...(t.line === null ? {} : { line: t.line }), outdated: t.isOutdated, threadId: t.id,
      // Dòng được góp ý nằm ở cuối đoạn.
      diffHunk: redactSecrets(c.diffHunk).slice(-PR_FEEDBACK_LIMITS.diffHunk),
    },
  })));
  const votes = (state: string): number => pr.latestOpinionatedReviews?.nodes.filter((r) => r.state === state).length ?? 0;
  let skipped = 0;
  // Mục rỗng thì bỏ. Mục sai khuôn (đường dẫn quá dài, trạng thái lạ) cũng bỏ, không làm hỏng cả lần đọc.
  const readable = [reviews, comments, lines].map((items) => items.filter((i) => {
    if (i.body.trim() === '') return false;
    const ok = PrFeedbackItemSchema.safeParse(i).success;
    if (!ok) skipped += 1;
    return ok;
  }));
  const older = [pr.reviews, pr.comments, pr.reviewThreads, ...pr.reviewThreads.nodes.map((t) => t.comments)].some((p) => p.pageInfo.hasPreviousPage);
  const reading = PrReadingSchema.parse({
    state: pr.state.toLowerCase(), branch: pr.headRefName, headSha: pr.headRefOid, fork: pr.isCrossRepository, changedAt: Date.parse(pr.updatedAt),
    approved: votes('APPROVED'), changesRequested: votes('CHANGES_REQUESTED'),
    items: readable.flatMap(newest).sort((a, b) => a.createdAt - b.createdAt),
    hasOlder: older || readable.some((items) => items.length > PAGE),
  });
  return { reading, skipped };
}

export interface PrReadRequest {
  /** Thư mục project. */
  repo: string;
  /** Link do bước `git.pr` của máy này tạo; không bao giờ lấy từ chữ khác (R11). */
  prUrl: string;
  /** URL của remote `origin`. */
  remoteUrl: string;
  signal?: AbortSignalLike;
}

export async function readPr(gh: GhClient | undefined, { repo, prUrl, remoteUrl, signal }: PrReadRequest): Promise<PrReadResult> {
  const fail = (error: PrReadError): PrReadResult => ({ ok: false, error });
  const [, host, owner, name, number] = PR_LINK.exec(prUrl) ?? [];
  const origin = webUrlOf(remoteUrl);
  if (!host || !origin || new URL(origin).host.toLowerCase() !== host.toLowerCase()) return fail('host_unsupported');
  type Data = { rateLimit: (Omit<GhRate, 'resetAt'> & { resetAt: string }) | null; repository: { pullRequest: PullRequest | null } | null };
  const r = await ghQuery<Data>(gh, { repo, host, query: PR_QUERY, variables: { owner, name, number: Number(number) }, signal });
  if (!r.ok) return r;
  const pr = r.data.repository?.pullRequest;
  if (!pr) return fail('no_access');
  try {
    const { rateLimit } = r.data;
    return { ok: true, ...readingOf(pr), rate: rateLimit && { ...rateLimit, resetAt: Date.parse(rateLimit.resetAt) } };
  } catch {
    return fail('failed');
  }
}
