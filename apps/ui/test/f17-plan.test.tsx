// @vitest-environment jsdom
// Màn Lập sprint (F17 §4.7, §5; T-17-79) trong app thật với engine giả.
import { ApiFailure, apiError, type BoardPlan, type Card } from '@aidev/contracts';
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import '../src/screens/board/plan/PlanView.tsx';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

beforeAll(installDomStubs);
beforeEach(() => void vi.spyOn(console, 'error'));
afterEach(() => (cleanup(), vi.restoreAllMocks()));

const { an, binh } = FAKE_MEMBERS;
const id = (n: number) => fakeId('C', n);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const left = () => screen.getByRole('region', { name: /^Backlog/ });
const right = () => screen.getByRole('region', { name: /^Trong kế hoạch/ });
const codes = (region: HTMLElement) => [...region.querySelectorAll('li')].map((li) => /WS-\d+/.exec(li.textContent)?.[0]);
const row = (n: number) => document.querySelector(`[data-card="${id(n)}"]`) as HTMLElement;

/** Backlog có các thẻ này, không có WS-14 của bảng mẫu. */
async function openPlan(cards: [number, Partial<Card>?][], { lng = 'vi' as 'vi' | 'ja', offline = false } = {}) {
  const board = defaultFakeBoard();
  board.cards.push(...cards.map(([n, over]) => fakeCard(n, { title: `Thẻ ${n}`, ...over })));
  const env = await openBoard({ board, lng });
  if (offline) act(() => env.fake.setStatus({ connection: 'offline' }));
  await env.user.click(button(lng === 'vi' ? 'Lập sprint' : 'スプリントを計画'));
  if (lng === 'vi') await screen.findByRole('region', { name: /^Trong kế hoạch/ });
  const saves = () => env.sent('board.plan.save') as { planRev: number; plan: BoardPlan['plan'] }[];
  const stored = async () => (await env.engine.call('board.plan.get', { projectId: WEB })).current;
  /** Chờ lần tự lưu gần nhất xong. */
  const saved = () => waitFor(() => expect(screen.getByText('Đã lưu trên máy này. Nhóm chưa thấy kế hoạch.')).toBeTruthy(), { timeout: 3000 });
  /** Cửa sổ khác lưu bản có mục tiêu này; cửa sổ đang thử chưa hay biết. */
  const saveElsewhere = async (goal: string) => {
    const now = (await stored()) as BoardPlan;
    await env.engine.call('board.plan.save', { projectId: WEB, planRev: now.rev, plan: { ...now.plan, sprint: { ...now.plan.sprint, goal } } });
  };
  const pick = async (region: HTMLElement, ...numbers: number[]) => {
    for (const n of numbers) await env.user.click(within(region).getByLabelText(`Chọn WS-${n}`));
  };
  const add = async (...numbers: number[]) => {
    await pick(left(), ...numbers);
    await env.user.click(button(`Thêm ${numbers.length} thẻ`));
  };
  return { ...env, board, saves, stored, saved, saveElsewhere, pick, add };
}
const nine = Array.from({ length: 9 }, (_, i): [number] => [i + 21]);

function drag(from: HTMLElement, to: HTMLElement) {
  const start = createEvent.dragStart(from);
  Object.defineProperty(start, 'dataTransfer', { value: {} });
  fireEvent(from, start);
  fireEvent.dragOver(to);
  fireEvent.drop(to);
}

