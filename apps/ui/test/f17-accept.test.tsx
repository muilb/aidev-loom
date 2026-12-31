// @vitest-environment jsdom
// Màn nhận việc (F17 R10, R10b, R11, AC-17-32; T-17-28), trong app thật với engine giả. Người dùng máy này là An.
import { cardAgentRequest, type ApiOutput, type Card } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

type Item = ApiOutput<'board.acceptPreview'>['items'][number];
const PR = { prUrl: 'https://github.example/acme/web/pull/30', headSha: 'c'.repeat(40), newPrReason: null, foreign: null, block: null } satisfies Item['pr'];
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const pick = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const rowOf = (name: RegExp) => within(pick(name).closest('li') as HTMLElement);
/** Chữ trình đọc màn hình đọc kèm ô chọn. */
const describedBy = (name: RegExp) => (pick(name).getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

/** Bảng mẫu có WS-12 chờ nhận; `cards` là các việc giao cho agent thêm vào. */
async function openAccept(cards: Partial<Card>[] = [], over: Partial<Item> = {}) {
  const board = defaultFakeBoard();
  cards.forEach((c, i) => board.cards.push(fakeCard(30 + i, { title: `Thẻ ${30 + i}`, state: 'ready', mode: 'agent', assigneeId: FAKE_MEMBERS.an, sprintId: fakeId('S', 3), ...c })));
  const r = await openBoard({ board });
  const read = r.fake.handlers['board.acceptPreview'];
  r.engine.handle('board.acceptPreview', ((i: { projectId: string }) => ({ items: read(i).items.map((x) => (x.cardId === fakeId('C', 30) ? { ...x, ...over } : x)) })) as never);
  await r.user.click(button(/^Nhận các việc của tôi/));
  await screen.findByRole('checkbox', { name: /WS-12/ });
  return r;
}

describe('màn nhận việc', () => {
  it('AC-17-32: yêu cầu gần trần có ký tự đổi hướng → hiện đủ, có dấu mã và cảnh báo, không tự chọn; chọn riêng mới nhận được', async () => {
    const request = `${'a'.repeat(19_000)}\u202E${'b'.repeat(899)}`;
    const { user, sent, fake } = await openAccept([{ request, criteria: ['Test đạt'] }]);
    const row = rowOf(/WS-30/);
    expect(document.querySelectorAll('.sh-source')[1]?.textContent).toBe(cardAgentRequest({ request, criteria: ['Test đạt'], workflow: 'implement', size: 'S', rework: [] }).replace('\u202E', '⟨U+202E⟩'));
    expect(row.getByText(/Có 1 ký tự ẩn/)).toBeTruthy();
    expect(describedBy(/WS-30/)).toMatch(/Có 1 ký tự ẩn/);
    expect(describedBy(/WS-12/)).toBe('');
    expect([pick(/WS-12/).checked, pick(/WS-30/).checked]).toEqual([true, false]);
    await user.click(pick(/WS-30/));
    await user.click(button('Nhận 2 việc'));
    await waitFor(() => expect(document.activeElement).toBe(button('Nhận các việc của tôi (0)')));
    const { items } = fake.handlers['board.acceptPreview']({ projectId: WEB });
    expect(items).toEqual([]);
    expect(sent('board.card.accept')).toEqual([{ projectId: WEB, items: [expect.objectContaining({ cardId: fakeId('C', 12), fromBase: false }), expect.objectContaining({ cardId: fakeId('C', 30) })] }]);
  });

  it('INV-22: bản sao bảng còn cũ → hiện cỡ và workflow của bản đang nhận', async () => {
    await openAccept([{ size: 'S', workflow: 'implement' }], { size: 'M', workflowId: 'fix-ticket' });
    expect(pick(/WS-30/).closest('li')?.querySelector('.sh-hint')?.textContent).toMatch(/^Cỡ: M · Workflow: fix-ticket/);
  });

  it('thẻ đổi trong lúc đang đọc → bỏ chọn, báo đọc lại; không nhận bản chưa đọc', async () => {
    const { user, fake } = await openAccept();
    act(() => fake.editElsewhere(WEB, fakeId('C', 12), { request: 'Yêu cầu khác' }));
    expect(await rowOf(/WS-12/).findByText(/vừa đổi hoặc vừa thêm/)).toBeTruthy();
    expect(pick(/WS-12/).checked).toBe(false);
    expect(describedBy(/WS-12/)).toMatch(/vừa đổi hoặc vừa thêm/);
    expect(button('Nhận 0 việc').disabled).toBe(true);
    await user.click(pick(/WS-12/));
    expect(button('Nhận 1 việc').disabled).toBe(false);
  });

  it('engine báo thẻ đã khác bản hiện → ở lại màn, nói rõ mấy việc chưa nhận', async () => {
    const { user, engine } = await openAccept();
    engine.handle('board.card.accept', (() => ({ accepted: [], changed: [fakeId('C', 12)] })) as never);
    await user.click(button('Nhận 1 việc'));
    expect((await screen.findByRole('alert')).textContent).toContain('1 việc vừa đổi nên chưa nhận');
  });

  it('thẻ bị chặn thì không chọn được và nói vì sao; làm lại từ base thì ghi rõ', async () => {
    await openAccept([{}], { blocked: 'workflow_untrusted', fromBase: true, fromBaseReason: 'commit_lost' });
    expect(pick(/WS-30/)).toMatchObject({ checked: false, disabled: true });
    expect(rowOf(/WS-30/).getByText(/workflow này chưa được tin cậy/)).toBeTruthy();
    expect(rowOf(/WS-30/).getByText(/không còn commit trong repo.*sẽ làm lại từ branch base/)).toBeTruthy();
  });

  it('AC-17-42: PR có commit của người khác → ghi ai viết; không sửa tiếp được → ghi "Sẽ mở PR mới" kèm lý do', async () => {
    const foreign = { count: 1, authors: [{ name: 'Chi', bot: false }], files: [{ path: 'src/a.ts', flagged: false }], moreFiles: 0 };
    const { engine, user, sent } = await openAccept([{}], { pr: { ...PR, foreign } });
    const where = () => within(rowOf(/WS-30/).getByRole('radiogroup', { name: 'Nơi sửa' }));
    expect(where().getByRole<HTMLInputElement>('radio', { name: 'Sửa tiếp trong PR này' }).checked).toBe(true);
    expect(rowOf(/WS-30/).getByRole('region', { name: '1 commit không do app đẩy' }).textContent).toContain('Chi');
    engine.handle('board.card.accept', (() => ({ accepted: [], changed: [fakeId('C', 30)] })) as never);
    await user.click(button('Nhận 2 việc'));
    expect(sent('board.card.accept')).toEqual([{ projectId: WEB, items: [expect.objectContaining({ pr: null }), expect.objectContaining({ pr: { target: 'continue', headSha: PR.headSha } })] }]);
    cleanup();
    await openAccept([{}], { pr: { ...PR, newPrReason: 'pr_history_rewritten' } });
    expect(describedBy(/WS-30/)).toBe('Sẽ mở PR mới: Lịch sử branch của PR đã bị viết lại.');
    expect(where().getByRole<HTMLInputElement>('radio', { name: 'Sửa tiếp trong PR này' }).disabled).toBe(true);
  });

  it('AC-17-42: chưa đọc được PR → chưa nhận được, nói vì sao; chọn "Mở PR mới" thì nhận được', async () => {
    const { user, engine, sent } = await openAccept([{}], { pr: { ...PR, headSha: null, block: 'pr_unreadable' } });
    expect(pick(/WS-30/)).toMatchObject({ checked: false, disabled: true });
    expect(describedBy(/WS-30/)).toContain('Chưa đọc được PR');
    await user.click(rowOf(/WS-30/).getByRole('radio', { name: 'Mở PR mới' }));
    expect(pick(/WS-30/)).toMatchObject({ checked: true, disabled: false });
    expect(rowOf(/WS-30/).queryByText(/Chưa đọc được PR/)).toBeNull();
    expect(describedBy(/WS-30/)).toBe('');
    engine.handle('board.card.accept', (() => ({ accepted: [], changed: [fakeId('C', 30)] })) as never);
    await user.click(button('Nhận 2 việc'));
    expect(sent('board.card.accept')).toEqual([{ projectId: WEB, items: [expect.anything(), expect.objectContaining({ pr: { target: 'new_pr', headSha: null } })] }]);
  });

  it('AC-17-42: PR có commit mới trong lúc đang mở màn → đọc lại, bỏ chọn và ghi commit của ai', async () => {
    const over: Partial<Item> = { pr: PR };
    const { engine } = await openAccept([{}], over);
    expect(pick(/WS-30/).checked).toBe(true);
    over.pr = { ...PR, headSha: 'd'.repeat(40), foreign: { count: 1, authors: [{ name: 'Chi', bot: false }], files: [{ path: 'src/a.ts', flagged: false }], moreFiles: 0 } };
    act(() => engine.emit('pr', [{ type: 'pr_feedback', prUrl: PR.prUrl, projectId: WEB, sessionId: fakeId('T', 1) }]));
    expect(await rowOf(/WS-30/).findByRole('region', { name: '1 commit không do app đẩy' })).toBeTruthy();
    expect(pick(/WS-30/).checked).toBe(false);
    expect(rowOf(/WS-30/).getByText(/vừa đổi hoặc vừa thêm/)).toBeTruthy();
  });

  it('AC-17-03: nhận xong chưa chạy gì; mở thẻ thấy nút Bắt đầu', async () => {
    const { user, sent } = await openAccept();
    await user.click(button('Nhận 1 việc'));
    await user.click(await screen.findByRole('button', { name: 'Lọc theo ngày' }));
    expect(await screen.findByRole('button', { name: 'Bắt đầu' })).toBeTruthy();
    expect(sent('board.card.start')).toEqual([]);
  });
});

it('AC-17-40: thẻ vừa bị trả lại → nút nhận đếm lại thẻ đó, và màn nhận có thẻ để nhận lần nữa', async () => {
  const board = defaultFakeBoard();
  const { fake, user, engine } = await openBoard({ board });
  await user.click(button('Nhận các việc của tôi (1)'));
  await user.click(await screen.findByRole('button', { name: 'Nhận 1 việc' }));
  await waitFor(() => expect(button('Nhận các việc của tôi (0)')).toBeTruthy());
  const at = () => ({ projectId: WEB, cardId: fakeId('C', 12), expectedRev: fake.handlers['board.get']({ projectId: WEB }).board?.cards.find((c) => c.card.id === fakeId('C', 12))?.card.rev ?? 0 });
  await act(() => engine.call('board.card.start', at()));
  await act(() => engine.call('board.card.release', { ...at(), reason: 'Chưa làm được' }));
  await user.click(await screen.findByRole('button', { name: 'Nhận các việc của tôi (1)' }));
  expect(await screen.findByRole('checkbox', { name: /WS-12/ })).toBeTruthy();
});
