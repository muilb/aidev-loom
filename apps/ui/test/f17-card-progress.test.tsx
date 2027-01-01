// @vitest-environment jsdom
// Tiến độ trên thẻ và nút "Mở session" (F17 R11, R18, R20, AC-17-05, AC-17-27, AC-17-28; T-17-31), trong app thật với engine giả.
import type { ApiOutput, Card, ClaimView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeClaim, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

type Local = ApiOutput<'board.get'>['local'][number];
const ID = fakeId('C', 30);
const SESSION = fakeId('T', 7);
const panel = () => within(screen.getByRole('complementary', { name: /^WS-30/ }));

async function openCard(over: Partial<Card>, claim: ClaimView | null = null, local: Partial<Local> = {}) {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(30, { title: 'Thẻ thử', state: 'doing', mode: 'agent', assigneeId: FAKE_MEMBERS.an, sprintId: fakeId('S', 3), ...over }, claim));
  const r = await openBoard({ board });
  const read = r.fake.handlers['board.get'];
  r.engine.handle('board.get', ((i: { projectId: string }) => {
    const out = read(i);
    return { ...out, local: out.local.map((l) => (l.cardId === ID ? { ...l, ...local } : l)) };
  }) as never);
  act(() => r.engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]));
  await r.user.click(await screen.findByRole('button', { name: 'Thẻ thử' }));
  return r;
}

