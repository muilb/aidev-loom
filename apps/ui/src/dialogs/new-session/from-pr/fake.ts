// PR đang mở giả cho hộp Session mới (dev, test; T-10-59). Engine thật: `service-pr-review` (T-10-58).
import { ApiFailure, apiError, type ApiInput, type ApiName, type ApiOutput, type PrOpenItem, type PrSource, type PrSourceError, type WorkflowSummary } from '@aidev/contracts';

export const FAKE_PR_REPO = 'https://github.com/acme/web/pull';
const T0 = Date.UTC(2026, 11, 30, 2);

export const fakeOpenPr = (number: number, p: Partial<PrOpenItem> = {}): PrOpenItem => ({
  prUrl: `${FAKE_PR_REPO}/${number}`, number, title: `Sửa lỗi ${number}`, author: 'binh', bot: false, draft: false, fork: false, updatedAt: T0 + number * 60_000, ...p,
});

export const FAKE_OPEN_PRS: readonly PrOpenItem[] = [
  fakeOpenPr(12, { title: 'Kiểm email trước khi gửi' }),
  fakeOpenPr(11, { title: 'Đổi màu nút theo thiết kế', author: 'chi', draft: true }),
  fakeOpenPr(9, { title: 'Nâng phiên bản thư viện', author: 'cap-nhat', bot: true }),
  fakeOpenPr(7, { title: 'Thêm bản dịch', author: 'khach', fork: true }),
];

const note = (n: number, body: string, p: Partial<PrSource['feedback'][number]> = {}): PrSource['feedback'][number] => ({
  id: `C_${n}`, contentHash: String(n).padStart(64, '0'), kind: 'comment', author: 'chi', bot: false, prAuthor: false, body, createdAt: T0 + n * 60_000, url: `${FAKE_PR_REPO}/12#c${n}`, resolved: false, ...p,
});

export function fakePrSource(item: PrOpenItem, p: Partial<PrSource> = {}): PrSource {
  const { updatedAt: _, ...rest } = item;
  return {
    ...rest, description: 'Báo lỗi ngay khi email sai dạng.', headSha: 'c'.repeat(40), targetBranch: 'main', commits: 2, changedFiles: 3,
    files: [{ path: 'src/form.ts', flagged: false }, { path: 'src/mail.ts', flagged: false }, { path: 'test/form.test.ts', flagged: false }], submodules: false, lfs: false, hasOlder: false, skipped: 0, card: null,
    feedback: [note(1, 'Nhớ thêm test cho email rỗng.'), note(2, 'Tên hàm chưa rõ.', { author: 'binh', kind: 'line', at: { path: 'src/mail.ts', line: 30, diffHunk: '', outdated: false, threadId: 'T_1' } })],
    ...p,
  };
}

export const FAKE_REVIEW_PR_WORKFLOW: WorkflowSummary = {
  id: 'review-pr', title: 'Review PR', description: 'AI đọc một PR đang mở và nêu nhận xét', source: 'built-in', stepCount: 1, input: { request: 'optional' }, params: {}, workspace: 'worktree',
  overridden: false, effective: true, fromPr: { block: null, checks: false },
};

export interface FakePrs {
  items?: readonly PrOpenItem[];
  openError?: PrSourceError;
  /** Nội dung của từng PR; vắng = dựng từ danh sách. Test đổi bản trả về giữa hai lần đọc. */
  source?(item: PrOpenItem): PrSource | PrSourceError;
  /** Thẻ trên trạm; `null` = không còn "Chờ review" với PR này. */
  card?(cardId: string): PrSource['card'];
}

type Handlers = { [N in Extract<ApiName, 'pr.open' | 'pr.source'>]: (input: ApiInput<N>) => ApiOutput<N> };

export function createFakePrs({ items = FAKE_OPEN_PRS, openError, source = (i) => fakePrSource(i), card = () => null }: FakePrs = {}): Handlers {
  return {
    'pr.open': () => (openError ? { ok: false, error: openError } : { ok: true, items: [...items], more: false }),
    'pr.source': ({ prUrl, cardId }) => {
      const item = items.find((i) => i.prUrl === prUrl);
      const read = item ? source(item) : 'no_access';
      const onCard = cardId === undefined || typeof read === 'string' ? null : card(cardId);
      if (cardId !== undefined && typeof read !== 'string' && !onCard) throw new ApiFailure(apiError('not_found', 'Không có thẻ', { reason: 'no_card' }));
      const got = typeof read === 'string' ? read : { ...read, card: onCard ?? read.card };
      // Đủ để hai bản khác nhau có mã khác nhau; engine thật băm SHA-256.
      return typeof got === 'string' ? { ok: false, error: got } : { ok: true, source: got, contentHash: [...JSON.stringify(got)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2 ** 40, 7).toString(16).padStart(64, '0') };
    },
  };
}
