// @vitest-environment jsdom
// Bình luận và lịch sử của thẻ (F17 §5, R34; T-17-23), trong app thật với engine giả.
import type { ApiOutput } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_DEVICES, FAKE_MEMBERS, FAKE_NOW, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

type Log = NonNullable<ApiOutput<'board.card'>['log']>;
const CARD = fakeId('C', 11);
const panel = () => within(screen.getByRole('complementary', { name: /^WS-/ }));
const entry = (seq: number, over: Partial<Log['history'][number]>): Log['history'][number] => ({
  seq, at: FAKE_NOW, memberId: FAKE_MEMBERS.binh, deviceId: FAKE_DEVICES.binhPc, action: 'card.move', fields: [], moved: null, reason: null, ...over,
});

async function openCard({ log, lng }: { log?: Log; lng?: 'vi' | 'ja' } = {}) {
  const r = await openBoard(lng ? { lng } : {});
  if (log) {
    const read = r.fake.handlers['board.card'];
    r.engine.handle('board.card', ((i: Parameters<typeof read>[0]) => ({ ...read(i), log })) as never);
  }
  await r.user.click(screen.getByRole('button', { name: 'Màn tìm kiếm' }));
  return r;
}

describe('bình luận và lịch sử', () => {
  it('gửi bình luận → hiện ngay, ô trống lại; viết dở thì đóng khung không mất và không mở form sửa', async () => {
    const { user, sent } = await openCard();
    await panel().findByText('Chưa có bình luận.');
    await user.type(panel().getByLabelText('Viết bình luận'), ' Xong phần 1 ');
    await user.click(panel().getByRole('button', { name: 'Gửi' }));
    expect(await panel().findByText('Xong phần 1')).toBeTruthy();
    await waitFor(() => expect(panel().getByLabelText<HTMLTextAreaElement>('Viết bình luận').value).toBe(''));
    expect(sent('board.card.comment')).toEqual([{ projectId: WEB, cardId: CARD, text: 'Xong phần 1' }]);
    await user.type(panel().getByLabelText('Viết bình luận'), 'dở');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Màn tìm kiếm' }));
    expect(panel().getByLabelText<HTMLTextAreaElement>('Viết bình luận').value).toBe('dở');
    expect(panel().getByRole('button', { name: 'Sửa' })).toBeTruthy();
  });

  it('bấm Gửi nhanh hai lần → chỉ một bình luận', async () => {
    const { user, sent } = await openCard();
    await user.type(panel().getByLabelText('Viết bình luận'), 'Xong');
    const form = panel().getByLabelText('Viết bình luận').closest('form');
    if (!form) throw new Error('không có form');
    // Trong cùng một lượt vẽ, như hai lần bấm sát nhau.
    act(() => [1, 2].forEach(() => form.requestSubmit()));
    expect(await panel().findByText('Xong', { selector: 'p' })).toBeTruthy();
    expect(sent('board.card.comment')).toHaveLength(1);
  });

  it('lịch sử: mới nhất trước, đủ ai, máy nào, đổi gì; tên lệnh lạ hiện nguyên; ký tự ẩn hiện ra', async () => {
    const history = [
      entry(1, { action: 'card.update', fields: ['request', 'size', 'position', 'criteria.suggested'] }),
      entry(2, { action: 'card.release', moved: { from: 'doing', to: 'ready' }, reason: 'Bận\u200B' }),
      entry(3, { action: 'card.lost' }), entry(4, { action: 'card.found', memberId: fakeId('M', 9) }), entry(5, { action: 'card.split' }),
    ];
    const comments = [{ id: fakeId('T', 1), cardId: CARD, memberId: FAKE_MEMBERS.binh, at: FAKE_NOW, text: 'Kết quả cũ', fromStaleClaim: true }];
    const { user } = await openCard({ log: { comments, history } });
    expect((await panel().findByText(/gửi từ lần làm cũ/)).textContent).toContain('Bình');
    await user.click(panel().getByText('Lịch sử (5)'));
    const rows = panel().getAllByRole('listitem').map((li) => li.textContent).filter((text) => /PC-BINH|Thành viên cũ/.test(text));
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain('card.split');
    expect(rows[1]).toMatch(/^Thành viên cũ.*Máy đang làm đã liên lạc lại/);
    expect(rows[2]).toMatch(/^Bình \(PC-BINH\).*Mất liên lạc với máy đang làm/);
    expect(rows[3]).toContain('Trả lại thẻĐang làm → Sẵn sàngBận⟨U+200B⟩');
    expect(rows[4]).toMatch(/Sửa thẻ: Yêu cầu, CỡĐiều kiện xong do AI đề xuất, \S+ nhận$/);
  });

  it('thẻ khác đổi → không tải lại bình luận của thẻ đang mở; chính thẻ này đổi thì tải lại', async () => {
    const { engine, sent } = await openCard();
    const changed = (cardId: string) => act(() => engine.emit('board', [{ type: 'changed', projectId: WEB, cardId }]));
    const [boards, before] = [sent('board.get').length, sent('board.card').length];
    changed(fakeId('C', 999));
    await waitFor(() => expect(sent('board.get').length).toBe(boards + 1));
    expect(sent('board.card').length).toBe(before);
    changed(CARD);
    await waitFor(() => expect(sent('board.card').length).toBe(before + 1));
  });

  it('(ja) card.lost và card.found có chữ tiếng Nhật', async () => {
    const { user } = await openCard({ lng: 'ja', log: { comments: [], history: [entry(1, { action: 'card.lost' }), entry(2, { action: 'card.found' })] } });
    await user.click(await panel().findByText('履歴（2）'));
    expect(panel().getByText('作業中の PC と連絡が取れなくなりました')).toBeTruthy();
    expect(panel().getByText('作業中の PC と再び連絡が取れました')).toBeTruthy();
  });

  it('mất kết nối → nói rõ chưa tải được, khoá nút Gửi', async () => {
    const { user, fake } = await openCard();
    await user.type(panel().getByLabelText('Viết bình luận'), 'chờ mạng');
    act(() => fake.setStatus({ connection: 'offline' }));
    expect((await panel().findAllByText(/nối lại rồi mới dùng được nút này/)).length).toBeGreaterThan(0);
    expect(await panel().findByText(/chưa tải được bình luận và lịch sử/)).toBeTruthy();
    await waitFor(() => expect(panel().getByRole<HTMLButtonElement>('button', { name: 'Gửi' }).disabled).toBe(true));
    expect(panel().getByLabelText<HTMLTextAreaElement>('Viết bình luận').value).toBe('chờ mạng');
  });
});
