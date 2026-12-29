// @vitest-environment jsdom
import type { SessionNode } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { registerFakeSessions, type FakeTreeStore } from '../fake/engine.ts';
import { fakeNode, fakeProject, fakeTree } from '../fake/tree.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionSidebar } from './SessionSidebar.tsx';
import { applyUpsert } from './upsert.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const P = fakeProject(1, 'web-shop');

function setup(store: FakeTreeStore) {
  const engine = createFakeEngine();
  registerFakeSessions(engine, store);
  const noop = vi.fn();
  renderWithEngine(
    <SessionSidebar
      selectedSessionId={null}
      onOpenSession={noop}
      onOpenChats={noop}
      onSelectProject={noop}
      onNewSession={noop}
      onAddProject={noop}
      onOpenProjectSettings={noop}
      onOpenProjectHealth={noop}
    />,
    { engine },
  );
  const upsert = (node: SessionNode, projectId = P.id as string | null, parentId: string | null = null) =>
    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId, parentId, node }]));
  const treeCalls = () => engine.calls.filter((c) => c.name === 'session.tree').length;
  return { engine, upsert, treeCalls };
}

describe('cây realtime qua topic sessions (T-01-05)', () => {
  it('AC-01-11: session queued (tooltip "Chờ slot (2/2 đang chạy)") → được chạy thì ▶ ngay, không gọi lại session.tree', async () => {
    const queued = fakeNode(3, { title: 'Thứ ba', state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } });
    const { upsert, treeCalls } = setup({ chats: 0, loose: [], projects: [{ project: P, roots: [queued] }] });
    const row = await screen.findByRole('treeitem', { name: /Thứ ba/ });
    expect(row.querySelector('[title]')?.getAttribute('title')).toContain('Chờ slot (2/2 đang chạy)');
    const calls = treeCalls();
    const t0 = performance.now();
    upsert({ ...queued, state: 'running', queueReason: null });
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /Đang chạy: Thứ ba/ })).toBeTruthy());
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(treeCalls()).toBe(calls);
  });

  it('F01 R12: session mới vào đúng thư mục; con vào dưới cha; cha có con cần bạn có chấm phụ; lưu trữ thì biến mất', async () => {
    const parent = fakeNode(1, { title: 'Gốc cha', state: 'running' });
    const { upsert } = setup({ chats: 0, loose: [], projects: [{ project: P, roots: [parent] }] });
    await screen.findByRole('treeitem', { name: /Gốc cha/ });
    upsert(fakeNode(2, { title: 'Mới tạo', state: 'queued' }));
    expect(await screen.findByRole('treeitem', { name: /Mới tạo/ })).toBeTruthy();
    upsert(fakeNode(5, { title: 'billing', state: 'waiting', waitingFor: 'approval' }), P.id, parent.id);
    upsert({ ...parent, needsYouDescendant: true });
    const child = await screen.findByRole('treeitem', { name: /billing/ });
    expect(child.getAttribute('aria-level')).toBe('3');
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /Gốc cha/ }).textContent).toContain('Có session con đang cần bạn'));
    upsert({ ...fakeNode(2, { title: 'Mới tạo' }), archived: true });
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /Mới tạo/ })).toBeNull());
  });

  it('F01 R12: đang lọc / tìm → event làm gọi lại session.tree (engine quyết còn khớp), gộp nhiều event', async () => {
    const { upsert, treeCalls } = setup({ chats: 0, loose: [fakeNode(1, { title: 'Lỗi A', state: 'failed' })], projects: [] });
    await screen.findByRole('treeitem', { name: /Lỗi A/ });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bộ lọc khác' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Lỗi' }));
    await waitFor(() => expect(treeCalls()).toBe(2));
    upsert(fakeNode(1, { title: 'Lỗi A', state: 'failed' }), null);
    upsert(fakeNode(2, { title: 'Khác', state: 'running' }), null);
    await waitFor(() => expect(treeCalls()).toBe(3));
  });

  it('applyUpsert: thư mục chưa có trong cây → null (gọi lại)', () => {
    const tree = fakeTree({ chats: 1 });
    expect(applyUpsert(tree, { type: 'session_upsert', projectId: P.id, parentId: null, node: fakeNode(1) })).toBeNull();
  });

  it('F01 §6, F04 R8: chat không vào thư mục của cây — mọi event chat → null, số Chats lấy lại từ session.tree', () => {
    const tree = fakeTree({ chats: 1, projects: [{ project: P, roots: [] }] });
    for (const archived of [false, true]) {
      const node = fakeNode(2, { workflowId: 'chat', archived });
      expect(applyUpsert(tree, { type: 'session_upsert', projectId: P.id, parentId: null, node })).toBeNull();
      expect(applyUpsert(tree, { type: 'session_upsert', projectId: null, parentId: null, node })).toBeNull();
    }
  });
});