describe('tiến độ trên thẻ', () => {
  it('hiện máy, bước, chờ duyệt, nhánh, kết quả check; session ở máy này thì mở được', async () => {
    const { user } = await openCard({}, fakeClaim({ step: 'implement', waitingApproval: true, branch: 'aidev/ws-30', checks: 'failed' }), { sessionId: SESSION });
    expect(panel().getByText('PC-AN · đang ở bước implement · đang chờ duyệt')).toBeTruthy();
    expect(panel().getByText('aidev/ws-30')).toBeTruthy();
    expect(panel().getByText('Check trượt')).toBeTruthy();
    await user.click(await panel().findByRole('button', { name: 'Mở session' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Bảng việc' })).toBeNull());
  });

  it('AC-17-28: máy giữ thẻ mất liên lạc → thẻ có nhãn, vẫn ghi máy đó và ở nguyên cột; chưa mất thì không có nhãn', async () => {
    await openCard({}, fakeClaim({ lost: true }));
    const tile = (await screen.findByText('Mất liên lạc')).closest<HTMLElement>(`[data-card="${ID}"]`) as HTMLElement;
    expect(panel().getByText(/PC-AN/)).toBeTruthy();
    expect(tile.closest('section')?.textContent).toContain('Đang làm');
    cleanup();
    await openCard({}, fakeClaim());
    expect(screen.queryByText('Mất liên lạc')).toBeNull();
  });

  it.each([['prChanged', /^PR đang review đã đổi/], ['placeMissing', /^Cách tính nơi sửa đã đổi/]] as const)('R23: phải nhận lại vì %s → ghi đúng lý do', async (key, text) => {
    await openCard({ state: 'ready' }, null, { accept: 'stale', [key]: true });
    expect(await panel().findByText(text)).toBeTruthy();
  });

  // Trạm giữ lại bước cuối (`pr`) sau khi có PR (T-17-74).
  it.each(['review', 'done'] as const)('thẻ ở "%s" → không ghi bước đang chạy, vẫn ghi máy và nhánh', async (state) => {
    await openCard({ state }, fakeClaim({ step: 'pr', branch: 'aidev/ws-30' }));
    expect(panel().getByText('PC-AN')).toBeTruthy();
    expect(panel().getByText('aidev/ws-30')).toBeTruthy();
    const tile = document.querySelector<HTMLElement>(`[data-card="${ID}"]`) as HTMLElement;
    expect(tile.textContent).toContain('Thẻ thử');
    expect(document.body.textContent).not.toContain('đang ở bước pr');
  });

  it('thẻ "Đang làm" ở bước pr → ghi bước đó ở cả ô thẻ và chi tiết', async () => {
    await openCard({}, fakeClaim({ step: 'pr' }));
    expect(panel().getByText('PC-AN · đang ở bước pr')).toBeTruthy();
    expect(document.querySelector(`[data-card="${ID}"]`)?.textContent).toContain('đang ở bước pr');
  });

  it('session ở máy khác → không có nút "Mở session"', async () => {
    await openCard({}, fakeClaim({ step: 'implement' }));
    expect(panel().getByText('PC-AN · đang ở bước implement')).toBeTruthy();
    expect(panel().queryByRole('button', { name: 'Mở session' })).toBeNull();
  });

  it.each([
    ['transition_not_allowed', 'Trạm không cho bắt đầu thẻ này.'],
    ['limit_reached', 'Máy không bắt đầu được thẻ này.'],
  ] as const)('AC-17-37: máy bỏ qua thẻ vì %s → lý do hiện trên thẻ và trong chi tiết, nói cách để xét lại', async (startRefused, text) => {
    await openCard({ state: 'ready' }, null, { startRefused });
    // Bảng tải lại sau khi khung thẻ đã mở: chờ chữ hiện ra rồi mới xem thẻ.
    expect(await screen.findByText(`Máy bỏ qua: ${text}`)).toBeTruthy();
    const tile = (await screen.findByText('Máy bỏ qua')).closest<HTMLElement>(`[data-card="${ID}"]`) as HTMLElement;
    expect(within(tile).getByText(text)).toBeTruthy();
    expect(panel().getByText(`Máy bỏ qua: ${text}`)).toBeTruthy();
    expect(panel().getByText(/bấm "Nhận tiếp" thì máy xét lại/)).toBeTruthy();
  });

  it('thẻ đã rời "Sẵn sàng" → không hiện lý do bỏ qua cũ', async () => {
    await openCard({}, fakeClaim(), { startRefused: 'card_changed' });
    expect(screen.queryByText(/Máy bỏ qua/)).toBeNull();
  });

  it('AC-17-27: bị chặn → lý do hiện trên thẻ và trong chi tiết, nói rõ không tự chạy lại', async () => {
    await openCard({ blocked: { reason: 'Người duyệt từ chối' } }, fakeClaim());
    expect(screen.getAllByText('Người duyệt từ chối')).toHaveLength(2);
    expect(panel().getByText('App không tự chạy lại thẻ này.')).toBeTruthy();
  });

  it('lý do là mã của engine → hiện chữ, không hiện mã', async () => {
    await openCard({ blocked: { reason: 'approval_rejected' } });
    expect(screen.getAllByText('bị từ chối khi duyệt')).toHaveLength(2);
    cleanup();
    await openCard({ blocked: { reason: 'cancelled' } });
    expect(screen.getAllByText('session đã bị huỷ')).toHaveLength(2);
  });

  it('AC-17-05: sửa yêu cầu sau khi nhận → "Cần nhận lại", không có nút Bắt đầu', async () => {
    const { user, fake, sent } = await openBoard();
    await user.click(screen.getByRole('button', { name: /^Nhận việc của tôi/ }));
    await user.click(await screen.findByRole('button', { name: 'Nhận 1 việc' }));
    await user.click(await screen.findByRole('button', { name: 'Lọc theo ngày' }));
    expect(await screen.findByRole('button', { name: 'Bắt đầu' })).toBeTruthy();
    act(() => fake.editElsewhere(WEB, fakeId('C', 12), { request: 'Khác' }));
    expect(await screen.findByText('Cần nhận lại')).toBeTruthy();
    expect(screen.getByText(/đã đổi sau khi bạn nhận/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Bắt đầu' })).toBeNull();
    expect(sent('board.card.start')).toEqual([]);
  });
});
