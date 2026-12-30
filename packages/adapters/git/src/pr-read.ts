// Đọc một PR trên GitHub (F10 R11, R13; T-10-35): một lần `gh api graphql`, chỉ truy vấn. Bên gọi chỉ đưa vào link do bước
// `git.pr` tạo; ở đây kiểm thêm host của link trùng host của `origin`. Chữ đọc về đi qua bộ che secret trước khi trả (INV-12).
import { createHash } from 'node:crypto';
import {
  type AbortSignalLike, PR_FEEDBACK_LIMITS, type PrFeedbackItem, PrFeedbackItemSchema, type PrReadError, type PrReading, PrReadingSchema, type ProcessResult, prFeedbackHashInput,
  redactSecrets, webUrlOf,
} from '@aidev/contracts';
import { type GhClient, ghOk } from './gh.ts';
import { NETWORK_TIMEOUT_MS } from './git.ts';

const PAGE = PR_FEEDBACK_LIMITS.perKind;
const AUTHOR = 'author{__typename login}';
export const PR_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  rateLimit{cost remaining limit resetAt}
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    state isCrossRepository headRefName headRefOid updatedAt ${AUTHOR}
    latestOpinionatedReviews(last:${PAGE}){nodes{state}}
    reviews(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id state body submittedAt url ${AUTHOR}}}
    comments(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id body createdAt url ${AUTHOR}}}
    reviewThreads(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id isResolved isOutdated path line
      comments(last:${PAGE}){pageInfo{hasPreviousPage} nodes{id state body createdAt url diffHunk ${AUTHOR}}}}}
  }}
}`;

type Author = { __typename: string; login: string } | null;
interface Page<T> { pageInfo: { hasPreviousPage: boolean }; nodes: T[] }
interface Post { id: string; body: string; createdAt: string; url: string; author: Author }
interface PullRequest {
  state: string; isCrossRepository: boolean; headRefName: string; headRefOid: string; updatedAt: string; author: Author;
  latestOpinionatedReviews: { nodes: { state: string }[] } | null;
  reviews: Page<Omit<Post, 'createdAt'> & { state: string; submittedAt: string | null }>;
  comments: Page<Post>;
  reviewThreads: Page<{ id: string; isResolved: boolean; isOutdated: boolean; path: string; line: number | null; comments: Page<Post & { state: string; diffHunk: string }> }>;
}

/** Số lượt gọi GitHub còn lại của tài khoản (R12); null = máy chủ không tính lượt. */
export interface GhRate { cost: number; remaining: number; limit: number; resetAt: number }
/** `skipped`: số mục GitHub trả mà app không đọc được khuôn, đã bỏ riêng từng mục. */
export type PrReadResult = { ok: true; reading: PrReading; skipped: number; rate: GhRate | null } | { ok: false; error: PrReadError };

/** Giữ 100 mục mới nhất, cũ trước. */
const newest = (items: readonly PrFeedbackItem[]): PrFeedbackItem[] => [...items].sort((a, b) => a.createdAt - b.createdAt).slice(-PAGE);

function readingOf(pr: PullRequest): { reading: PrReading; skipped: number } {
  type Extra = Pick<PrFeedbackItem, 'kind' | 'resolved'> & Partial<Pick<PrFeedbackItem, 'at' | 'reviewState'>>;
  const item = (p: Post, extra: Extra): PrFeedbackItem => {
    const body = redactSecrets(p.body).slice(0, PR_FEEDBACK_LIMITS.body);
    return {
      id: p.id, contentHash: createHash('sha256').update(prFeedbackHashInput({ body, at: extra.at })).digest('hex'),
      author: p.author?.login ?? 'ghost', bot: p.author?.__typename === 'Bot', prAuthor: p.author !== null && p.author.login === pr.author?.login,
      body, createdAt: Date.parse(p.createdAt), url: p.url, ...extra,
    };
  };
  // Bản nháp chưa gửi (`PENDING`) chỉ chủ tài khoản thấy, chưa phải góp ý.
  const reviews = pr.reviews.nodes.flatMap(({ submittedAt, state, ...r }) =>
    submittedAt === null ? [] : [item({ ...r, createdAt: submittedAt }, { kind: 'review', resolved: false, reviewState: state.toLowerCase() as PrFeedbackItem['reviewState'] })]);
  const comments = pr.comments.nodes.map((c) => item(c, { kind: 'comment', resolved: false }));
  const lines = pr.reviewThreads.nodes.flatMap((t) => t.comments.nodes.filter((c) => c.state !== 'PENDING').map((c) => item(c, {
    kind: 'line', resolved: t.isResolved,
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

/** Lý do từ câu báo lỗi của `gh`. Hết lượt xét trước vì GitHub cũng trả 403. */
function errorOf(r: ProcessResult): PrReadError {
  const text = `${r.stderr}\n${r.stdout}`;
  if (r.outcome === 'spawn_error') return 'gh_missing';
  if (r.outcome === 'timeout') return 'offline';
  if (/rate.?limit/i.test(text)) return 'rate_limited';
  if (r.exitCode === 4 || /gh auth login|HTTP 401|bad credentials/i.test(text)) return 'not_logged_in';
  if (/HTTP 40[34]|NOT_FOUND|FORBIDDEN|could not resolve to a/i.test(text)) return 'no_access';
  if (/error connecting to|dial tcp|no such host|connection (?:refused|reset)|i\/o timeout|HTTP 50[234]/i.test(text)) return 'offline';
  return 'failed';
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
  const [, host, owner, name, number] = /^https:\/\/([^/?#@]+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})\/?$/.exec(prUrl) ?? [];
  const origin = webUrlOf(remoteUrl);
  if (!host || !origin || new URL(origin).host.toLowerCase() !== host.toLowerCase()) return fail('host_unsupported');
  if (!gh) return fail('gh_missing');
  try {
    // Truy vấn đi qua stdin: có xuống dòng và dấu nháy, không an toàn trên dòng lệnh khi `gh` là file `.cmd`.
    const stdin = JSON.stringify({ query: PR_QUERY, variables: { owner, name, number: Number(number) } });
    const r = await gh.run(repo, ['api', 'graphql', `--hostname=${host}`, '--input=-'], { stdin, timeoutMs: NETWORK_TIMEOUT_MS, ...(signal && { signal }) });
    if (!ghOk(r)) return fail(errorOf(r));
    const { data } = JSON.parse(r.stdout) as { data: { rateLimit: (Omit<GhRate, 'resetAt'> & { resetAt: string }) | null; repository: { pullRequest: PullRequest | null } | null } };
    const pr = data.repository?.pullRequest;
    if (!pr) return fail('no_access');
    return { ok: true, ...readingOf(pr), rate: data.rateLimit && { ...data.rateLimit, resetAt: Date.parse(data.rateLimit.resetAt) } };
  } catch {
    return fail('failed');
  }
}

