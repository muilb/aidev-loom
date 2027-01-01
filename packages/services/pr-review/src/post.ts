// Đăng nhận xét của AI lên PR (F10 R21–R23; ADR-036; T-10-64). Chỉ màn hình gọi được (INV-10). Engine tự soạn lại chữ rồi so với bản người
// dùng đã xem, ghi "đang gửi", gửi đúng một lệnh, và không bao giờ tự gửi lại. Không gọi mạng, không gọi git: cổng do `engine-host` nối.
import { createHash } from 'node:crypto';
import { type ApiOutput, type ApiParsedInput, composePrReview, type Locale, prReviewHashInput, type PrReviewPost, prReviewPostProblems } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { postableFindings, type PostTarget, postTarget, type PrPostPort, type PrPostRef, prReviewDraft, refuse } from './post-draft.ts';
import { createPostStore, type PostRow } from './post-store.ts';

/** GitHub có thể chưa hiện bản review vừa nhận: trong khoảng này mà không thấy mã thì vẫn là chưa chắc, chưa gửi. */
export const UNSEEN_MS = 60_000;

export function createPrPost(services: KernelServices, port: PrPostPort, locale: () => Locale) {
  const { db, events, now } = services;
  const store = createPostStore(services);

  /** Lần trước chưa biết đã đăng chưa: tìm mã trên PR trước (AC-10-58). Trả bản đã đăng, hoặc null khi chắc là chưa có. */
  async function settle(ref: PrPostRef, row: PostRow): Promise<PostRow | null> {
    if (row.state === 'sending') refuse('unconfirmed', 'Đang gửi một lần đăng khác');
    const found = await port.find({ ...ref, account: row.account, postId: row.id });
    if (found.ok && found.reviewUrl !== null) {
      store.posted(row, found.reviewUrl);
      return { ...row, reviewUrl: found.reviewUrl };
    }
    // Lần bấm khác vừa xử lý xong dòng này thì cũng dừng: nó có thể đang gửi.
    if (!found.ok || store.unsureFor(row.id) < UNSEEN_MS || !store.move(row.id, 'unknown', 'failed')) refuse('unconfirmed', 'Chưa xác minh được lần đăng trước, nên chưa gửi');
    return null;
  }

  /** Soạn lại từ mã finding và chữ người dùng gửi lên; khác bản đã xem hay vượt trần thì không gửi. */
  async function compose(at: PostTarget, input: ApiParsedInput<'pr.review.post'>, account: string): Promise<PrReviewPost> {
    const known = new Map(postableFindings(db, at.sessionId).map((f) => [f.id, f]));
    const items = input.items.flatMap(({ id, text }) => {
      const f = known.get(id);
      return f ? [{ id, severity: f.severity, file: f.file, line: f.line, text }] : [];
    });
    const post = composePrReview({ items, summary: input.summary, account, locale: locale(), postId: input.postId, diff: (await port.diff(at)) ?? {} });
    const [problem] = prReviewPostProblems(items, post);
    if (problem) {
      const { reason, ...more } = problem;
      refuse('over_limits', 'Vượt trần của một lần đăng', { problem: reason, ...more }, 'validation_failed');
    }
    const hash = createHash('sha256').update(prReviewHashInput(post), 'utf8').digest('hex');
    if (items.length !== input.items.length || hash !== input.previewHash) refuse('preview_changed', 'Chữ sẽ đăng khác bản đã xem');
    return post;
  }

  async function send(at: PostTarget, row: PostRow, post: PrReviewPost): Promise<string> {
    // Không ghi được nhật ký thì không gửi: gửi rồi mà không ghi được thì mất dấu bản đã đăng.
    events.assertWritable();
    if (store.missedPost(row.sessionId, row.id)) refuse('preview_changed', 'Màn này đọc PR từ trước lần đăng gần nhất, cần đọc lại');
    if (!store.begin(row)) refuse('unconfirmed', 'Session này đang có lần đăng khác');
    try {
      const sent = await port.send({ ...at, post });
      if (sent.result === 'refused') {
        store.move(row.id, 'sending', 'failed');
        return refuse('rejected', sent.message);
      }
      if (sent.result === 'posted') {
        store.posted(row, sent.reviewUrl);
        return sent.reviewUrl;
      }
    } catch (err) {
      store.move(row.id, 'sending', 'unknown');
      throw err;
    }
    store.move(row.id, 'sending', 'unknown');
    // Mang mã của lần bấm: chỉ lần này màn hình mới coi chữ của nó là đã gửi.
    return refuse('unconfirmed', 'Đã gửi nhưng chưa biết GitHub đã nhận hay chưa', { postId: row.id });
  }

  async function post(input: ApiParsedInput<'pr.review.post'>): Promise<ApiOutput<'pr.review.post'>> {
    const at = postTarget(db, input.sessionId);
    const same = store.get(input.postId);
    if (same && same.sessionId !== at.sessionId) refuse('preview_changed', 'Mã của lần bấm thuộc session khác');
    const open = same?.state === 'posted' ? same : store.pending(at.sessionId);
    const done = open?.state === 'posted' ? open : open && (await settle(at, open));
    if (done && done.reviewUrl !== null) return { result: 'found', reviewUrl: done.reviewUrl, count: done.findingIds.length };

    const pr = await port.state(at);
    if (!pr.ok) return refuse('pr_unreadable', 'Không đọc được PR');
    if (pr.state !== 'open') refuse('pr_not_open', 'PR đã đóng hoặc đã gộp');
    if (pr.newCommits > 0 && input.allowPrHead !== pr.prHead) refuse('new_commits', 'PR có commit mới từ lúc review', { newCommits: pr.newCommits });
    const text = await compose(at, input, pr.account);
    const findingIds = input.items.map((i) => i.id);
    const row: PostRow = { id: input.postId, sessionId: at.sessionId, prUrl: at.prUrl, account: pr.account, state: 'sending', reviewUrl: null, findingIds, updatedAt: now() };
    return { result: 'posted', reviewUrl: await send(at, row, text), count: findingIds.length };
  }

  return { draft: (sessionId: string) => prReviewDraft(services, port, store, sessionId), post, recover: store.recover };
}