describe('soạn kế hoạch', () => {
  it('AC-17-46: 9 thẻ, gán một người cho 5 thẻ cùng lúc, đổi thứ tự, mở lại app → còn nguyên; trạm chưa nhận gì', async () => {
    const { user, engine, saves, stored, saved, pick, add, board } = await openPlan(nine);
    await add(...nine.map(([n]) => n));
    expect(codes(left())).toEqual(['WS-14']);
    await pick(right(), 21, 22, 23, 24, 25);
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Người phụ trách' }), 'Bình');
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Cỡ' }), 'M');
    await user.click(button('Đặt cho 5 thẻ'));
    await user.click(within(row(29)).getByRole('button', { name: 'Xếp chỗ WS-29' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Lên đầu' }));
    fireEvent.change(field('Mục tiêu'), { target: { value: 'Xuất dữ liệu' } });
    await saved();
    const plan = (await stored())?.plan;
    expect(plan?.items.map((i) => i.cardId)).toEqual([29, 21, 22, 23, 24, 25, 26, 27, 28].map(id));
    expect(plan?.items.map((i) => [i.assigneeId, i.size])).toEqual([[null, 'S'], ...Array(5).fill([binh, 'M']), ...Array(3).fill([null, 'S'])]);
    expect(plan?.sprint).toMatchObject({ name: 'Sprint 4', goal: 'Xuất dữ liệu' });
    // Gộp nhiều lần sửa vào một lần lưu.
    expect(saves().length).toBeLessThan(8);
    expect(board.cards.filter((c) => c.card.number > 20).every((c) => c.card.rev === 1 && c.card.assigneeId === null)).toBe(true);
    const names = new Set(engine.calls.map((c) => c.name));
    expect(['board.card.save', 'board.card.move', 'board.sprint.open', 'board.sprint.close', 'board.plan.send'].filter((n) => names.has(n))).toEqual([]);

    cleanup();
    await renderShellApp('vi', { engine });
    await user.keyboard('{Control>}6{/Control}');
    await user.click(await screen.findByRole('button', { name: 'Lập sprint' }, { timeout: 5000 }));
    await waitFor(() => expect(codes(right())).toEqual([29, 21, 22, 23, 24, 25, 26, 27, 28].map((n) => `WS-${n}`)));
    expect(field('Mục tiêu').value).toBe('Xuất dữ liệu');
  }, 30_000);

  it('F17 R37: đóng màn hoặc sang màn khác ngay sau khi gõ thì phần vừa gõ vẫn được lưu', async () => {
    const { user, stored } = await openPlan([[21]]);
    await user.type(field('Mục tiêu'), 'A');
    await user.click(button('Quay lại bảng'));
    expect(document.activeElement).toBe(button('Lập sprint'));
    await waitFor(async () => expect((await stored())?.plan.sprint.goal).toBe('A'));
    await user.click(button('Lập sprint'));
    await user.type(await screen.findByLabelText('Mục tiêu'), 'B');
    await user.keyboard('{Control>}1{/Control}');
    await waitFor(async () => expect((await stored())?.plan.sprint.goal).toBe('AB'), { timeout: 3000 });
    await user.keyboard('{Control>}6{/Control}');
    expect(field('Mục tiêu').value).toBe('AB');
  });

  it('NFR-09: xếp thứ tự chỉ bằng bàn phím; focus ở lại đúng thẻ, vị trí mới được đọc', async () => {
    const { user, add } = await openPlan([[21], [22], [23]]);
    await add(21, 22, 23);
    act(() => within(row(23)).getByRole('button', { name: 'Xếp chỗ WS-23' }).focus());
    await user.keyboard('{Enter}');
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual(['Lên một chỗ', 'Lên đầu', 'Bỏ khỏi kế hoạch']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(codes(right())).toEqual(['WS-21', 'WS-23', 'WS-22']));
    expect(screen.getByText('WS-23 ở vị trí 2 trên 3.').getAttribute('role')).toBe('status');
    await waitFor(() => expect(document.activeElement).toBe(within(row(23)).getByRole('button', { name: 'Xếp chỗ WS-23' })));
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Bỏ khỏi kế hoạch' }));
    await waitFor(() => expect(document.activeElement).toBe(within(row(22)).getByRole('button', { name: 'Xếp chỗ WS-22' })));
    expect(codes(left())).toEqual(['WS-14', 'WS-23']);
  });

  it('F17 R36: kéo thả đổi thứ tự, kéo từ Backlog vào đúng chỗ', async () => {
    const { add } = await openPlan([[21], [22], [23]]);
    await add(21, 22);
    drag(row(22), row(21));
    await waitFor(() => expect(codes(right())).toEqual(['WS-22', 'WS-21']));
    drag(row(23), row(21));
    await waitFor(() => expect(codes(right())).toEqual(['WS-22', 'WS-23', 'WS-21']));
    drag(row(22), right());
    await waitFor(() => expect(codes(right())).toEqual(['WS-23', 'WS-21', 'WS-22']));
  });

  it('NFR-09, F17 R36: đặt cho một thẻ xong thì focus về tiêu đề danh sách; thẻ bỏ ra rồi thêm lại không tự được chọn', async () => {
    const { user, add, pick } = await openPlan([[21], [22]]);
    await add(21, 22);
    await pick(right(), 21);
    await user.selectOptions(within(right()).getByRole('combobox', { name: 'Cỡ' }), 'M');
    await user.click(button('Đặt cho 1 thẻ'));
    expect(document.activeElement).toBe(within(right()).getByRole('heading', { name: /^Trong kế hoạch/ }));
    await pick(right(), 21);
    await user.click(button('Bỏ 1 thẻ ra'));
    await add(21);
    expect(within(right()).getByLabelText<HTMLInputElement>('Chọn WS-21').checked).toBe(false);
  });

  it('F17 R36: chọn quá 100 thẻ thì không thêm được, màn nói còn chỗ cho bao nhiêu', async () => {
    const { user } = await openPlan(Array.from({ length: 101 }, (_, i): [number] => [i + 100]));
    await user.click(within(left()).getByRole('checkbox', { name: 'Chọn tất cả' }));
    expect(button('Thêm 102 thẻ').disabled).toBe(true);
    expect(screen.getByText('Một kế hoạch có tối đa 100 thẻ. Còn chỗ cho 100 thẻ, bạn đang chọn 102.')).toBeTruthy();
    for (const n of [14, 100]) await user.click(within(left()).getByLabelText(`Chọn WS-${n}`));
    await user.click(button('Thêm 100 thẻ'));
    expect(codes(right())).toHaveLength(100);
    expect(codes(left())).toEqual(['WS-14', 'WS-100']);
    drag(row(100), right());
    expect((await screen.findByText(/^Kế hoạch đã đủ 100 thẻ/)).className).toBe('sh-warn-line');
    expect(codes(right())).toHaveLength(100);
  }, 30_000);
});

describe('mục còn thiếu và khối lượng', () => {
  it('AC-17-48: thẻ thiếu người, thẻ thiếu điều kiện xong, thẻ cỡ L ghi đúng từng mục; điền xong thì hết', async () => {
    const { user, add, board } = await openPlan([[21], [22, { assigneeId: an, criteria: [] }], [23, { assigneeId: binh, size: 'L' }]]);
    await add(21, 22, 23);
    const gaps = (n: number) => within(row(n)).queryAllByRole('button', { name: /, điền / }).map((b) => b.textContent);
    expect([21, 22, 23].map(gaps)).toEqual([['người phụ trách'], ['điều kiện xong'], ['cỡ S hoặc M (cỡ L phải tách)']]);
    expect(screen.getByText('3 thẻ còn thiếu mục.')).toBeTruthy();
    await user.click(within(row(21)).getByRole('button', { name: 'WS-21, điền người phụ trách' }));
    expect(document.activeElement).toBe(field('Người phụ trách của WS-21'));
    await user.selectOptions(field('Người phụ trách của WS-21'), 'Bình');
    await user.selectOptions(field('Cỡ của WS-23'), 'M');
    // Mục nằm trên thẻ: mở thẳng form; người và cỡ là của kế hoạch nên form không hỏi lại.
    await user.click(within(row(22)).getByRole('button', { name: 'WS-22, điền điều kiện xong' }));
    const panel = within(screen.getByRole('complementary', { name: /^WS-22/ }));
    expect(panel.queryByLabelText('Người phụ trách')).toBeNull();
    await user.type(panel.getByLabelText('Điều kiện xong'), 'Có nút');
    await user.click(panel.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect([21, 22, 23].map(gaps)).toEqual([[], [], []]));
    expect(board.cards.find((c) => c.card.id === id(22))?.card).toMatchObject({ criteria: ['Có nút'], assigneeId: an, rev: 2 });
    expect(screen.getByText('Mọi thẻ đã đủ mục, tên và ngày sprint đã đúng.')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: /^WS-22/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(row(22)).getByRole('button', { name: 'Thẻ 22' })));
  });

  it('F17 §5: thẻ thiếu hai mục: điền xong mục đầu rồi bấm mục sau thì form mở lại', async () => {
    const { user, add } = await openPlan([[21, { assigneeId: an, request: '', criteria: [] }]]);
    await add(21);
    await user.click(button('WS-21, điền yêu cầu'));
    await user.type(field('Yêu cầu'), 'Thêm nút');
    await user.click(button('Lưu'));
    await waitFor(() => expect(screen.queryByLabelText('Điều kiện xong')).toBeNull());
    await user.click(await screen.findByRole('button', { name: 'WS-21, điền điều kiện xong' }));
    expect(field('Điều kiện xong').value).toBe('');
  });

  it('F17 R38: thẻ tự lưu ở màn này giữ đúng số bản mới, không thành "vừa đổi"', async () => {
    const { user, add, stored } = await openPlan([[22, { assigneeId: an, criteria: [] }]]);
    await add(22);
    await user.click(within(row(22)).getByRole('button', { name: 'WS-22, điền điều kiện xong' }));
    await user.type(field('Điều kiện xong'), 'Có nút');
    await user.click(button('Lưu'));
    await waitFor(async () => expect((await stored())?.plan.items).toEqual([{ cardId: id(22), rev: 2, assigneeId: an, size: 'S' }]), { timeout: 3000 });
  });

  it('F17 R39: khối lượng là số đếm, ghi rõ không phải ước lượng thời gian; nhắc khi chỉ một người phụ trách', async () => {
    const { user, add } = await openPlan([[21, { assigneeId: an, mode: 'agent' }], [22, { assigneeId: an, size: 'M', mode: 'agent' }]]);
    await add(21, 22);
    const table = screen.getByRole('table');
    expect(table.querySelector('caption')?.textContent).toContain('không phải ước lượng thời gian');
    expect(within(table).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['Người phụ trách', 'Cỡ S', 'Cỡ M', 'Cỡ L', 'Chưa có cỡ', 'Đang làm', 'Trần token'], ['An', '1', '1', '0', '0', '1', '2.500.000'],
    ]);
    expect(screen.getByText(/^Cả sprint chỉ có An phụ trách/)).toBeTruthy();
    await user.selectOptions(field('Người phụ trách của WS-22'), 'Bình');
    expect(screen.queryByText(/^Cả sprint chỉ có/)).toBeNull();
  });

  it('thẻ rời Backlog trong lúc soạn: dòng báo rõ, bỏ ra được', async () => {
    const { user, fake, add } = await openPlan([[21, { assigneeId: an }]]);
    await add(21);
    act(() => fake.editElsewhere(WEB, id(21), { state: 'cancelled' }));
    expect(await within(right()).findByText('Thẻ không còn ở Backlog. Hãy bỏ ra khỏi kế hoạch.')).toBeTruthy();
    await user.click(button('Xếp chỗ WS-21'));
    await user.click(await screen.findByRole('menuitem', { name: 'Bỏ khỏi kế hoạch' }));
    expect(codes(right())).toEqual([]);
  });
});

describe('lưu bản nháp', () => {
  it('F17 R37: lưu lỗi thì chữ còn nguyên và có nút lưu lại', async () => {
    const { user, engine, fake, stored, saved } = await openPlan([[21]]);
    engine.handle('board.plan.save', () => {
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    await user.type(field('Mục tiêu'), 'Còn đây');
    expect((await screen.findByRole('alert', undefined, { timeout: 3000 })).textContent).toContain('Chưa lưu được kế hoạch (internal)');
    await user.click(button('Quay lại bảng'));
    await user.click(button('Lập sprint'));
    expect((await screen.findByLabelText<HTMLInputElement>('Mục tiêu')).value).toBe('Còn đây');
    engine.handle('board.plan.save', fake.handlers['board.plan.save']);
    await user.click(await screen.findByRole('button', { name: 'Lưu lại' }));
    await saved();
    expect((await stored())?.plan.sprint.goal).toBe('Còn đây');
  });

  it('tên quá dài thì chưa gửi, báo ở đúng ô; rút ngắn lại thì lưu', async () => {
    const { saves, saved } = await openPlan([[21]]);
    fireEvent.change(field('Tên sprint'), { target: { value: 'x'.repeat(101) } });
    expect(screen.getByText('Chưa lưu. Sửa ô báo đỏ trước.')).toBeTruthy();
    expect(field('Tên sprint').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field('Tên sprint'), { target: { value: 'Sprint X' } });
    await saved();
    expect(saves().map((s) => s.plan.sprint.name)).toEqual(['Sprint X']);
  });

  it('cửa sổ khác vừa lưu: hiện bản đó, nói rõ, lấy lại được bản của mình', async () => {
    const { user, engine, add, stored, saved } = await openPlan([[21], [22]]);
    await add(21);
    await saved();
    const now = await stored();
    const other = { ...(now as BoardPlan).plan, sprint: { ...(now as BoardPlan).plan.sprint, goal: 'Của cửa sổ kia' } };
    await engine.call('board.plan.save', { projectId: WEB, planRev: now?.rev ?? 0, plan: other });
    await add(22);
    expect((await screen.findByRole('alert', undefined, { timeout: 3000 })).textContent).toContain('vừa được đổi ở cửa sổ khác');
    expect(field('Mục tiêu').value).toBe('Của cửa sổ kia');
    expect(codes(right())).toEqual(['WS-21']);
    await user.click(button('Lấy lại bản của tôi'));
    expect(codes(right())).toEqual(['WS-21', 'WS-22']);
    await saved();
    expect((await stored())?.plan.items).toHaveLength(2);
  });

  it('F17 R37: gõ tiếp sau khi bị cửa sổ khác thay thì vẫn lấy lại được bản của mình', async () => {
    const { user, add, stored, saved, saveElsewhere } = await openPlan([[21], [22]]);
    await add(21);
    await saved();
    await saveElsewhere('Của cửa sổ kia');
    await add(22);
    await screen.findByRole('button', { name: 'Lấy lại bản của tôi' }, { timeout: 3000 });
    await user.type(field('Mục tiêu'), '!');
    await waitFor(async () => expect((await stored())?.plan.sprint.goal).toBe('Của cửa sổ kia!'), { timeout: 3000 });
    // Thay lần nữa: vẫn là bản đầu, đúng bản mà nút đang nói tới.
    await saveElsewhere('Lần hai');
    await user.type(field('Mục tiêu'), '?');
    await waitFor(() => expect(field('Mục tiêu').value).toBe('Lần hai'), { timeout: 3000 });
    await user.click(button('Lấy lại bản của tôi'));
    expect(codes(right())).toEqual(['WS-21', 'WS-22']);
    expect(screen.queryByRole('button', { name: 'Lấy lại bản của tôi' })).toBeNull();
    expect(document.activeElement?.id).toBe('bd-plan-title');
    await saved();
    expect((await stored())?.plan.items).toHaveLength(2);
  });

  it('F17 R37: sửa trong lúc một lần lưu đang chạy thì phần sửa sau vẫn được lưu, nối tiếp đúng số bản', async () => {
    const { user, engine, fake, saves, stored } = await openPlan([[21]]);
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const save = fake.handlers['board.plan.save'];
    engine.handle('board.plan.save', async (input) => {
      await gate;
      return save(input);
    });
    await user.type(field('Mục tiêu'), 'A');
    await waitFor(() => expect(saves()).toHaveLength(1), { timeout: 3000 });
    await user.type(field('Mục tiêu'), 'B');
    release();
    await waitFor(async () => expect((await stored())?.plan.sprint.goal).toBe('AB'), { timeout: 3000 });
    expect(saves().map((x) => [x.planRev, x.plan.sprint.goal])).toEqual([[0, 'A'], [1, 'AB']]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('F17 R24, R37: tin kế hoạch từ cửa sổ khác tới cùng đợt với tin mất kết nối vẫn được đọc', async () => {
    const { engine, add, saved, saveElsewhere } = await openPlan([[21]]);
    await add(21);
    await saved();
    await saveElsewhere('Của cửa sổ kia');
    expect(field('Mục tiêu').value).toBe('');
    const now = await engine.call('board.status', {});
    act(() => engine.emit('board', [{ type: 'status', status: { ...now, connection: 'offline' } }, { type: 'plan', projectId: WEB }]));
    await waitFor(() => expect(field('Mục tiêu').value).toBe('Của cửa sổ kia'));
  });

  it('bỏ kế hoạch có hỏi lại; bỏ xong màn trống, focus không rơi', async () => {
    const { user, add, saved, stored } = await openPlan([[21]]);
    expect(button('Bỏ kế hoạch…').disabled).toBe(true);
    await add(21);
    await saved();
    await user.click(button('Bỏ kế hoạch…'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Bỏ kế hoạch' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(await stored()).toBeNull();
    expect(codes(right())).toEqual([]);
    await waitFor(() => expect(document.activeElement?.id).toBe('bd-plan-title'));
  });

  it('F17 R24, R37: mất kết nối trạm vẫn soạn và lưu được, chỉ không sửa được thẻ', async () => {
    const { user, add, saved, stored } = await openPlan([[21, { criteria: [] }]], { offline: true });
    expect(screen.getByText('Đang mất kết nối: vẫn soạn được kế hoạch, chưa sửa được nội dung thẻ.')).toBeTruthy();
    await add(21);
    await saved();
    expect((await stored())?.plan.items).toHaveLength(1);
    await user.click(button('WS-21, điền điều kiện xong'));
    await user.type(field('Điều kiện xong'), 'Có nút');
    expect(button('Lưu').disabled).toBe(true);
  });

  it('engine chưa có phần này: nói rõ và quay lại được', async () => {
    const { engine, user } = await openBoard();
    engine.handle('board.plan.get', () => {
      throw new ApiFailure(apiError('unsupported', 'fake', { reason: 'not_implemented' }));
    });
    await user.click(button('Lập sprint'));
    expect((await screen.findByRole('alert')).textContent).toBe('Bản app này chưa có chức năng này.');
    await user.click(button('Quay lại bảng'));
    expect(screen.getByRole('region', { name: /^Sẵn sàng/ })).toBeTruthy();
  });
});

it('F17 R37: chép Markdown theo đúng thứ tự, chữ trong thẻ không thành định dạng', async () => {
  const { user, add } = await openPlan([[21, { title: '[bấm](https://example.test) *x*', assigneeId: an }], [22, { criteria: [] }]]);
  await add(21, 22);
  await user.click(button('Chép ra Markdown'));
  expect(await screen.findByText('Đã chép.')).toBeTruthy();
  const text = await navigator.clipboard.readText();
  expect(text).toMatch(/^# Sprint 4\n\n- Ngày bắt đầu: \d{4}-\d\d-\d\d\n- Ngày kết thúc: \d{4}-\d\d-\d\d\n\n/);
  expect(text.slice(text.indexOf('1. '))).toBe(
    '1. WS-21 `[bấm](https://example.test)` \\*x\\*\n   - Cỡ S · phụ trách: An\n2. WS-22 Thẻ 22\n   - Cỡ S · Chưa có người phụ trách\n   - Còn thiếu: điều kiện xong và người phụ trách\n',
  );
});

it('NFR-10: tiếng Nhật, ký tự vô hình trong tiêu đề và tên hiện ra', async () => {
  const { user } = await openPlan([[21, { title: 'Sửa\u202Echân trang' }]], { lng: 'ja' });
  const backlog = await screen.findByRole('region', { name: 'バックログ（2）' });
  expect(backlog.textContent).toContain('Sửa⟨U+202E⟩chân trang');
  await user.click(within(backlog).getByRole('checkbox', { name: 'WS-21 を選択' }));
  await user.click(button('1 件を追加'));
  const planned = screen.getByRole('region', { name: '計画中のタスク（1）' });
  expect(within(planned).getByRole('button', { name: 'WS-21：担当者を入力' })).toBeTruthy();
  expect(screen.getByText('1 件のタスクに不足している項目があります。')).toBeTruthy();
  expect(planned.closest('section.bd-plan')?.textContent).not.toMatch(/plan\.|gap\./);
});
