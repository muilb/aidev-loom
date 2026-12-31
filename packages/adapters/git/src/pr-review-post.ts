// Đăng một bản review lên PR và tìm lại bản đã đăng, qua `gh` của người bấm (F10 R21–R23; ADR-036; T-10-64). Chỉ gửi loại bình luận thường: không
// duyệt, không yêu cầu sửa. Mỗi lần gọi gửi đúng một lệnh và không tự gửi lại; việc chống đăng hai lần ở `service-pr-review`.
import { PR_LINK, PR_STATES, type PrReadError, type PrReviewPost, type ProcessResult, prReviewMarkerId, redactSecrets } from '@aidev/contracts';
import { type GhClient, ghOk } from './gh.ts';
import { ghQuery } from './gh-query.ts';
import { NETWORK_TIMEOUT_MS } from './git.ts';

const COMMITS = 100;
/** Trần số trang khi tìm mã: 2 000 bản review của một tài khoản trên một PR. */
const PAGES = 20;

const STATE_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){pullRequest(number:$number){state headRefOid commits(last:${COMMITS}){totalCount nodes{commit{oid}}}}}
}`;
const REVIEWS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$author:String!,$after:String){
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    reviews(first:100,after:$after,author:$author){pageInfo{hasNextPage endCursor} nodes{body url author{login}}}
  }}
}`;

interface StateData {
  viewer: { login: string };
  repository: { pullRequest: { state: string; headRefOid: string; commits: { totalCount: number; nodes: { commit: { oid: string } }[] } } | null } | null;
}
interface ReviewsData {
  repository: { pullRequest: { reviews: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { body: string; url: string; author: { login: string } | null }[] } } | null } | null;
}

export interface PrReviewTarget {
  /** Thư mục project. */
  repo: string;
  /** Link của PR mà session bắt đầu từ đó (`fromPr`), không bao giờ lấy từ chữ khác. */
  prUrl: string;
}
type Failed = { ok: false; error: PrReadError };

const partsOf = (prUrl: string) => {
  const [, host, owner, name, number] = PR_LINK.exec(prUrl) ?? [];
  return host && owner && name && number ? { host, owner, name, number: Number(number) } : null;
};

/** Một truy vấn về PR. `read` ném (GitHub trả khác khuôn) thì coi như không đọc được, không đoán. */
async function ask<T, R extends { ok: true }>(gh: GhClient | undefined, { repo, prUrl }: PrReviewTarget, query: string, more: Record<string, unknown>, read: (data: T) => R | Failed): Promise<R | Failed> {
  const at = partsOf(prUrl);
  if (!at) return { ok: false, error: 'host_unsupported' };
  const { host, ...variables } = at;
  const r = await ghQuery<T>(gh, { repo, host, query, variables: { ...variables, ...more } });
  if (!r.ok) return r;
  try {
    return read(r.data);
  } catch {
    return { ok: false, error: 'failed' };
  }
}

export type PrReviewState = { ok: true; account: string; state: (typeof PR_STATES)[number]; prHead: string; newCommits: number } | Failed;

/** Tài khoản sẽ đứng tên, trạng thái PR, commit cuối đang có trên PR, và số commit mới từ lúc review. `headSha` không còn trong PR (đẩy đè) → đếm mọi commit đang có. */
export function readPrReviewState(gh: GhClient | undefined, { headSha, ...at }: PrReviewTarget & { headSha: string }): Promise<PrReviewState> {
  return ask<StateData, Extract<PrReviewState, { ok: true }>>(gh, at, STATE_QUERY, {}, ({ viewer, repository }) => {
    const pr = repository?.pullRequest;
    if (!pr) return { ok: false, error: 'no_access' };
    const state = PR_STATES.find((s) => s === pr.state.toLowerCase());
    if (state === undefined || viewer.login === '' || !/^[0-9a-f]{40}$/.test(pr.headRefOid)) return { ok: false, error: 'failed' };
    const { totalCount, nodes } = pr.commits;
    const seen = nodes.findIndex((n) => n.commit.oid === headSha);
    const newCommits = pr.headRefOid === headSha ? 0 : Math.max(1, seen < 0 ? totalCount : nodes.length - 1 - seen);
    return { ok: true, account: viewer.login, state, prHead: pr.headRefOid, newCommits };
  });
}

/**
 * Bản review mang mã `postId` do chính `account` đăng; `null` = đã đọc hết mà không có. Chưa đọc hết thì là lỗi, không phải `null`: bên gọi dựa
 * vào `null` để gửi lại (AC-10-58). Người khác chép dòng mã vào bản của họ thì không tính.
 */
