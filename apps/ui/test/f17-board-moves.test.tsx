// @vitest-environment jsdom
// Chuyển thẻ trên bảng (F17 §5, R9, R24, NFR-09; T-17-19) bằng menu và kéo thả, trong app thật với engine giả.
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard, FAKE_MEMBERS, fakeBoardStatus, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

async function open() {
  const engine = createDevEngine();
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(15, { title: 'Sửa\u202Echân trang', assigneeId: FAKE_MEMBERS.an, position: 15 }));
  const fake = createFakeBoard({ boards: { [FAKE_PROJECT_IDS.webShop]: board }, emit: (e) => engine.emit('board', e) });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  await engine.call('settings.update', { ui: { selectedProjectId: FAKE_PROJECT_IDS.webShop } });
  await renderShellApp('vi', { engine });
  const user = userEvent.setup();
  await user.keyboard('{Control>}6{/Control}');
  await screen.findByText('Xuất CSV', undefined, { timeout: 5000 });
  const column = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
  const codes = (name: string) => within(column(name)).queryAllByRole('listitem').map((li) => /WS-\d+/.exec(li.textContent)?.[0]);
  const moves = () => engine.calls.filter((c) => c.name === 'board.card.move').map((c) => c.input);
  return { engine, fake, user, column, codes, moves };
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
    const { column } = await open();
    expect(column('Backlog').textContent).toContain('L · cần tách · Chưa có người phụ trách');
    expect(column('Backlog').textContent).toContain('Sửa⟨U+202E⟩chân trang');
    expect(column('Chờ review').textContent).toContain('S · Bình · PR');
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
    expect(screen.getByRole('alert').textContent).toBe('Không chuyển WS-15 sang "Đang làm" bằng cách kéo được.');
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
