// @vitest-environment jsdom
// Thẻ vừa đổi, đưa đi và đưa tiếp ở màn Lập sprint (F17 R38, R40, R41; T-17-80) với engine giả.
import { ApiFailure, apiError, type BoardPlan, type Card, type PlanSend } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_MEMBERS, fakeId, fakeSprint } from '../src/screens/board/fake-data.ts';
import { button, codes, field, id, left, mountPlan, openPlan, right, row, WEB, type Cards, type OpenPlanOptions } from './f17-plan-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const { an, binh } = FAKE_MEMBERS;
const NINE = [21, 22, 23, 24, 25, 26, 27, 28, 29];
const cards = (over: Partial<Card> = {}): Cards => NINE.map((n) => [n, { mode: 'agent', ...over }] as const);
/** Chín thẻ đủ mục trong kế hoạch, giao cho Bình cỡ M; trên bảng chưa có người. Chưa có sprint mở. */
const openNine = (over: OpenPlanOptions = {}) => openPlan(cards(), { planned: NINE, assign: { assigneeId: binh, size: 'M' }, board: { sprints: [fakeSprint(3)] }, ...over });
type Env = Awaited<ReturnType<typeof openPlan>>;

const openButton = (n: number) => button(`Đưa ${n} thẻ sang "Sẵn sàng"…`);
const area = () => screen.getByRole('region', { name: 'Đưa kế hoạch đi' });
const send = async ({ user }: Env, n: number) => {
  await user.click(openButton(n));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `Đưa ${n} thẻ đi` }));
};
const cardOf = ({ board }: Env, n: number) => board.cards.find((c) => c.card.number === n)?.card as Card;
const calls = ({ engine }: Env, name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
/** Chờ phần đưa đi nói câu này; đưa hết các thẻ mất nhiều nhịp nên hạn dài hơn mặc định. */
const inArea = (text: string | RegExp) => waitFor(() => expect(document.querySelector('.bd-plan-send')?.textContent).toMatch(text), { timeout: 10_000 });
/** Mất kết nối ngay sau khi `n` thẻ đã đi, chỉ một lần. */
const cutAfter = (n: number): OpenPlanOptions['onSend'] => {
  let cut = false;
  return (s, fake) => {
    if (cut || s.items.filter((i) => i.step === 'ready').length !== n) return;
    cut = true;
    fake.setStatus({ connection: 'offline' });
  };
};
/** Engine trả mãi một trạng thái của lần đưa đi. */
const freeze = async (env: Env, over: Partial<PlanSend>, sent = 0) => {
  const now = (await env.stored()) as BoardPlan;
  const items = NINE.map((n, i): PlanSend['items'][number] => ({ cardId: id(n), step: i < sent ? 'ready' : 'waiting', before: { assigneeId: null, size: 'S' } }));
  env.engine.handle('board.plan.get', () => ({ current: { ...now, send: { state: 'sending', sprintId: fakeId('S', 4), items, ...over } } }));
  act(() => env.engine.emit('board', [{ type: 'plan', projectId: WEB }]));
};

describe('AC-17-47, F17 R38: thẻ vừa đổi trên bảng', () => {
  it('dòng báo "vừa đổi", nút đưa đi tắt; xem bản mới, thấy phần đổi, xác nhận thì nút bật lại', async () => {
    const env = await openNine();
    expect(openButton(9).disabled).toBe(false);
    act(() => env.fake.editElsewhere(WEB, id(22), { request: 'Yêu cầu mới', assigneeId: an }));
    expect(await within(row(22)).findByText('Thẻ vừa đổi trên bảng.')).toBeTruthy();
    expect(openButton(9).disabled).toBe(true);
    expect(document.getElementById(openButton(9).getAttribute('aria-describedby') ?? '')?.textContent).toBe('1 thẻ vừa đổi, cần xem lại.');
    await env.user.click(button('WS-22, xem bản mới'));
    const dialog = screen.getByRole('dialog', { name: 'WS-22 vừa đổi trên bảng' });
    expect(within(dialog).getByText('Yêu cầu mới')).toBeTruthy();
    expect(within(dialog).getAllByText('vừa đổi')).toHaveLength(1);
    expect(within(dialog).getByText('Trước đó:').textContent).toContain('Làm theo mô tả.');
    expect(within(dialog).getByText(/^Trên bảng: Cỡ S · .*An\. Kế hoạch đang đặt: Cỡ M · .*Bình\./)).toBeTruthy();
    await env.user.click(within(dialog).getByRole('button', { name: 'Dùng bản mới' }));
    expect(screen.getByText('Mọi thẻ đã đủ mục, tên và ngày sprint đã đúng.')).toBeTruthy();
    expect(openButton(9).disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(button('Xếp chỗ WS-22')));
    await env.saved();
    // Người và cỡ vẫn là của kế hoạch.
    expect((await env.stored())?.plan.items[1]).toEqual({ cardId: id(22), rev: 2, assigneeId: binh, size: 'M' });
  });

  it('thẻ đổi thêm lần nữa trong lúc đọc thì xác nhận xong vẫn là "vừa đổi"; mở lại màn thì chỉ còn bản mới để xem', async () => {
    const env = await openNine();
    act(() => env.fake.editElsewhere(WEB, id(22), { request: 'Bản hai' }));
    await env.user.click(await screen.findByRole('button', { name: 'WS-22, xem bản mới' }));
    act(() => env.fake.editElsewhere(WEB, id(22), { request: 'Bản ba' }));
    await waitFor(() => expect(cardOf(env, 22).rev).toBe(3));
    expect(within(screen.getByRole('dialog')).getByText('Bản hai')).toBeTruthy();
    await env.user.click(button('Dùng bản mới'));
    expect(await within(row(22)).findByText('Thẻ vừa đổi trên bảng.')).toBeTruthy();
    await env.reopen();
    await env.user.click(button('WS-22, xem bản mới'));
    expect(screen.getByRole('dialog').textContent).toMatch(/App không còn giữ bản cũ.*Bản ba/s);
    expect(screen.queryByText('Trước đó:')).toBeNull();
  });

  it('thẻ bị huỷ: dòng tổng không nói là đủ, không đưa đi được cho tới khi bỏ thẻ ra', async () => {
    const env = await openNine();
    act(() => env.fake.editElsewhere(WEB, id(23), { state: 'cancelled' }));
    expect(await screen.findByText('1 thẻ không còn ở Backlog.')).toBeTruthy();
    expect(screen.queryByText(/^Mọi thẻ đã đủ mục/)).toBeNull();
    expect(openButton(9).disabled).toBe(true);
    await env.user.click(button('Xếp chỗ WS-23'));
    await env.user.click(await screen.findByRole('menuitem', { name: 'Bỏ khỏi kế hoạch' }));
    expect(openButton(8).disabled).toBe(false);
  });
});

describe('F17 R40: đưa đi', () => {
  it('lệnh đang chờ thì Esc và nút "Để sau" không đóng hộp; bị từ chối thì lỗi hiện ngay trong hộp', async () => {
    const env = await openNine();
    let refuse = () => {};
    env.engine.handle('board.plan.send', () => new Promise((_, reject) => {
      refuse = () => reject(new ApiFailure(apiError('conflict', 'fake', { reason: 'station_offline' })));
    }));
    await send(env, 9);
    await waitFor(() => expect(calls(env, 'board.plan.send')).toHaveLength(1));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Để sau' }).disabled).toBe(true);
    await env.user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeTruthy();
    act(() => refuse());
    expect((await dialog.findByRole('alert')).textContent).not.toBe('');
    await env.user.click(dialog.getByRole('button', { name: 'Để sau' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('F17 R41: trạm tắt giữa lúc đưa, tin mất kết nối và tin kế hoạch tới cùng đợt: màn hiện phần đã dừng, không kẹt ở tiến độ', async () => {
    const env = await openNine();
    await freeze(env, {}, 5);
    await inArea('Đã đưa 5/9 thẻ.');
    const { current } = await env.engine.call('board.plan.get', { projectId: WEB });
    const stopped = { ...(current as BoardPlan), send: { ...(current?.send as PlanSend), state: 'stopped' as const, reason: 'station_offline' as const } };
    env.engine.handle('board.plan.get', () => ({ current: stopped }));
    const status = await env.engine.call('board.status', {});
    act(() => env.engine.emit('board', [{ type: 'status', status: { ...status, connection: 'offline' } }, { type: 'plan', projectId: WEB }]));
    await inArea('Đã dừng, mới đưa 5/9 thẻ.');
    expect(button('Đưa tiếp')).toBeTruthy();
  });

  it('AC-17-49: chưa có sprint mở: lưu nốt chữ vừa gõ rồi mới gửi, bấm hai lần vẫn là một lần; xong thì nói đang chờ ai', async () => {
    const env = await openNine();
    fireEvent.change(field('Mục tiêu'), { target: { value: 'Vừa gõ' } });
    await env.user.click(openButton(9));
    const dialog = within(screen.getByRole('dialog', { name: 'Đưa 9 thẻ sang "Sẵn sàng"?' }));
    expect(dialog.getByText(/Chưa máy nào chạy cho tới khi người phụ trách đọc và nhận thẻ/)).toBeTruthy();
    expect(dialog.getByText('Sprint "Sprint 4" sẽ được mở, từ 4/1 đến 15/1.')).toBeTruthy();
    expect(dialog.queryAllByRole('radio')).toEqual([]);
    const submit = dialog.getByRole('button', { name: 'Đưa 9 thẻ đi' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await inArea('Đã đưa xong 9/9 thẻ.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls(env, 'board.plan.send')).toEqual([{ projectId: WEB, planRev: 2, confirmed: true, into: { sprint: 'new', close: null } }]);
    expect(env.board.sprints.filter((s) => s.state === 'open')).toMatchObject([{ name: 'Sprint 4', goal: 'Vừa gõ' }]);
    const ready = env.board.cards.map((c) => c.card).filter((c) => NINE.includes(c.number) && c.state === 'ready').sort((a, b) => a.position - b.position);
    expect(ready.map((c) => [c.number, c.assigneeId, c.size])).toEqual(NINE.map((n) => [n, binh, 'M']));
    expect(area().textContent).toContain('Đang chờ nhận: Bình 9 thẻ.');
    expect(document.activeElement).toBe(area());

    await env.user.click(button('Soạn kế hoạch mới'));
    await waitFor(() => expect(field('Tên sprint').value).toBe('Sprint 5'));
    expect(await env.stored()).toBeNull();
    expect(document.activeElement?.id).toBe('bd-plan-title');
  });

  it('AC-17-50: đang có sprint mở: phải tự chọn, hộp nêu hai cách bỏ thẻ; đóng và mở mới với từng thẻ ở đúng chỗ', async () => {
    const env = await openNine({ board: {} });
    await env.user.click(openButton(9));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/^Huỷ thẻ: thẻ không dùng lại được/)).toBeTruthy();
    expect(dialog.getByText('Giữ thẻ tới lúc đóng sprint, rồi đưa về Backlog.')).toBeTruthy();
    const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Đưa 9 thẻ đi' });
    expect(submit.disabled).toBe(true);
    await env.user.click(dialog.getByRole('radio', { name: 'Đóng Sprint 3 rồi mở Sprint 4' }));
    expect(within(dialog.getByRole('list', { name: 'Thẻ chưa xong' })).getAllByRole('listitem')).toHaveLength(3);
    await env.user.selectOptions(dialog.getByLabelText('Chỗ cho WS-12'), 'Về Backlog');
    await env.user.click(submit);
    await inArea('Đã đưa xong 9/9 thẻ.');
    const next = env.board.sprints.find((s) => s.state === 'open');
    expect(next?.name).toBe('Sprint 4');
    expect([12, 11, 9, 21, 29].map((n) => [cardOf(env, n).state, cardOf(env, n).sprintId])).toEqual([
      ['backlog', null], ['doing', next?.id], ['review', next?.id], ['ready', next?.id], ['ready', next?.id],
    ]);
  });

  it('AC-17-50: thêm vào sprint đang mở thì không sprint nào đóng hay mở; huỷ hộp thì chưa gửi gì', async () => {
    const env = await openNine({ board: {} });
    await env.user.click(openButton(9));
    await env.user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(openButton(9)));
    expect(calls(env, 'board.plan.send')).toEqual([]);
    await env.user.click(openButton(9));
    await env.user.click(screen.getByRole('radio', { name: 'Thêm vào Sprint 3' }));
    expect(screen.queryByRole('list', { name: 'Thẻ chưa xong' })).toBeNull();
    await env.user.click(button('Đưa 9 thẻ đi'));
    await inArea('Đã đưa xong 9/9 thẻ.');
    expect(env.board.sprints.map((s) => [s.name, s.state])).toEqual([['Sprint 2', 'closed'], ['Sprint 3', 'open']]);
    expect(cardOf(env, 21).sprintId).toBe(fakeId('S', 3));
  });

  it('chưa gửi khi bản nháp chưa lưu được, hoặc cửa sổ khác vừa lưu bản khác', async () => {
    const env = await openNine();
    env.engine.handle('board.plan.save', () => {
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    fireEvent.change(field('Mục tiêu'), { target: { value: 'A' } });
    await send(env, 9);
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toBe('Không thực hiện được (internal).');
    env.engine.handle('board.plan.save', env.fake.handlers['board.plan.save']);
    const now = (await env.stored()) as BoardPlan;
    await env.engine.call('board.plan.save', { projectId: WEB, planRev: now.rev, plan: { ...now.plan, items: now.plan.items.slice(1) } });
    await env.user.click(button('Đưa 9 thẻ đi'));
    expect(await within(screen.getByRole('dialog')).findByText(/^Kế hoạch vừa được đổi ở cửa sổ khác/)).toBeTruthy();
    expect(calls(env, 'board.plan.send')).toEqual([]);
  });

  it('engine đã nhận việc mà câu trả lời bị mất: hộp đóng và hiện tiến độ, không mời bấm lại', async () => {
    const env = await openNine();
    env.engine.handle('board.plan.send', (input) => {
      env.fake.handlers['board.plan.send'](input);
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    await send(env, 9);
    await inArea('Đã đưa xong 9/9 thẻ.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls(env, 'board.plan.send')).toHaveLength(1);
  });

  it('mất kết nối thì nút tắt và nói vì sao', async () => {
    await openNine({ offline: true });
    expect(openButton(9).disabled).toBe(true);
    expect(area().textContent).toContain('Nối lại trạm rồi mới đưa đi được.');
  });
});

describe('F17 R41: đang gửi, dừng và đưa tiếp', () => {
  it('đang gửi: có tiến độ, khoá mọi chỗ sửa; đọc thưa cho trình đọc màn hình; mở lại màn vẫn vậy', async () => {
    const env = await openNine();
    await freeze(env, {}, 5);
    const check = async () => {
      const bar = await within(area()).findByRole<HTMLProgressElement>('progressbar', { name: /^Đã đưa 5\/9 thẻ\./ });
      expect([bar.value, bar.max]).toEqual([5, 9]);
      expect(within(area()).getByRole('status').textContent).toBe('Đã đưa 3/9 thẻ.');
      expect(within(area()).queryAllByRole('button')).toEqual([]);
      for (const el of [field('Tên sprint'), field('Người phụ trách của WS-27'), button('Xếp chỗ WS-27'), button('Bỏ kế hoạch…')]) expect(el.matches(':disabled')).toBe(true);
      // Thẻ rời Backlog vì chính lần đưa đi thì không báo gì.
      expect(right().textContent).not.toMatch(/vừa đổi|không còn ở Backlog/);
    };
    await check();
    await env.reopen();
    await check();
    env.unmount();
    await mountPlan(env.engine);
    await check();
  });

  it('AC-17-51: mất kết nối sau thẻ thứ 5; app không tự gửi tiếp; mở lại app rồi "Đưa tiếp" thì đủ 9 thẻ, một sprint', async () => {
    const env = await openNine({ onSend: cutAfter(5) });
    await send(env, 9);
    await inArea('Đã dừng, mới đưa 5/9 thẻ. Đang mất kết nối tới trạm, chưa gửi được.');
    expect(button('Đưa tiếp').disabled).toBe(true);
    act(() => env.fake.setStatus({ connection: 'online' }));
    await waitFor(() => expect(button('Đưa tiếp').disabled).toBe(false));
    env.unmount();
    await mountPlan(env.engine);
    await inArea('Đã dừng, mới đưa 5/9 thẻ.');
    expect(codes(right())).toEqual(['WS-26', 'WS-27', 'WS-28', 'WS-29']);
    expect(calls(env, 'board.plan.resume')).toEqual([]);
    const resume = button('Đưa tiếp');
    fireEvent.click(resume);
    fireEvent.click(resume);
    await inArea('Đã đưa xong 9/9 thẻ.');
    expect(document.activeElement).toBe(area());
    expect(calls(env, 'board.plan.resume')).toHaveLength(1);
    expect(env.board.sprints.filter((s) => s.name === 'Sprint 4')).toHaveLength(1);
    expect(NINE.map((n) => cardOf(env, n).state)).toEqual(NINE.map(() => 'ready'));
  });

  it('AC-17-51: mất câu trả lời giữa hai lệnh của một thẻ thì không hiện "vừa đổi" và vẫn đưa tiếp được; người khác sửa thì có', async () => {
    const env = await openNine({ onSend: cutAfter(5) });
    await send(env, 9);
    await inArea('Đã dừng');
    act(() => env.fake.setStatus({ connection: 'online' }));
    // Trạm đã làm lệnh đặt người, app chưa nhận được câu trả lời.
    act(() => env.fake.editElsewhere(WEB, id(26), { assigneeId: binh, size: 'M' }));
    expect(await within(row(26)).findByText(/^Chưa rõ trạm đã nhận thẻ này chưa/)).toBeTruthy();
    expect(within(row(26)).queryByText('Thẻ vừa đổi trên bảng.')).toBeNull();
    act(() => env.fake.editElsewhere(WEB, id(28), { title: 'Khác' }));
    expect(await within(row(28)).findByText('Thẻ vừa đổi trên bảng.')).toBeTruthy();
    // Chỉ riêng thẻ đó không đi.
    await inArea('Đưa tiếp thì 1 thẻ vừa đổi hoặc đã rời Backlog sẽ ở lại, các thẻ khác vẫn đi.');
    await env.user.click(button('Đưa tiếp'));
    await inArea(/Đã đưa xong 8\/9 thẻ\..*WS-28 Khác: Thẻ vừa được sửa ở nơi khác/s);
    expect(codes(right())).toEqual(['WS-28']);
    expect(cardOf(env, 28)).toMatchObject({ state: 'backlog', assigneeId: null });
  });

  it('đưa tiếp mà có thẻ thiếu mục thì cả lần đưa bị từ chối, chưa gửi gì', async () => {
    const env = await openNine({ onSend: cutAfter(5) });
    await send(env, 9);
    await inArea('Đã dừng');
    act(() => env.fake.setStatus({ connection: 'online' }));
    await waitFor(() => expect(button('Đưa tiếp').disabled).toBe(false));
    // Thẻ đã sửa trong kế hoạch thì có lệnh mới, nên engine kiểm lại; bảng trên màn chưa kịp có thay đổi này.
    await env.user.selectOptions(field('Cỡ của WS-27'), 'S');
    Object.assign(cardOf(env, 27), { criteria: [] });
    await env.user.click(button('Đưa tiếp'));
    expect((await within(area()).findByRole('alert')).textContent).toBe('Chưa gửi thẻ nào: kế hoạch có thẻ vừa đổi hoặc còn thiếu mục. Xem lại từng dòng.');
    expect(cardOf(env, 26).state).toBe('backlog');
    act(() => env.engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]));
    await waitFor(() => expect(button('Đưa tiếp').disabled).toBe(true));
  });

  it('F17 R41: ngắt trạm lúc đang đưa thì nhắc nối trạm; nối lại thì nhắc xem lại các thẻ chưa đi, kể cả sau khi mở lại app, tới khi đưa tiếp', async () => {
    let cut = false;
    const env = await openNine({ onSend: (s, fake) => {
      if (cut || s.items.filter((i) => i.step === 'ready').length !== 7) return;
      cut = true;
      fake.setStatus({ connection: 'not_joined' });
    } });
    await send(env, 9);
    await inArea('Đã dừng, mới đưa 7/9 thẻ. Máy này chưa nối trạm');
    expect(area().textContent).not.toContain('Vừa nối lại trạm');
    expect(button('Đưa tiếp').disabled).toBe(true);
    act(() => env.fake.setStatus({ connection: 'online' }));
    const review = 'Đã dừng, mới đưa 7/9 thẻ. Vừa nối lại trạm. Xem lại các thẻ này trước khi đưa tiếp.';
    await inArea(`${review} WS-28 và WS-29`);
    expect(within(area()).getByRole('status').textContent).toBe(review);
    env.unmount();
    await mountPlan(env.engine);
    await inArea(review);
    await env.user.click(button('Đưa tiếp'));
    await inArea('Đã đưa xong 9/9 thẻ.');
    expect(area().textContent).not.toContain('Vừa nối lại trạm');
  });

  it('bản sao của bảng tới chậm: thẻ vừa đưa đi không bị báo "vừa đổi", không hiện lại ở Backlog, chưa đếm thiếu người chờ', async () => {
    const env = await openNine({ onSend: (s, fake) => {
      if (s.state === 'sending' && s.items[5]?.step === 'assigned') fake.setStatus({ connection: 'offline' });
    } });
    const copy = structuredClone(await env.engine.call('board.get', { projectId: WEB, opened: false }));
    env.engine.handle('board.get', () => copy);
    await send(env, 9);
    await inArea('Đã dừng, mới đưa 5/9 thẻ.');
    expect(codes(left())).toEqual(['WS-14']);
    expect(right().textContent).not.toMatch(/vừa đổi|không còn ở Backlog/);
    expect(within(row(26)).getByText('Thẻ đã có người phụ trách và cỡ mới, nhưng chưa sang "Sẵn sàng".')).toBeTruthy();
    expect(area().textContent).not.toContain('Đang chờ nhận');
    env.engine.handle('board.get', env.fake.handlers['board.get']);
    act(() => env.fake.setStatus({ connection: 'online' }));
    await inArea('Đang chờ nhận: Bình 5 thẻ.');
    expect(area().textContent).toContain('Bị mất kết nối tới trạm trong lúc đưa.');
    expect(right().textContent).not.toMatch(/vừa đổi/);
  });

  it('F17 R37: có tin `plan` thì đọc lại rồi mới lưu, không gửi số bản cũ; chữ vừa gõ lấy lại được', async () => {
    const env = await openNine();
    const { rev, plan } = (await env.stored()) as BoardPlan;
    env.fake.handlers['board.plan.save']({ projectId: WEB, planRev: rev, plan: { ...plan, sprint: { ...plan.sprint, name: 'Bản khác' } } });
    const before = env.saves().length;
    // Lần đọc theo tin chưa xong thì đã tới lúc lưu.
    env.engine.handle('board.plan.get', () => new Promise(() => undefined) as never);
    fireEvent.change(field('Mục tiêu'), { target: { value: 'Chữ của tôi' } });
    await act(async () => env.engine.emit('board', [{ type: 'plan', projectId: WEB }]));
    env.engine.handle('board.plan.get', env.fake.handlers['board.plan.get']);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(await screen.findByText('Kế hoạch vừa được đổi ở cửa sổ khác. Màn đang hiện bản mới đó.')).toBeTruthy();
    expect(field('Tên sprint').value).toBe('Bản khác');
    expect(env.saves()).toHaveLength(before);
  });

  it('app bị tắt lúc đang đưa thì không có mã lý do: vẫn nói bằng câu dễ hiểu', async () => {
    const env = await openNine();
    await freeze(env, { state: 'stopped' });
    await inArea('Đã dừng, mới đưa 0/9 thẻ. App đã tắt trong lúc đang đưa.');
    expect(button('Đưa tiếp').disabled).toBe(false);
  });

  it('F17 R40: sprint khác vừa được mở thì chưa gửi gì, hộp nói lý do và cho chọn lại', async () => {
    const env = await openNine();
    await env.user.click(openButton(9));
    // Người khác mở sprint ngay sau lúc bấm, bảng trên màn chưa kịp đọc lại.
    env.board.sprints.push(fakeSprint(4, { name: 'Sprint khác', state: 'open' }));
    await env.user.click(button('Đưa 9 thẻ đi'));
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toBe('Sprint đang mở của project vừa đổi ở nơi khác. Chọn lại nơi đưa các thẻ vào.');
    expect((await env.stored())?.send).toBeNull();
    act(() => env.engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]));
    await env.user.click(await screen.findByRole('radio', { name: 'Thêm vào Sprint khác' }));
    await env.user.click(button('Đưa 9 thẻ đi'));
    await inArea('Đã đưa xong 9/9 thẻ.');
  });

  it('F17 R41: đang dừng mà sprint đó đã đóng, sprint khác được mở → "Đưa tiếp" không gửi gì, chọn lại sprint rồi đưa nốt', async () => {
    const env = await openNine({ onSend: cutAfter(5) });
    await send(env, 9);
    await inArea('Đã dừng, mới đưa 5/9 thẻ.');
    act(() => env.fake.setStatus({ connection: 'online' }));
    for (const s of env.board.sprints) s.state = 'closed';
    env.board.sprints.push(fakeSprint(4, { name: 'Sprint khác', state: 'open' }));
    await waitFor(() => expect(button('Đưa tiếp').disabled).toBe(false));
    await env.user.click(button('Đưa tiếp'));
    await inArea('Đã dừng, mới đưa 5/9 thẻ. Sprint đang mở của project vừa đổi ở nơi khác.');
    expect(cardOf(env, 26).state).toBe('backlog');
    act(() => env.engine.emit('board', [{ type: 'changed', projectId: WEB, cardId: null }]));
    await env.user.click(button('Chọn lại sprint…'));
    await env.user.click(await screen.findByRole('radio', { name: 'Thêm vào Sprint khác' }));
    await env.user.click(button('Đưa 4 thẻ đi'));
    await inArea('Đã đưa xong 4/4 thẻ.');
  });

  it('AC-17-52: trạm từ chối thẻ thứ 3: các thẻ kia vẫn đi, thẻ đó ở lại kèm lý do, xem lại rồi đưa đi tiếp được', async () => {
    const env = await openNine({ onSend: (s, fake) => {
      if (s.state === 'sending' && s.items.filter((i) => i.step === 'ready').length === 1 && s.items[1]?.step === 'waiting') fake.editElsewhere(WEB, id(23), { request: 'Vừa sửa' });
    } });
    await send(env, 9);
    await inArea(/Đã đưa xong 8\/9 thẻ\..*WS-23 Thẻ 23: Thẻ vừa được sửa ở nơi khác/s);
    expect(codes(right())).toEqual(['WS-23']);
    expect(openButton(1).disabled).toBe(true);
    await env.user.click(await screen.findByRole('button', { name: 'WS-23, xem bản mới' }));
    await env.user.click(button('Dùng bản mới'));
    await env.user.click(openButton(1));
    await env.user.click(screen.getByRole('radio', { name: 'Thêm vào Sprint 4' }));
    await env.user.click(button('Đưa 1 thẻ đi'));
    await inArea('Đã đưa xong 1/1 thẻ.');
  });
});

describe('AC-17-52, F17 R41: thẻ đã có người và cỡ mới mà chưa đi', () => {
  /** WS-23 dừng ở giữa hai lệnh. */
  const openHalf = async () => {
    const env = await openNine({ onSend: (s, fake) => {
      if (s.state === 'sending' && s.items[2]?.step === 'assigned') fake.setStatus({ connection: 'offline' });
    } });
    // Engine giả làm hai lệnh liền nhau; ngắt mạng ở giữa thì lệnh sau hỏng.
    await send(env, 9);
    await inArea('Đã dừng, mới đưa 2/9 thẻ.');
    expect(await within(row(23)).findByText('Thẻ đã có người phụ trách và cỡ mới, nhưng chưa sang "Sẵn sàng".')).toBeTruthy();
    const ask = async () => {
      await env.user.click(button('Xếp chỗ WS-23'));
      await env.user.click(await screen.findByRole('menuitem', { name: 'Bỏ khỏi kế hoạch' }));
      return within(await screen.findByRole('dialog', { name: 'Bỏ 1 thẻ khỏi kế hoạch?' }));
    };
    return { ...env, ask };
  };

  it('bỏ ra và chọn trả lại thì người và cỡ về như cũ', async () => {
    const env = await openHalf();
    act(() => env.fake.setStatus({ connection: 'online' }));
    await waitFor(() => expect(button('Đưa tiếp').disabled).toBe(false));
    const dialog = await env.ask();
    expect(dialog.getByRole('listitem').textContent).toBe('WS-23: đang là Cỡ M · phụ trách: Bình. Trước đó: Cỡ S · Chưa có người phụ trách.');
    await env.user.click(dialog.getByRole('button', { name: 'Bỏ khỏi kế hoạch' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(cardOf(env, 23)).toMatchObject({ assigneeId: null, size: 'S', state: 'backlog', request: 'Làm theo mô tả.' });
    expect(codes(right())).not.toContain('WS-23');
    await waitFor(() => expect(document.activeElement).toBe(button('Xếp chỗ WS-24')));
  });

  it('không trả lại được thì thẻ ở nguyên trong kế hoạch và nói vì sao; chọn giữ thì bỏ ra được cả khi mất kết nối', async () => {
    const env = await openHalf();
    const dialog = await env.ask();
    const pick = (name: string) => env.user.click(dialog.getByRole('radio', { name }));
    const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Bỏ khỏi kế hoạch' });
    expect(submit.disabled).toBe(true);
    expect(dialog.getByRole('alert').textContent).toBe('Đang mất kết nối tới trạm, chưa gửi được.');
    await pick('Giữ người phụ trách và cỡ mới');
    expect(submit.disabled).toBe(false);
    await pick('Trả lại người phụ trách và cỡ cũ');
    act(() => env.fake.setStatus({ connection: 'online' }));
    await waitFor(() => expect(submit.disabled).toBe(false));
    env.engine.handle('board.card.save', () => {
      throw new ApiFailure(apiError('conflict', 'fake', { reason: 'card_changed' }));
    });
    await env.user.click(submit);
    expect((await dialog.findByRole('alert')).textContent).toMatch(/^Thẻ vừa được sửa ở nơi khác/);
    expect(row(23).closest('ol')).toBeTruthy();
    await pick('Giữ người phụ trách và cỡ mới');
    await env.user.click(submit);
    await waitFor(() => expect(codes(right())).not.toContain('WS-23'));
    expect(cardOf(env, 23).assigneeId).toBe(binh);
  });
});

it('NFR-10: tiếng Nhật, hộp xác nhận, lúc dừng và kết quả', async () => {
  const env = await openNine({ lng: 'ja', onSend: cutAfter(5) });
  await env.user.click(button('9 件を「準備完了」にする…'));
  const dialog = screen.getByRole('dialog', { name: '9 件を「準備完了」にしますか？' });
  expect(dialog.textContent).toContain('スプリント「Sprint 4」を開始します（1/4 ～ 1/15）。');
  await env.user.click(within(dialog).getByRole('button', { name: '9 件を送信' }));
  await waitFor(() => expect(document.querySelector('.bd-plan-send')?.textContent).toContain('9 件中 5 件を送信したところで停止しました。'), { timeout: 10_000 });
  act(() => env.fake.setStatus({ connection: 'online' }));
  await waitFor(() => expect(button('続きを送信').disabled).toBe(false));
  await env.user.click(button('続きを送信'));
  await waitFor(() => expect(document.querySelector('.bd-plan-send')?.textContent).toContain('引き受け待ち：Bình 9 件。'), { timeout: 10_000 });
  expect(document.querySelector('.bd-plan')?.textContent).not.toMatch(/send\.|changed\.|restore\.|Đ/);
});
