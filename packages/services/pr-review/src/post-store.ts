// Bảng `pr_review_posts` (F10 R23; T-10-64): mỗi lần bấm "Đăng lên PR" một dòng. Nơi duy nhất ghi bảng này; không có chữ của nhận xét.
import type { PrReviewDraft } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

export interface PostRow {
  id: string;
  sessionId: string;
  prUrl: string;
  account: string;
  state: NonNullable<PrReviewDraft['last']>['state'];
  reviewUrl: string | null;
  findingIds: string[];
  updatedAt: number;
}

const COLS = 'id, session_id AS sessionId, pr_url AS prUrl, account, state, review_url AS reviewUrl, finding_ids_json AS idsJson, updated_at AS updatedAt';
const toRow = ({ idsJson, ...row }: Omit<PostRow, 'findingIds'> & { idsJson: string }): PostRow => ({ ...row, findingIds: JSON.parse(idsJson) as string[] });

/** Số màn chọn được nhớ; quá thì quên màn mở lâu nhất, màn đó phải đọc lại PR. */
const OPEN_LIMIT = 1000;

export function createPostStore({ db, events, now }: Pick<KernelServices, 'db' | 'events' | 'now'>) {
  const list = (where: string, param: string): PostRow[] => db.prepare(`SELECT ${COLS} FROM pr_review_posts WHERE ${where} ORDER BY updated_at DESC, rowid DESC`).all<Parameters<typeof toRow>[0]>(param).map(toRow);
  const of = (sessionId: string): PostRow[] => list('session_id = ?', sessionId);
  const postedCount = (sessionId: string): number => of(sessionId).filter((p) => p.state === 'posted').length;
  /** Lần đăng thành "chưa chắc" từ lúc nào, theo thời gian engine đã chạy chứ không theo giờ máy. Vắng = đã chưa chắc từ trước khi engine mở. */
  const unsureAt = new Map<string, number>();
  const started = performance.now();
  /** Màn chọn (theo `postId`) → số lần đăng của session mà màn đó đã thấy. */
  const opened = new Map<string, number>();
  return {
    get: (id: string): PostRow | undefined => list('id = ?', id)[0],
    /** Các lần bấm của một session, mới nhất trước. */
    of,
    /** Lần chưa xong hoặc còn chưa chắc của session; {@link begin} giữ cho nhiều nhất một lần. */
    pending: (sessionId: string): PostRow | undefined => of(sessionId).find((p) => p.state === 'sending' || p.state === 'unknown'),
    /** Engine đang chạy đã thấy lần này "chưa chắc" được bao lâu (ms). */
    unsureFor: (id: string): number => performance.now() - (unsureAt.get(id) ?? started),
    /** Nhớ số lần đăng mà màn chọn này sắp hiện. Gọi cùng lúc với {@link of}, không chờ gì ở giữa. */
    open(sessionId: string, postId: string): void {
      opened.set(postId, postedCount(sessionId));
      const [oldest] = opened.keys();
      if (opened.size > OPEN_LIMIT && oldest !== undefined) opened.delete(oldest);
    },
    /**
     * Có lần đăng xong mà màn chọn mang mã `postId` chưa thấy (R23). Đếm số lần chứ không so giờ, vì giờ máy có thể bị chỉnh lùi. Màn mở từ trước
     * khi engine chạy lại thì không biết, nên cũng coi là chưa thấy. Gọi ngay trước {@link begin}, không chờ gì ở giữa, để lần đăng của cửa sổ
     * khác không lọt vào.
     */
    missedPost: (sessionId: string, postId: string): boolean => opened.get(postId) !== postedCount(sessionId),
    /** Ghi "đang gửi" trước khi gửi. `false` = session này đang có lần khác chưa xong. Mã của một lần chắc chắn không đăng thì dùng lại được. */
    begin(row: Pick<PostRow, 'id' | 'sessionId' | 'prUrl' | 'account' | 'findingIds'>): boolean {
      return db.prepare(`INSERT INTO pr_review_posts (id, session_id, pr_url, account, state, finding_ids_json, created_at, updated_at)
        SELECT ?, ?, ?, ?, 'sending', ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM pr_review_posts WHERE session_id = ? AND state IN ('sending', 'unknown'))
        ON CONFLICT (id) DO UPDATE SET account = excluded.account, state = 'sending', finding_ids_json = excluded.finding_ids_json, updated_at = excluded.updated_at
          WHERE state = 'failed' AND session_id = excluded.session_id`)
        .run(row.id, row.sessionId, row.prUrl, row.account, JSON.stringify(row.findingIds), now(), now(), row.sessionId).changes === 1;
    },
    /** Chỉ đổi từ đúng trạng thái đã thấy; `false` = lần bấm khác vừa đổi dòng này. */
    move(id: string, from: 'sending' | 'unknown', to: 'unknown' | 'failed'): boolean {
      if (to === 'unknown') unsureAt.set(id, performance.now());
      else unsureAt.delete(id);
      return db.prepare('UPDATE pr_review_posts SET state = ?, updated_at = ? WHERE id = ? AND state = ?').run(to, now(), id, from).changes === 1;
    },
    /** Đã có trên PR; ghi một lần dù hai lần bấm cùng thấy. Trạng thái và event cùng một transaction (INV-03). */
    posted: ({ id, sessionId, prUrl, findingIds }: PostRow, reviewUrl: string): void =>
      events.transact((emit) => {
        const { changes } = db.prepare("UPDATE pr_review_posts SET state = 'posted', review_url = ?, updated_at = ? WHERE id = ? AND state <> 'posted'").run(reviewUrl, now(), id);
        if (changes === 1) emit({ type: 'pr_review_posted', actor: 'user', sessionId, payload: { prUrl, sessionId, count: findingIds.length, reviewUrl } });
      }),
    /** Mở app: lần đang gửi dở lúc app tắt thì chưa biết GitHub đã nhận chưa. */
    recover: (): void => void db.prepare("UPDATE pr_review_posts SET state = 'unknown', updated_at = ? WHERE state = 'sending'").run(now()),
  };
}
export type PostStore = ReturnType<typeof createPostStore>;
