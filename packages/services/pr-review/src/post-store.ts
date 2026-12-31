// Bảng `pr_review_posts` (F10 R23; T-10-64): mỗi lần bấm "Đăng lên PR" một dòng. Nơi duy nhất ghi bảng này; không có chữ của nhận xét.
import type { PrReviewDraft } from '@aidev/contracts';
import { type KernelServices, newId } from '@aidev/kernel';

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

/** Phần thời điểm của một ULID; so theo thứ tự chữ. */
const timeOf = (id: string): string => id.slice(0, 10);

export function createPostStore({ db, events, now }: Pick<KernelServices, 'db' | 'events' | 'now'>) {
  const list = (where: string, param: string): PostRow[] => db.prepare(`SELECT ${COLS} FROM pr_review_posts WHERE ${where} ORDER BY updated_at DESC, rowid DESC`).all<Parameters<typeof toRow>[0]>(param).map(toRow);
  const of = (sessionId: string): PostRow[] => list('session_id = ?', sessionId);
  return {
    get: (id: string): PostRow | undefined => list('id = ?', id)[0],
    /** Các lần bấm của một session, mới nhất trước. */
    of,
    /**
     * Có lần đăng xong sau lúc màn chọn mang mã `postId` được đọc (R23): màn đó chưa biết nhận xét nào đã đăng. Gọi ngay trước {@link begin}, không
     * chờ gì ở giữa, để lần đăng của cửa sổ khác không lọt vào.
     */
    postedSince: (sessionId: string, postId: string): boolean => of(sessionId).some((p) => p.state === 'posted' && timeOf(newId(p.updatedAt)) >= timeOf(postId)),
    /** Ghi "đang gửi" trước khi gửi. `false` = session này đang có lần khác chưa xong. Mã của một lần chắc chắn không đăng thì dùng lại được. */
    begin(row: Pick<PostRow, 'id' | 'sessionId' | 'prUrl' | 'account' | 'findingIds'>): boolean {
      return db.prepare(`INSERT INTO pr_review_posts (id, session_id, pr_url, account, state, finding_ids_json, created_at, updated_at)
        SELECT ?, ?, ?, ?, 'sending', ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM pr_review_posts WHERE session_id = ? AND state IN ('sending', 'unknown'))
        ON CONFLICT (id) DO UPDATE SET account = excluded.account, state = 'sending', finding_ids_json = excluded.finding_ids_json, updated_at = excluded.updated_at
          WHERE state = 'failed' AND session_id = excluded.session_id`)
        .run(row.id, row.sessionId, row.prUrl, row.account, JSON.stringify(row.findingIds), now(), now(), row.sessionId).changes === 1;
    },
    /** Chỉ đổi từ đúng trạng thái đã thấy; `false` = lần bấm khác vừa đổi dòng này. */
    move: (id: string, from: 'sending' | 'unknown', to: 'unknown' | 'failed'): boolean =>
      db.prepare('UPDATE pr_review_posts SET state = ?, updated_at = ? WHERE id = ? AND state = ?').run(to, now(), id, from).changes === 1,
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
