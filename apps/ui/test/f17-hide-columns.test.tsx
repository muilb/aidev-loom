// @vitest-environment jsdom
// Ẩn và hiện cột của Bảng việc (F17 §5, R9, R21, AC-17-41, NFR-09; T-17-64), trong app thật với engine giả.
import type { AppSettings, UiSettingsPatch } from '@aidev/contracts';
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { SAVE_DEBOUNCE_MS } from '../src/shell/PersistedShell.tsx';
import { projectWindowPatchFromState, stateFromProjectWindow, stateFromSettings, uiPatchFromState } from '../src/shell/persist.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const API = FAKE_PROJECT_IDS.api;
const column = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
const fold = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const folds = () => screen.getAllByRole('button', { name: /^(Ẩn|Hiện) cột / }).map((b) => b.getAttribute('aria-label'));
const count = (name: string) => within(column(name)).getByRole('heading').textContent;
const status = (text: string) => waitFor(() => expect(screen.getAllByRole('status').some((s) => s.textContent === text)).toBe(true));
const saved = async (e: Awaited<ReturnType<typeof openBoard>>) => {
  await act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));
  const last = e.sent('settings.update').map((i) => (i as { ui?: AppSettings['ui'] }).ui?.board).filter(Boolean).at(-1);
  return last;
};

/** Kéo thẻ `code` tới trên `target`, chưa thả. */
function dragOver(code: string, target: Element) {
  const li = screen.getByRole('button', { name: `Chuyển ${code}` }).closest('li') as HTMLElement;
  const start = createEvent.dragStart(li);
  Object.defineProperty(start, 'dataTransfer', { value: {} });
  fireEvent(li, start);
  fireEvent.dragOver(target);
  return li;
}

/** Thêm WS-15 đủ mục ở Backlog; WS-9 của Bình có sẵn, đang chờ mình review. */
function open(ui: UiSettingsPatch = {}, shown?: string) {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(15, { title: 'Đủ mục', assigneeId: FAKE_MEMBERS.an, position: 15 }));
  return openBoard({ board, ui, ...(shown && { shown }) });
}

