// T-10-60: nội dung thẻ và bình luận cho session review PR của thẻ (F17 R16, R21b; AC-17-62), đọc qua router giả.
import { type BoardCard, prSourceText } from '@aidev/contracts';
import { createPrSources, type PrRead } from '@aidev/service-pr-review';
import { expect, it } from 'vitest';
import { cardForReview, cardInReview } from '../src/board.ts';
import { ID, board, card } from '../../services/board/test/setup.ts';

const URL = 'https://github.com/acme/web/pull/7';
const P = '01J0000000000000000000000P';
const GONE = '01J0000000000000000000000G';
const comments = [
  { id: ID, cardId: ID, memberId: ID, at: 1_700_000_000_000, text: 'Xem cả phần thuế', fromStaleClaim: false },
  { id: GONE, cardId: ID, memberId: GONE, at: 1_700_000_000_001, text: 'Của người đã rời', fromStaleClaim: false },
];
const read: PrRead = { ok: true, source: {
  prUrl: URL, number: 7, title: 'Sửa giỏ hàng', author: 'an', bot: false, draft: false, fork: false, description: 'Tính lại tổng.', headSha: 'a'.repeat(40), targetBranch: 'main',
  commits: 1, changedFiles: 0, files: [], submodules: false, lfs: false, feedback: [], hasOlder: false, skipped: 0, card: null,
} };

function setup(over: Partial<BoardCard['card']> = {}, log: object | null = { comments, history: [] }, synced = true) {
  const calls: string[] = [];
  const row = card(1, { state: 'review', prUrl: URL, request: 'Tổng = giá × số lượng', criteria: ['Giỏ trống ra 0'], rework: [{ reason: 'Thiếu test', prUrl: `${URL}0` }], ...over });
  const dispatch: NonNullable<Parameters<typeof cardForReview>[0]> = (raw) => {
    const { id, kind, name } = raw as { id: string; kind: string; name: string };
    calls.push(`${kind} ${name}`);
    return Promise.resolve({ apiVersion: 1, id, ok: true, output: name === 'board.get' ? { board: synced ? board([row], { members: [{ id: ID, name: 'An', devices: [] }] }) : null, local: [], syncedAt: 1 } : { ...row, log } } as never);
  };
  const sources = createPrSources({ pr: { open: () => Promise.reject(new Error('không dùng')), read: () => Promise.resolve(read) }, card: cardForReview(dispatch) });
  return { calls, id: row.card.id, inReview: (prUrl: string) => cardInReview(dispatch)({ projectId: P, prUrl }), view: (at: object = {}) => sources.view({ projectId: P, prUrl: URL, cardId: row.card.id, ...at }) };
}
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e: { error?: { reason?: string } }) => e.error?.reason);

it('AC-17-62: file chữ có yêu cầu, điều kiện xong, phần cần sửa và bình luận ghi tên người viết; chỉ đọc, không gửi lệnh nào', async () => {
  const { calls, view } = setup();
  const got = await view();
  if (!got.ok) throw new Error(got.error);
  const { text } = prSourceText(got.source, new Set());
  for (const part of ['Tổng = giá × số lượng', 'Giỏ trống ra 0', 'Thiếu test', '[Card comment by "An"', 'Xem cả phần thuế', '[Card comment by "ghost"']) expect(text).toContain(part);
  expect(calls).toEqual(['query board.get', 'query board.card']);
});

it('AC-17-62: thẻ không ở "Chờ review", thẻ của PR khác, hoặc không có thẻ đó → không trả chữ nào của thẻ', async () => {
  for (const state of ['doing', 'done'] as const) expect(await reason(setup({ state }).view()), state).toBe('no_card');
  expect(await reason(setup({ prUrl: `${URL}1` }).view())).toBe('no_card');
  expect(await reason(setup().view({ cardId: GONE }))).toBe('no_card');
});

// Lúc xem, app hỏi bằng link của thẻ; lúc bắt đầu, nó gửi link dựng từ remote.
it.each([
  ['khác hoa thường', 'https://GitHub.com/Acme/Web/pull/7'], ['có / ở cuối', `${URL}/`],
])('AC-17-62: link trên thẻ %s → vẫn là PR đó, cả lúc xem lẫn lúc bắt đầu; F10 R14 cũng thấy thẻ đang chờ review', async (_, prUrl) => {
  const { view, inReview, id } = setup({ prUrl });
  expect(await reason(view({ prUrl }))).toBe('ok');
  expect(await reason(view())).toBe('ok');
  expect(await inReview(URL)).toBe(id);
});

it('link khác repo, khác số, hoặc không phải của GitHub → không coi là cùng PR', async () => {
  for (const prUrl of ['https://github.com/acme/web2/pull/7', 'https://github.example/acme/web/pull/7', `${URL}0`, 'https://git.example/acme/web/-/merge_requests/7', null]) {
    expect(await reason(setup({ prUrl }).view()), String(prUrl)).toBe('no_card');
    expect(await setup({ prUrl }).inReview(URL), String(prUrl)).toBeNull();
  }
});

it('R21b: trạm không trả được bình luận → báo lỗi, không gửi thẻ thiếu bình luận', async () => {
  expect(await reason(setup({}, null).view())).toBe('card_unreadable');
  // Chưa có bảng nào từ trạm thì chưa biết thẻ còn hay không, nên không báo là thẻ đã rời "Chờ review".
  expect(await reason(setup({}, undefined, false).view())).toBe('card_unreadable');
});
