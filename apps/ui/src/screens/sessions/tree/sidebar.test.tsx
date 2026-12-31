// @vitest-environment jsdom
import { TREE_PAGE_ROOTS } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSettings, registerFakeSessions, type FakeTreeStore } from '../fake/engine.ts';
import { fakeNode, fakeProject } from '../fake/tree.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionSidebar } from './SessionSidebar.tsx';

beforeAll(() => installFakeLayout(8000));
afterEach(cleanup);

const P = fakeProject(1, 'web-shop');

function setup(store: FakeTreeStore, settings = fakeSettings()) {
  const engine = createFakeEngine();
  registerFakeSessions(engine, store, settings);
  const noop = vi.fn();
  const onNewSession = vi.fn();
  renderWithEngine(
    <SessionSidebar
      selectedSessionId={null}
      onOpenSession={noop}
      onOpenChats={noop}
      onSelectProject={noop}
      onNewSession={onNewSession}
      onAddProject={noop}
      onOpenProjectSettings={noop}
      onOpenProjectHealth={noop}
    />,
    { engine },
  );
  const treeCalls = () => engine.calls.filter((c) => c.name === 'session.tree');
  return { engine, treeCalls, onNewSession, user: userEvent.setup() };
}

describe('sidebar: lọc, tìm, Xem thêm (T-01-04)', () => {
  it('T-03-36: nút "Session mới" có chữ; nút của project luôn có sẵn, bấm không bung / thu thư mục, và không thêm điểm dừng Tab', async () => {
    const { onNewSession, user } = setup({ chats: 0, loose: [], projects: [{ project: P, roots: [] }] });
    const row = await screen.findByRole('treeitem', { name: /web-shop/ });
    const main = screen.getByRole('button', { name: 'Session mới' });
    expect(main.textContent).toBe('Session mới');
    await user.click(main);
    const inProject = screen.getByRole('button', { name: 'Session mới trong web-shop' });
    await user.click(inProject);
    expect(onNewSession.mock.calls).toEqual([[null], [P.id]]);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect([inProject, screen.getByRole('button', { name: 'Cài đặt project web-shop' })].map((b) => b.tabIndex)).toEqual([-1, -1]);
    expect(row.querySelector('.st-label')?.getAttribute('title')).toBe(`web-shop\n${P.path}`);
  });

  it('AC-01-05: thư mục 120 session gốc → tải 50, "Xem thêm" tải 50 tiếp; không request nào quá 50 gốc', async () => {
    const roots = Array.from({ length: 120 }, (_, i) => fakeNode(i + 1, { title: `S${i + 1}` }));
    const { engine, user } = setup({ chats: 0, loose: [], projects: [{ project: P, roots }] });
    await screen.findByRole('treeitem', { name: /web-shop/ });
    const count = () => screen.getAllByRole('treeitem').filter((e) => e.getAttribute('aria-level') === '2' && /S\d+/.test(e.textContent ?? '')).length;
    expect(count()).toBe(50);
    await user.click(screen.getByRole('treeitem', { name: 'Xem thêm' }));
    await waitFor(() => expect(count()).toBe(100));
    await user.click(screen.getByRole('treeitem', { name: 'Xem thêm' }));
    await waitFor(() => expect(count()).toBe(120));
    expect(screen.queryByRole('treeitem', { name: 'Xem thêm' })).toBeNull();
    const outputs = engine.calls.filter((c) => c.name === 'session.tree');
    expect(outputs).toHaveLength(3);
    expect(outputs[1]?.input).toMatchObject({ projectId: P.id, cursor: expect.any(String) });
    expect(TREE_PAGE_ROOTS).toBe(50);
  });

  it('F01 R7: nút lọc + ô tìm gửi `filter` / `query` cho engine (engine lọc), kết quả thay cây', async () => {
    const { treeCalls, user } = setup({
      chats: 1,
      loose: [fakeNode(1, { title: 'Sửa lỗi đăng nhập', state: 'failed' }), fakeNode(2, { title: 'Thêm validate email', state: 'running' })],
      projects: [],
    });
    await screen.findByRole('treeitem', { name: /Sửa lỗi đăng nhập/ });
    await user.click(screen.getByRole('button', { name: 'Bộ lọc khác' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Lỗi' }));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /Thêm validate email/ })).toBeNull());
    expect(treeCalls().at(-1)?.input).toMatchObject({ filter: 'failed' });
    await user.click(screen.getByRole('radio', { name: 'Tất cả' }));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm session' }), 'validate');
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /Sửa lỗi đăng nhập/ })).toBeNull());
    expect(screen.getByRole('treeitem', { name: /Thêm validate email/ })).toBeTruthy();
    expect(treeCalls().at(-1)?.input).toMatchObject({ filter: 'all', query: 'validate' });
    // Gõ liên tục chỉ hỏi engine sau khi ngừng gõ (không mỗi phím một request).
    expect(treeCalls().filter((c) => (c.input as { query?: string }).query !== undefined).length).toBeLessThanOrEqual(2);
  });

  it('F01 R1, R7: ba mục trên một dòng, "Lỗi" và "Đã lưu trữ" ở nút "⋯"; đang lọc theo mục trong menu thì nút hiện tên mục', async () => {
    const { treeCalls, user } = setup({ chats: 0, loose: [fakeNode(1, { title: 'Một' })], projects: [] });
    await screen.findByRole('treeitem', { name: /Một/ });
    const radios = () => screen.getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')]);
    expect(radios()).toEqual([['Tất cả', 'true'], ['Cần tôi', 'false'], ['Đang chạy', 'false']]);
    const more = screen.getByRole('button', { name: 'Bộ lọc khác' });
    expect(more.textContent).toBe('⋯');
    await user.click(more);
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((i) => [i.textContent, i.getAttribute('aria-checked')])).toEqual([['Lỗi', 'false'], ['Đã lưu trữ', 'false']]);
    await user.click(items[1] as HTMLElement);
    expect(await screen.findByRole('button', { name: 'Bộ lọc khác, đang lọc: Đã lưu trữ' })).toBe(more);
    expect(more.textContent).toBe('Đã lưu trữ');
    expect(more.hasAttribute('data-active')).toBe(true);
    expect(radios().map((r) => r[1])).toEqual(['false', 'false', 'false']);
    await waitFor(() => expect(treeCalls().at(-1)?.input).toMatchObject({ filter: 'archived' }));
    await user.click(screen.getByRole('radio', { name: 'Cần tôi' }));
    expect(more.textContent).toBe('⋯');
    expect(more.hasAttribute('data-active')).toBe(false);
    await waitFor(() => expect(treeCalls().at(-1)?.input).toMatchObject({ filter: 'needs_me' }));
  });

  it('AC-01-08: thu gọn thư mục ghi `ui.collapsedProjects`; dựng lại sidebar (khởi động lại) vẫn thu gọn', async () => {
    const store = { chats: 0, loose: [], projects: [{ project: P, roots: [fakeNode(1, { title: 'Bên trong' })] }] };
    const { engine, user } = setup(store);
    await user.click(await screen.findByRole('treeitem', { name: /web-shop/ }));
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'settings.update')).toBe(true));
    expect(engine.calls.find((c) => c.name === 'settings.update')?.input).toEqual({ ui: { collapsedProjects: [P.id] } });
    expect(screen.queryByText('Bên trong')).toBeNull();
    cleanup();
    const saved = { ...fakeSettings(), ui: { ...fakeSettings().ui, collapsedProjects: [P.id] } };
    setup(store, saved);
    const folder = await screen.findByRole('treeitem', { name: /web-shop/ });
    await waitFor(() => expect(folder.getAttribute('aria-expanded')).toBe('false'));
    expect(screen.queryByText('Bên trong')).toBeNull();
  });
});