describe('AC-17-41: ẩn và hiện cột', () => {
  it('chỉ dùng bàn phím: cột thu thành dải có tên và số thẻ, nút đọc rõ cột và số thẻ, tiêu điểm ở lại nút', async () => {
    const { user } = await open();
    act(() => fold(/^Ẩn cột Backlog, 2 thẻ$/).focus());
    await user.keyboard('{Enter}');
    const strip = fold(/^Hiện cột Backlog, 2 thẻ$/);
    expect(document.activeElement).toBe(strip);
    expect(strip.getAttribute('aria-expanded')).toBe('false');
    expect(count('Backlog')).toBe('Backlog 2');
    expect(within(column('Backlog')).queryAllByRole('listitem')).toEqual([]);
    const grid = column('Backlog').parentElement as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe(`var(--bd-strip)${' minmax(var(--bd-col-min), 1fr)'.repeat(4)}`);
    await user.keyboard(' ');
    expect(document.activeElement).toBe(fold(/^Ẩn cột Backlog/));
    expect(within(column('Backlog')).getAllByRole('listitem')).toHaveLength(2);
  });

  it('còn một cột mở thì cột đó không có nút ẩn; hiện thêm một cột thì nút trở lại', async () => {
    const { user } = await open();
    for (const name of ['Backlog', 'Sẵn sàng', 'Đang làm', 'Xong']) await user.click(fold(new RegExp(`^Ẩn cột ${name}`)));
    expect(folds().filter((l) => l?.startsWith('Ẩn'))).toEqual([]);
    expect(folds()).toHaveLength(4);
    expect(within(column('Chờ review')).getAllByRole('listitem').length).toBeGreaterThan(0);
    await user.click(fold(/^Hiện cột Xong/));
    expect(folds().filter((l) => l?.startsWith('Ẩn'))).toHaveLength(2);
  });

  it('thả thẻ lên dải: đổi màu lúc thẻ ở trên, thẻ vào cuối cột, cột vẫn ẩn, số thẻ tăng, có dòng báo', async () => {
    const { user, sent } = await open();
    await user.click(fold(/^Ẩn cột Sẵn sàng, 1 thẻ$/));
    const li = dragOver('WS-15', column('Sẵn sàng'));
    expect(column('Sẵn sàng').hasAttribute('data-over')).toBe(true);
    fireEvent.dragLeave(column('Sẵn sàng'), { relatedTarget: column('Backlog') });
    expect(column('Sẵn sàng').hasAttribute('data-over')).toBe(false);
    fireEvent.dragOver(column('Sẵn sàng'));
    fireEvent.drop(column('Sẵn sàng'));
    fireEvent.dragEnd(li);
    await status('WS-15 đã sang Sẵn sàng.');
    await waitFor(() => expect(fold(/^Hiện cột Sẵn sàng, 2 thẻ$/)).toBeTruthy());
    expect(column('Sẵn sàng').hasAttribute('data-over')).toBe(false);
    expect(sent('board.card.move')).toEqual([{ projectId: WEB, cardId: fakeId('C', 15), expectedRev: 1, to: 'ready' }]);
    await user.click(fold(/^Hiện cột Sẵn sàng/));
    expect(within(column('Sẵn sàng')).getAllByRole('listitem').at(-1)?.textContent).toContain('WS-15');
  });

  it('cột đang mở cũng đổi màu lúc thẻ ở trên; thả lên một thẻ rồi kéo lần nữa thì không còn sáng sẵn', async () => {
    await open();
    const li = dragOver('WS-15', column('Backlog'));
    expect(column('Backlog').hasAttribute('data-over')).toBe(true);
    expect(column('Sẵn sàng').hasAttribute('data-over')).toBe(false);
    fireEvent.drop(screen.getByRole('button', { name: 'Chuyển WS-14' }).closest('li') as HTMLElement);
    fireEvent.dragEnd(li);
    expect(column('Backlog').hasAttribute('data-over')).toBe(false);
    dragOver('WS-15', column('Sẵn sàng'));
    expect(column('Backlog').hasAttribute('data-over')).toBe(false);
    expect(column('Sẵn sàng').hasAttribute('data-over')).toBe(true);
  });

  it('không được chuyển → thẻ ở chỗ cũ và có lý do, không gọi lệnh', async () => {
    const { user, sent } = await open();
    await user.click(fold(/^Ẩn cột Sẵn sàng/));
    dragOver('WS-14', column('Sẵn sàng'));
    fireEvent.drop(column('Sẵn sàng'));
    expect(screen.getByRole('alert').textContent).toContain('Còn thiếu: người phụ trách');
    expect(within(column('Backlog')).getByText('WS-14')).toBeTruthy();
    expect(sent('board.card.move')).toEqual([]);
  });

  it.each([['mở', false], ['đang ẩn', true]])('R21: thả thẻ "Chờ review" lên cột "Xong" %s → hỏi xác nhận rồi mới chuyển', async (_, hide) => {
    const { user, sent } = await open();
    if (hide) await user.click(fold(/^Ẩn cột Xong/));
    const before = Number(/\d+$/.exec(count('Xong') ?? '')?.[0]);
    dragOver('WS-9', column('Xong'));
    fireEvent.drop(column('Xong'));
    const dialog = within(await screen.findByRole('dialog', { name: /WS-9/ }));
    expect(sent('board.card.review')).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Xác nhận xong' }));
    await status('WS-9 đã sang Xong.');
    await waitFor(() => expect(count('Xong')).toBe(`Xong ${before + 1}`));
    expect(sent('board.card.review')).toEqual([{ projectId: WEB, cardId: fakeId('C', 9), expectedRev: 1, verdict: 'done', confirmed: true }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('R21: thẻ mình phụ trách thì không tự xác nhận được, câu báo nói rõ vì sao', async () => {
    const board = defaultFakeBoard();
    for (const { card } of board.cards) if (card.number === 9) card.assigneeId = FAKE_MEMBERS.an;
    const { sent } = await openBoard({ board });
    dragOver('WS-9', column('Xong'));
    fireEvent.drop(column('Xong'));
    expect(screen.getByRole('alert').textContent).toMatch(/^Không kéo được WS-9 sang "Xong"\. .*thành viên khác xác nhận xong\.$/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('board.card.review')).toEqual([]);
  });

  it('NFR-09: "Chuyển sang" cũng có "Xác nhận xong"; đóng hộp thoại thì không chuyển', async () => {
    const { user, sent } = await open();
    await user.click(screen.getByRole('button', { name: 'Chuyển WS-9' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Xác nhận xong…' }));
    await screen.findByRole('dialog', { name: /WS-9/ });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('board.card.review')).toEqual([]);
  });

  it('ẩn cột của thẻ đang mở rồi đóng khung thẻ → tiêu điểm không rơi ra ngoài', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Đủ mục' }));
    await user.click(fold(/^Ẩn cột Backlog/));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: /^WS-15/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Thêm việc' }));
  });
});

describe('AC-17-41: nhớ cột ẩn', () => {
  it('lưu theo project, bỏ project đã gỡ, giữ project riêng của màn; hiện lại hết thì bỏ mục', async () => {
    const gone = '01JF0000000000000000000099';
    const env = await open({ board: { projectId: WEB, hiddenColumns: { [gone]: ['ready'], [API]: ['ready'] } } });
    const { user } = env;
    await user.click(fold(/^Ẩn cột Xong/));
    await user.click(fold(/^Ẩn cột Backlog/));
    expect(await saved(env)).toEqual({ projectId: WEB, hiddenColumns: { [API]: ['ready'], [WEB]: ['backlog', 'done'] } });
    await user.click(fold(/^Hiện cột Xong/));
    await user.click(fold(/^Hiện cột Backlog/));
    expect(await saved(env)).toEqual({ projectId: WEB, hiddenColumns: { [API]: ['ready'] } });
  });

  it('mở app với "Backlog" và "Xong" đã ẩn → hai dải hẹp có tên và số thẻ, ba cột còn lại rộng bằng nhau; thả thẻ "Chờ review" lên dải "Xong" thì cột vẫn ẩn', async () => {
    const { user } = await open({ board: { projectId: WEB, hiddenColumns: { [WEB]: ['backlog', 'done'], [API]: ['ready'] } } }, 'WS-9');
    expect(folds().map((l) => l?.replace(/, \d+ thẻ$/, ''))).toEqual(['Hiện cột Backlog', 'Ẩn cột Sẵn sàng', 'Ẩn cột Đang làm', 'Ẩn cột Chờ review', 'Hiện cột Xong']);
    expect([count('Backlog'), count('Xong')]).toEqual(['Backlog 2', 'Xong 1']);
    for (const name of ['Backlog', 'Xong']) expect(within(column(name)).queryAllByRole('listitem')).toEqual([]);
    const open3 = Array(3).fill('minmax(var(--bd-col-min), 1fr)').join(' ');
    expect(column('Backlog').parentElement?.style.gridTemplateColumns).toBe(`var(--bd-strip) ${open3} var(--bd-strip)`);

    dragOver('WS-9', column('Xong'));
    fireEvent.drop(column('Xong'));
    await user.click(within(await screen.findByRole('dialog', { name: /WS-9/ })).getByRole('button', { name: 'Xác nhận xong' }));
    await status('WS-9 đã sang Xong.');
    await waitFor(() => expect(fold(/^Hiện cột Xong, 2 thẻ$/).getAttribute('aria-expanded')).toBe('false'));
    expect(within(column('Xong')).queryAllByRole('listitem')).toEqual([]);
  });

  it('mở lại app thì cửa sổ chính và cửa sổ project mỗi bên giữ cột ẩn của mình', () => {
    const base = { hiddenColumns: { [WEB]: ['done' as const], [API]: ['ready' as const] } };
    const ui = { board: { projectId: API, ...base } } as Partial<AppSettings['ui']>;
    const main = stateFromSettings({ sessions: { view: 'empty', openSessionId: null }, projects: { projectId: null, tab: 'overview' }, settings: { category: 'general' }, lastScreen: 'board', sidebar: {}, selectedProjectId: null, ...ui } as AppSettings['ui']);
    expect(uiPatchFromState(main)).toMatchObject({ board: { projectId: API, ...base } });
    const own = stateFromProjectWindow(WEB, { board: { hiddenColumns: ['review'] } });
    expect(own.extras.board).toEqual({ hiddenColumns: { [WEB]: ['review'] } });
    expect(projectWindowPatchFromState(WEB, own).board).toEqual({ hiddenColumns: ['review'] });
    expect(projectWindowPatchFromState(WEB, stateFromProjectWindow(WEB, undefined))).not.toHaveProperty('board');
  });

  it('mỗi project một lựa chọn: project khác vẫn mở đủ năm cột, quay lại thì cột vẫn ẩn', async () => {
    const { engine, user } = await open();
    await act(() => engine.call('board.linkProject', { projectId: API, target: { newKey: 'KHAC', name: 'api' } }));
    await user.click(fold(/^Ẩn cột Xong/));
    const pick = (id: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Project của màn này' }), id);
    await pick(API);
    await waitFor(() => expect(folds()).toEqual(['Backlog', 'Sẵn sàng', 'Đang làm', 'Chờ review', 'Xong'].map((c) => `Ẩn cột ${c}, 0 thẻ`)));
    await pick(WEB);
    await waitFor(() => expect(fold(/^Hiện cột Xong, 1 thẻ$/)).toBeTruthy());
  });
});
