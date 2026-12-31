// Engine giả cho màn "Đăng lên PR" (dev + test; T-10-65). Không gọi GitHub. Engine thật: `service-pr-review` (T-10-64).
import { type ApiOutput, type ApiParsedInput, ApiFailure, apiError, type PrReviewDraft, type PrReviewDraftItem } from '@aidev/contracts';

export const FAKE_REVIEW_PR = 'https://github.com/acme/web/pull/12';
export const FAKE_REVIEW_URL = `${FAKE_REVIEW_PR}#pullrequestreview-1`;
const id = (prefix: string, n: number): string => `${prefix}${String(n).padStart(26 - prefix.length, '0')}`;

export const fakePostItem = (n: number, message: string, patch: Partial<PrReviewDraftItem> = {}): PrReviewDraftItem =>
  ({ id: id('01F', n), severity: 'major', file: 'src/mail.ts', line: n, message, dismissed: false, posted: false, ...patch });

export const fakeDraft = (patch: Partial<PrReviewDraft> = {}): PrReviewDraft => ({
  prUrl: FAKE_REVIEW_PR, number: 12, headSha: 'c'.repeat(40), account: 'an-nguyen', postId: id('01P', 1), state: 'open', newCommits: 0, prHead: 'c'.repeat(40), last: null,
  items: [
    fakePostItem(12, 'Email rỗng vẫn được gửi đi. Nhờ @binh xem lại điều kiện này.', { severity: 'critical' }),
    fakePostItem(40, 'Hàm này chưa có test cho tên miền tiếng Nhật.'),
    fakePostItem(3, 'Tên biến `x` khó hiểu.', { severity: 'info', file: 'src/form.ts' }),
  ],
  diff: { 'src/mail.ts': [[10, 20]], 'src/form.ts': [[1, 5]] },
  ...patch,
});

export interface PrPostHandlerHost {
  handle<N extends 'pr.review.draft' | 'pr.review.post'>(name: N, fn: (input: ApiParsedInput<N>) => ApiOutput<N> | Promise<ApiOutput<N>>): void;
}

export const refusePost = (reason: string, message = '', details?: Record<string, string>): never => {
  throw new ApiFailure(apiError('conflict', message, { reason, ...(details && { details }) }));
};

/** `post` trả lời một lần gửi. Mỗi lần đọc nháp có mã mới, như engine thật. */
export function registerFakePrPost(engine: PrPostHandlerHost, first: PrReviewDraft, post: (input: ApiParsedInput<'pr.review.post'>) => ApiOutput<'pr.review.post'> | Promise<ApiOutput<'pr.review.post'>> = ({ items }) => ({ result: 'posted', reviewUrl: FAKE_REVIEW_URL, count: items.length })) {
  let draft = first;
  let reads = 0;
  const sent: ApiParsedInput<'pr.review.post'>[] = [];
  engine.handle('pr.review.draft', () => ({ ...draft, postId: id('01P', ++reads) }));
  engine.handle('pr.review.post', (input) => (sent.push(input), post(input)));
  return { sent, set: (p: Partial<PrReviewDraft>) => void (draft = { ...draft, ...p }) };
}
