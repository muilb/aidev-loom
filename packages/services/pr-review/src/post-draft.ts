// Nội dung màn chọn của "Đăng lên PR" (F10 R21, R23; ADR-036; T-10-64), và các cổng mà việc đăng cần. Không gọi mạng, không gọi git: cổng do
// `engine-host` nối.
import {
  ApiFailure, type ApiErrorCode, apiError, type Db, type PR_REVIEW_POST_REASONS, type PrDiffLines, type PrReviewDraft, type PrReviewItem, type PrReviewPost, redactSecrets, TERMINAL_STATES,
} from '@aidev/contracts';
import { type KernelServices, newId, pinOf, requireSessionRow } from '@aidev/kernel';
import type { PostStore } from './post-store.ts';

export interface PrPostRef {
  projectId: string;
  prUrl: string;
}
export type PrPostState = { ok: true; account: string; state: NonNullable<PrReviewDraft['state']>; prHead: string; newCommits: number } | { ok: false };
export interface PrPostPort {
  state(at: PrPostRef & { headSha: string }): Promise<PrPostState>;
  /** `ok: false` = chưa đọc hết các bản review, không phải "không có". */
  find(at: PrPostRef & { account: string; postId: string }): Promise<{ ok: true; reviewUrl: string | null } | { ok: false }>;
  /** `unknown`: có thể GitHub đã nhận. */
  send(at: PrPostRef & { headSha: string; post: PrReviewPost }): Promise<{ result: 'posted'; reviewUrl: string } | { result: 'refused'; message: string } | { result: 'unknown' }>;
  /** null = máy không còn commit của PR. */
  diff(at: { projectId: string; baseSha: string; headSha: string }): Promise<PrDiffLines | null>;
}

type Reason = (typeof PR_REVIEW_POST_REASONS)[number];
export const refuse = (reason: Reason, message: string, details?: Record<string, string | number>, code: ApiErrorCode = 'conflict'): never => {
  throw new ApiFailure(apiError(code, message, { reason, ...(details ? { details } : {}) }));
};

/** Session bắt đầu từ PR và đã kết thúc (R21). */
export function postTarget(db: Db, sessionId: string) {
  const row = requireSessionRow(db, sessionId);
  const pin = pinOf(row);
  if (!pin?.fromPr || row.projectId === null) return refuse('not_from_pr', 'Session này không bắt đầu từ PR');
  if (!TERMINAL_STATES.includes(row.state)) refuse('session_running', 'Session chưa kết thúc');
  const { prUrl, number, headSha } = pin.fromPr;
  return { sessionId, projectId: row.projectId, prUrl, number, headSha, baseSha: pin.baseSha };
}
export type PostTarget = ReturnType<typeof postTarget>;

/** Finding người dùng chọn được; finding đã gộp vào finding khác hay đã xử lý xong thì không còn gì để đăng. */
export const postableFindings = (db: Db, sessionId: string) =>
  db.prepare("SELECT id, severity, file, line, message, state FROM findings WHERE session_id = ? AND state NOT IN ('merged_into', 'resolved') ORDER BY id LIMIT 1000")
    .all<Omit<PrReviewItem, 'text'> & { message: string; state: string }>(sessionId).map((f) => ({ ...f, file: f.file === null ? null : redactSecrets(f.file) }));

/** `postId` mới cho mỗi lần mở; không đọc được PR thì vẫn cho xem, chỉ chưa đăng được. */
export async function prReviewDraft({ db, now }: Pick<KernelServices, 'db' | 'now'>, port: Pick<PrPostPort, 'state' | 'diff'>, store: PostStore, sessionId: string): Promise<PrReviewDraft> {
  const at = postTarget(db, sessionId);
  const [pr, diff] = await Promise.all([port.state(at), port.diff(at)]);
  const postId = newId(now());
  const posts = store.of(sessionId);
  store.open(sessionId, postId);
  // Lần còn chưa chắc đứng trước, không theo giờ: màn chọn phải mời "Kiểm tra lại".
  const last = store.pending(sessionId) ?? posts[0];
  const posted = new Set(posts.flatMap((p) => (p.state === 'posted' ? p.findingIds : [])));
  return {
    prUrl: at.prUrl, number: at.number, headSha: at.headSha, account: pr.ok ? pr.account : null, postId, diff,
    items: postableFindings(db, sessionId).map(({ state, message, ...f }) => ({ ...f, message: redactSecrets(message).slice(0, 4000), dismissed: state === 'dismissed', posted: posted.has(f.id) })),
    state: pr.ok ? pr.state : null, newCommits: pr.ok ? pr.newCommits : null, prHead: pr.ok ? pr.prHead : null, last: last ? { state: last.state, reviewUrl: last.reviewUrl } : null,
  };
}