export async function findPrReview(gh: GhClient | undefined, { account, postId, ...at }: PrReviewTarget & { account: string; postId: string }): Promise<{ ok: true; reviewUrl: string | null } | Failed> {
  const mine = (n: { body: string; author: { login: string } | null }) => n.author?.login.toLowerCase() === account.toLowerCase() && prReviewMarkerId(n.body) === postId;
  let after: string | null = null;
  for (let page = 0; page < PAGES; page++) {
    const r: { ok: true; reviewUrl: string | null; next: string | null } | Failed = await ask<ReviewsData, { ok: true; reviewUrl: string | null; next: string | null }>(gh, at, REVIEWS_QUERY, { author: account, after }, ({ repository }) => {
      const reviews = repository?.pullRequest?.reviews;
      if (!reviews) return { ok: false, error: 'no_access' };
      const { hasNextPage, endCursor } = reviews.pageInfo;
      const reviewUrl = reviews.nodes.find(mine)?.url ?? null;
      // Chỉ "đã đọc hết" khi GitHub nói rõ là hết.
      if (reviewUrl === null && hasNextPage !== false && !endCursor) return { ok: false, error: 'failed' };
      return { ok: true, reviewUrl, next: hasNextPage === false ? null : endCursor };
    });
    if (!r.ok) return r;
    if (r.reviewUrl !== null || r.next === null) return { ok: true, reviewUrl: r.reviewUrl };
    after = r.next;
  }
  return { ok: false, error: 'failed' };
}

/**
 * `refused`: chắc chắn GitHub không nhận (hoặc lệnh chưa ra khỏi máy), `message` là câu trả lời đã che khoá. `unknown`: không biết, kể cả quá giờ,
 * mất mạng và lỗi máy chủ; chỉ được gửi lại sau khi {@link findPrReview} trả `null`.
 */
export type PrReviewSent = { result: 'posted'; reviewUrl: string } | { result: 'refused'; message: string } | { result: 'unknown' };

const MESSAGE_MAX = 300;
const URL_MAX = 2048;
interface GhError { message: string; errors?: (string | { message?: string })[] }

function refusal(r: ProcessResult): PrReviewSent {
  if (r.outcome === 'spawn_error') return { result: 'refused', message: 'gh_missing' };
  const status = /\(HTTP (\d{3})\)/.exec(r.stderr)?.[1];
  // 408: máy chủ báo quá giờ, không nói đã nhận hay chưa. `gh` thoát mã 4 khi chưa đăng nhập, trước khi gửi.
  const refused = r.outcome === 'exited' && (r.exitCode === 4 || (status?.startsWith('4') === true && status !== '408'));
  if (!refused) return { result: 'unknown' };
  let said = r.stderr.trim();
  try {
    const { message, errors = [] } = JSON.parse(r.stdout) as GhError;
    if (message) said = [message, ...errors.map((e) => (typeof e === 'string' ? e : (e.message ?? '')))].join(' ').trim();
  } catch {
    // GitHub không trả JSON: giữ câu của `gh`.
  }
  return { result: 'refused', message: redactSecrets(said).slice(0, MESSAGE_MAX) };
}

/** Gửi đúng một bản review (R22). Không nhận tín hiệu huỷ: huỷ giữa chừng chỉ làm mất câu trả lời, không rút lại được bản đã gửi. */
export async function sendPrReview(gh: GhClient, { repo, prUrl, headSha, post }: PrReviewTarget & { headSha: string; post: Pick<PrReviewPost, 'body' | 'comments'> }): Promise<PrReviewSent> {
  const at = partsOf(prUrl);
  if (!at) return { result: 'refused', message: 'host_unsupported' };
  const stdin = JSON.stringify({
    commit_id: headSha, event: 'COMMENT', body: post.body,
    comments: post.comments.map(({ path, line, body }) => ({ path, line, side: 'RIGHT', body })),
  });
  try {
    const r = await gh.run(repo, ['api', `repos/${at.owner}/${at.name}/pulls/${at.number}/reviews`, `--hostname=${at.host}`, '--method=POST', '--input=-'], { stdin, timeoutMs: NETWORK_TIMEOUT_MS });
    if (!ghOk(r)) return refusal(r);
    const { html_url: reviewUrl } = JSON.parse(r.stdout) as { html_url?: unknown };
    return typeof reviewUrl === 'string' && reviewUrl.startsWith(`https://${at.host}/`) && reviewUrl.length <= URL_MAX ? { result: 'posted', reviewUrl } : { result: 'unknown' };
  } catch {
    // Đã có thể gửi mà không đọc được câu trả lời.
    return { result: 'unknown' };
  }
}
