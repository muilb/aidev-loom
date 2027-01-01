// @vitest-environment jsdom
// Chuyển thẻ trên bảng (F17 §5, R9, R24, NFR-09; T-17-19) bằng menu và kéo thả, trong app thật với engine giả.
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeBoardStatus, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(() => (cleanup(), vi.useRealTimers()));

async function open(extra: ReturnType<typeof fakeCard>[] = []) {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(15, { title: 'Sửa\u202Echân trang', assigneeId: FAKE_MEMBERS.an, position: 15 }), ...extra);
  const { engine, fake, user, sent, i18n } = await openBoard({ board });
  const column = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
  const codes = (name: string) => within(column(name)).queryAllByRole('listitem').map((li) => /WS-\d+/.exec(li.textContent)?.[0]);
  const moves = () => sent('board.card.move');
  return { engine, fake, user, column, codes, moves, i18n };
}
type Env = Awaited<ReturnType<typeof open>>;
const menuButton = (code: string) => screen.getByRole('button', { name: `Chuyển ${code}` });

/** Kéo thẻ `code` rồi thả vào `target`; jsdom không có `DataTransfer`. */
function drag(code: string, target: Element) {
  const li = menuButton(code).closest('li') as HTMLElement;
  const start = createEvent.dragStart(li);
  Object.defineProperty(start, 'dataTransfer', { value: {} });
  fireEvent(li, start);
  fireEvent.dragOver(target);
  fireEvent.drop(target);
}
const status = async (text: string) => waitFor(() => expect(screen.getAllByRole('status').some((s) => s.textContent === text)).toBe(true));

describe('chuyển thẻ', () => {
  it('thẻ hiện số việc, cỡ, người phụ trách, tiến độ; ký tự đảo hướng trong tiêu đề hiện ra', async () => {
    const { column, user } = await open();
    expect(column('Backlog').textContent).toContain('L · cần tách · Chưa có người phụ trách');
    expect(column('Backlog').textContent).toContain('Sửa⟨U+202E⟩chân trang');
    expect(column('Chờ review').textContent).toContain('Cỡ S · phụ trách: Bình · PR · chờ An review');
    await user.click(within(column('Chờ review')).getByRole('button', { name: /^Sửa đăng nhập/ }));
    expect(within(screen.getByRole('complementary', { name: /^WS-9/ })).getByText('Chờ review từ').nextSibling?.textContent).toBe('An');
    expect(screen.getByText('Sprint 3 · tới 15/1')).toBeTruthy();
  });

  it('bằng bàn phím: chuyển sang "Sẵn sàng", focus theo thẻ sang cột mới, có câu báo', async () => {
    const { user, codes } = await open();
    act(() => menuButton('WS-15').focus());
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Sẵn sàng' }));
    await status('WS-15 đã sang Sẵn sàng.');
    expect(codes('Sẵn sàng')).toEqual(['WS-12', 'WS-15']);
    await waitFor(() => expect(document.activeElement).toBe(menuButton('WS-15')));
  });

  it('chuyển xong mà thẻ bị bộ lọc ẩn → focus về thẻ bên cạnh; huỷ thẻ cuối của cột → về một thẻ còn thấy', async () => {
    // WS-14 đứng đầu bảng, WS-16 đứng ngay sau WS-15: tiêu điểm phải về WS-16, không phải thẻ đầu bảng.
    const { user, codes } = await open([fakeCard(16, { title: 'Thẻ bên cạnh', position: 16 })]);
    expect(codes('Backlog')).toEqual(['WS-14', 'WS-15', 'WS-16']);
    await user.click(screen.getByRole('button', { name: 'Sprint 2' }));
    act(() => menuButton('WS-15').focus());
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Sẵn sàng' }));
    await status('WS-15 đã sang Sẵn sàng.');
    expect(codes('Sẵn sàng')).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(menuButton('WS-16')));
    await user.click(screen.getByRole('button', { name: 'Sprint 2' }));
    await user.click(menuButton('WS-14'));
    await user.click(await screen.findByRole('menuitem', { name: 'Huỷ việc…' }));
    await user.click(await screen.findByRole('button', { name: 'Huỷ việc' }));
    await status('Đã huỷ WS-14.');
    await waitFor(() => expect(document.activeElement?.closest('[data-card]')).not.toBeNull());
  });

  it('Esc trong menu "Chuyển sang" chỉ đóng menu, khung thẻ còn nguyên', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Xuất CSV' }));
    await user.click(menuButton('WS-14'));
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(screen.getByRole('complementary', { name: /^WS-14/ })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: /^WS-14/ })).toBeNull();
  });

  it('thẻ thiếu mục: menu khoá và nêu đủ mục; kéo sang cũng bị từ chối, không gọi lệnh', async () => {
    const { user, column, moves } = await open();
    await user.click(menuButton('WS-14'));
    const item = await screen.findByRole('menuitem', { name: /^Sẵn sàng/ });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('người phụ trách và cỡ S hoặc M (cỡ L phải tách)');
    await user.keyboard('{Escape}');
    drag('WS-14', column('Sẵn sàng'));
    expect(screen.getByRole('alert').textContent).toContain('Còn thiếu: người phụ trách');
    drag('WS-15', column('Đang làm'));
    expect(screen.getByRole('alert').textContent).toBe('Không kéo được WS-15 sang "Đang làm".');
    expect(moves()).toEqual([]);
  });

  it('kéo thả gọi cùng lệnh với menu: sang cột khác, và đổi chỗ trong cột', async () => {
    const { column, codes, moves } = await open();
    drag('WS-15', menuButton('WS-14').closest('li') as HTMLElement);
    await waitFor(() => expect(codes('Backlog')).toEqual(['WS-15', 'WS-14']));
    drag('WS-15', column('Sẵn sàng'));
    await waitFor(() => expect(codes('Sẵn sàng')).toContain('WS-15'));
    const card = { projectId: FAKE_PROJECT_IDS.webShop, cardId: fakeId('C', 15) };
    expect(moves()).toEqual([{ ...card, afterId: null }, { ...card, expectedRev: 1, to: 'ready' }]);
  });

  describe('chuyển thêm lúc lệnh trước chưa xong (T-17-97)', () => {
    const goTo = (user: Env['user'], id: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Project của màn này' }), id);
    async function leave(user: Env['user']) {
      await goTo(user, FAKE_PROJECT_IDS.api);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Chuyển WS-15' })).toBeNull());
    }
    async function back(user: Env['user']) {
      await goTo(user, WEB);
      await screen.findByRole('button', { name: 'Chuyển WS-15' });
    }

    /** Mỗi lệnh chuyển chỉ chạy khi test cho phép. */
    async function held() {
      const env = await open([16, 17].map((n) => fakeCard(n, { title: `Thẻ bên cạnh ${n}`, assigneeId: FAKE_MEMBERS.an, position: n })));
      const waits: ((failed?: boolean) => void)[] = [];
      const move = env.fake.handlers['board.card.move'];
      env.engine.handle('board.card.move', async (input) => {
        if (await new Promise<boolean>((go) => waits.push((failed = false) => go(failed)))) throw new Error('trạm từ chối');
        return move(input) as never;
      });
      const next = async (n: number, failed?: boolean) => {
        await waitFor(() => expect(waits).toHaveLength(n));
        await act(async () => waits[n - 1]?.(failed));
      };
      const tile = (code: string) => menuButton(code).closest('li') as HTMLElement;
      return { ...env, waits, next, tile };
    }

    it('kéo thẻ khác → xếp hàng, cả hai đều sang cột mới; mỗi thẻ ghi "Đang lưu…" tới khi xong', async () => {
      const { column, codes, moves, waits, next, tile } = await held();
      drag('WS-15', column('Sẵn sàng'));
      drag('WS-16', column('Sẵn sàng'));
      await waitFor(() => expect(tile('WS-16').textContent).toContain('WS-16 · Đang lưu…'));
      expect(tile('WS-15').textContent).toContain('WS-15 · Đang lưu…');
      // Lệnh sau chờ lệnh trước, không gửi chồng nhau.
      await waitFor(() => expect(waits).toHaveLength(1));
      await next(1);
      await next(2);
      await waitFor(() => expect(codes('Sẵn sàng')).toEqual(expect.arrayContaining(['WS-15', 'WS-16'])));
      await waitFor(() => expect(column('Sẵn sàng').textContent).not.toContain('Đang lưu…'));
      expect(moves()).toMatchObject([{ cardId: fakeId('C', 15), to: 'ready' }, { cardId: fakeId('C', 16), to: 'ready' }]);
    });

    it('chính thẻ đang lưu thì chưa kéo được nữa, và không gửi thêm lệnh', async () => {
      const { column, moves, next, tile } = await held();
      drag('WS-15', column('Sẵn sàng'));
      await waitFor(() => expect(tile('WS-15').getAttribute('draggable')).toBe('false'));
      expect(tile('WS-16').getAttribute('draggable')).toBe('true');
      drag('WS-15', tile('WS-14'));
      await next(1);
      await waitFor(() => expect(tile('WS-15').getAttribute('draggable')).toBe('true'));
      expect(moves()).toHaveLength(1);
    });

    it('thẻ trước bị từ chối, thẻ sau xong → câu báo lỗi vẫn còn', async () => {
      const { column, codes, next } = await held();
      drag('WS-15', column('Sẵn sàng'));
      drag('WS-16', column('Sẵn sàng'));
      await next(1, true);
      await next(2);
      await waitFor(() => expect(codes('Sẵn sàng')).toContain('WS-16'));
      expect(codes('Backlog')).toContain('WS-15');
      expect(screen.getByRole('alert').textContent).toContain('Không chuyển được WS-15 (');
    });

    it('thẻ đang lưu: menu nói "Đang lưu…" và khoá mọi mục, cả khi bấm phím; thẻ khác vẫn chọn được', async () => {
      const { user, column, moves, next, waits } = await held();
      drag('WS-15', column('Sẵn sàng'));
      await waitFor(() => expect(waits).toHaveLength(1));
      act(() => menuButton('WS-15').focus());
      await user.keyboard('{Enter}');
      const menu = await screen.findByRole('menu');
      expect(menu.textContent).toContain('Đang lưu…');
      const items = within(menu).getAllByRole('menuitem');
      expect(items.length).toBeGreaterThan(2);
      expect(items.filter((i) => i.getAttribute('aria-disabled') !== 'true')).toEqual([]);
      await user.keyboard('{ArrowDown}{Enter}');
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      await user.click(menuButton('WS-16'));
      expect((await screen.findByRole('menuitem', { name: 'Huỷ việc…' })).getAttribute('aria-disabled')).toBeNull();
      await user.keyboard('{Escape}');
      await next(1);
      await status('WS-15 đã sang Sẵn sàng.');
      expect(moves()).toHaveLength(1);
    });

    it('đổi thứ tự cạnh thẻ đang chuyển đi → tới lượt mới tính chỗ, theo thẻ còn ở cột', async () => {
      const { user, column, codes, moves, next } = await held();
      expect(codes('Backlog')).toEqual(['WS-14', 'WS-15', 'WS-16', 'WS-17']);
      drag('WS-16', column('Sẵn sàng'));
      drag('WS-14', menuButton('WS-17').closest('li') as HTMLElement);
      await next(1);
      await next(2);
      await status('Đã đổi thứ tự WS-14.');
      expect(moves()[1]).toEqual({ projectId: WEB, cardId: fakeId('C', 14), afterId: fakeId('C', 15) });
      expect(codes('Backlog')).toEqual(['WS-15', 'WS-14', 'WS-17']);
      await user.click(menuButton('WS-17'));
      await user.click(await screen.findByRole('menuitem', { name: 'Lên một chỗ' }));
      await next(3);
      await waitFor(() => expect(codes('Backlog')).toEqual(['WS-15', 'WS-17', 'WS-14']));
    });

    it('rời bảng rồi quay lại → vẫn thấy thẻ nào đang lưu; trình đọc màn hình đọc được', async () => {
      const { user, column, next, tile } = await held();
      drag('WS-15', column('Sẵn sàng'));
      drag('WS-16', column('Sẵn sàng'));
      await status('WS-15, WS-16 · Đang lưu…');
      await leave(user);
      await back(user);
      await waitFor(() => expect(tile('WS-15').textContent).toContain('WS-15 · Đang lưu…'));
      expect(tile('WS-16').getAttribute('draggable')).toBe('false');
      await next(1);
      await next(2);
      await waitFor(() => expect(tile('WS-16').textContent).not.toContain('Đang lưu…'));
    });

    it('đổi thứ tự hai lần liền cùng một thẻ → chỉ gửi lần đầu', async () => {
      const { codes, moves, next, tile } = await held();
      drag('WS-16', tile('WS-14'));
      drag('WS-16', tile('WS-15'));
      await next(1);
      await status('Đã đổi thứ tự WS-16.');
      await waitFor(() => expect(tile('WS-16').getAttribute('draggable')).toBe('true'));
      expect(moves()).toHaveLength(1);
      expect(codes('Backlog')).toEqual(['WS-16', 'WS-14', 'WS-15', 'WS-17']);
    });

    it('lệnh hỏng lúc đang ở project khác → quay lại thì thấy câu lỗi có tên thẻ', async () => {
      const { user, column, next, tile } = await held();
      drag('WS-15', column('Sẵn sàng'));
      await leave(user);
      await next(1, true);
      expect(screen.queryByRole('alert')).toBeNull();
      await back(user);
      expect((await screen.findByRole('alert')).textContent).toContain('Không chuyển được WS-15 (');
      expect(tile('WS-15').textContent).not.toContain('Đang lưu…');
      // Đã thấy rồi thì rời đi lần nữa là hết.
      await leave(user);
      await back(user);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('quay lại lúc thẻ còn đang lưu rồi lệnh mới hỏng → câu lỗi hiện ngay ở bảng đang mở', async () => {
      const { user, column, next, tile } = await held();
      drag('WS-15', column('Sẵn sàng'));
      await leave(user);
      await back(user);
      await waitFor(() => expect(tile('WS-15').textContent).toContain('WS-15 · Đang lưu…'));
      await next(1, true);
      expect((await screen.findByRole('alert')).textContent).toContain('Không chuyển được WS-15 (');
      await leave(user);
      await back(user);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('rời bảng lúc còn chờ đổi thứ tự → chỗ đứng vẫn tính theo thẻ còn ở cột', async () => {
      const { user, column, moves, next, waits } = await held();
      drag('WS-16', column('Sẵn sàng'));
      drag('WS-14', menuButton('WS-17').closest('li') as HTMLElement);
      await waitFor(() => expect(waits).toHaveLength(1));
      await leave(user);
      await next(1);
      await next(2);
      expect(moves()[1]).toEqual({ projectId: WEB, cardId: fakeId('C', 14), afterId: fakeId('C', 15) });
    });

    it('thẻ chờ đổi thứ tự mà đã rời cột → không gửi, câu báo có tên thẻ', async () => {
      const { fake, column, moves, next } = await held();
      drag('WS-15', column('Sẵn sàng'));
      drag('WS-16', menuButton('WS-14').closest('li') as HTMLElement);
      // Máy khác vừa đưa WS-16 đi.
      await fake.handlers['board.card.move']({ projectId: WEB, cardId: fakeId('C', 16), expectedRev: 1, to: 'ready' });
      await next(1);
      expect((await screen.findByRole('alert')).textContent).toBe('WS-16 vừa được sửa ở nơi khác. Xem lại bản mới rồi chuyển.');
      expect(moves()).toHaveLength(1);
    });
  });

  it('"Lên một chỗ" đổi thứ tự trong cột; thẻ ở đầu cột không có mục đó', async () => {
    const { user, codes, moves } = await open();
    await user.click(menuButton('WS-15'));
    await user.click(await screen.findByRole('menuitem', { name: 'Lên một chỗ' }));
    await waitFor(() => expect(codes('Backlog')).toEqual(['WS-15', 'WS-14']));
    expect(moves()).toEqual([{ projectId: FAKE_PROJECT_IDS.webShop, cardId: fakeId('C', 15), afterId: null }]);
    await user.click(menuButton('WS-15'));
    await screen.findByRole('menuitem', { name: 'Xuống một chỗ' });
    expect(screen.queryByRole('menuitem', { name: 'Lên một chỗ' })).toBeNull();
  });

  describe('câu báo kết quả', () => {
    const notice = () => document.querySelector('.bd-notice[role="status"]')?.textContent;
    async function moveUp() {
      const env = await open();
      await env.user.click(menuButton('WS-15'));
      await env.user.click(await screen.findByRole('menuitem', { name: 'Lên một chỗ' }));
      await status('Đã đổi thứ tự WS-15.');
      return env;
    }

    it('đổi tiếng → câu báo đổi theo', async () => {
      const { i18n } = await moveUp();
      await act(() => i18n.changeLanguage('ja'));
      expect(notice()).toBe('WS-15 の順序を変更しました。');
    });

    it('chọn sprint khác → câu báo mất', async () => {
      const { user } = await moveUp();
      await user.click(screen.getByRole('button', { name: 'Sprint 2' }));
      expect(notice()).toBe('');
    });

    it('sau 10 giây → câu báo tự mất; câu báo lỗi thì còn', async () => {
      const { column } = await open();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      drag('WS-15', menuButton('WS-14').closest('li') as HTMLElement);
      await later(100);
      expect(notice()).toBe('Đã đổi thứ tự WS-15.');
      await later(9000);
      expect(notice()).toBe('Đã đổi thứ tự WS-15.');
      await later(1500);
      expect(notice()).toBe('');
      drag('WS-14', column('Đang làm'));
      const error = screen.getByRole('alert').textContent;
      await later(20_000);
      expect(screen.getByRole('alert').textContent).toBe(error);
    });
  });

  it('huỷ thẻ phải hỏi trước: "Giữ lại" không làm gì, "Huỷ việc" bỏ thẻ khỏi bảng', async () => {
    const { user, codes, moves } = await open();
    const ask = async () => {
      await user.click(menuButton('WS-12'));
      await user.click(await screen.findByRole('menuitem', { name: 'Huỷ việc…' }));
      return within(await screen.findByRole('dialog', { name: 'Huỷ WS-12?' }));
    };
    await user.click((await ask()).getByRole('button', { name: 'Giữ lại' }));
    expect(moves()).toEqual([]);
    await user.click((await ask()).getByRole('button', { name: 'Huỷ việc' }));
    await status('Đã huỷ WS-12.');
    expect(codes('Sẵn sàng')).toEqual([]);
  });

  it('thẻ vừa bị sửa ở máy khác → báo và hiện bản mới; mất kết nối → chỉ xem', async () => {
    const { engine, fake, user, column }: Env = await open();
    engine.handle('board.card.move', ((i: never) => {
      fake.editElsewhere(FAKE_PROJECT_IDS.webShop, fakeId('C', 15), { title: 'Tên mới' });
      return fake.handlers['board.card.move'](i);
    }) as never);
    drag('WS-15', column('Sẵn sàng'));
    expect((await screen.findByRole('alert')).textContent).toContain('vừa được sửa ở nơi khác');
    expect(await screen.findByText('Tên mới')).toBeTruthy();
    act(() => engine.emit('board', [{ type: 'status', status: fakeBoardStatus({ connection: 'offline' }) }]));
    await waitFor(() => expect((menuButton('WS-15') as HTMLButtonElement).disabled).toBe(true));
    expect(menuButton('WS-15').closest('li')?.getAttribute('draggable')).toBe('false');
    await user.keyboard('{Escape}');
  });
});
