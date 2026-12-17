// @vitest-environment jsdom
// T-01-10: chấm cam phụ của cha tính lại từ con khi áp event `sessions` (AC-01-03 UI); bộ lọc "Cần tôi" (AC-01-04 UI).
import type { SessionNode, SessionTree } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { registerFakeSessions, type FakeTreeStore } from '../fake/engine.ts';
import { fakeNode, fakeProject, fakeTree } from '../fake/tree.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionSidebar } from './SessionSidebar.tsx';
import { applyUpsert, withDerived } from './upsert.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const P = fakeProject(1, 'web-shop');
const CHILD_DOT = 'Có session con đang cần bạn';

/** Event như lõi phát (`publishSession`): không mang chấm cam phụ, số con, branch, link PR. */
const fromKernel = (n: SessionNode): SessionNode => {
  const { children: _c, ...rest } = n;
  return { ...rest, needsYouDescendant: false, childCount: 0, branch: null, prUrl: null };
};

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
  const upsert = (node: SessionNode, parentId: string | null = null) =>
    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: P.id, parentId, node }]));
  const treeCalls = () => engine.calls.filter((c) => c.name === 'session.tree').length;
  return { upsert, treeCalls };
}

function family() {
  const a = fakeNode(2, { title: 'con billing', state: 'running' });
  const b = fakeNode(3, { title: 'con search', state: 'running' });
  const c = fakeNode(4, { title: 'con docs', state: 'succeeded' });
  const parent = fakeNode(1, {
    title: 'Gốc cha', state: 'waiting', waitingFor: 'children', childCount: 3, branch: 'aidev/mui/1-goc', prUrl: 'https://github.com/o/r/pull/7', children: [a, b, c],
  });
  return { parent, a, b, c };
}

describe('T-01-10: chấm cam phụ của cha (F01 R6, AC-01-03)', () => {
  it('AC-01-03 (UI): con chuyển waiting, không reload → ● của con và chấm phụ của cha ≤ 1 s; hết chờ → chấm tắt', async () => {
    const { parent, a } = family();
    const { upsert, treeCalls } = setup({ chats: 0, loose: [], projects: [{ project: P, roots: [parent] }] });
    const parentRow = await screen.findByRole('treeitem', { name: /Gốc cha/ });
    expect(parentRow.textContent).not.toContain(CHILD_DOT);
    const calls = treeCalls();
    const t0 = performance.now();
    upsert(fromKernel({ ...a, state: 'waiting', waitingFor: 'approval' }), parent.id);
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /Đang chờ: con billing/ })).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /Gốc cha/ }).textContent).toContain(CHILD_DOT));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(within(screen.getByRole('treeitem', { name: /Đang chờ: con billing/ })).getByText('●')).toBeTruthy();
    upsert(fromKernel({ ...a, state: 'running' }), parent.id);
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /Gốc cha/ }).textContent).not.toContain(CHILD_DOT));
    expect(treeCalls()).toBe(calls);
  });

  it('event của chính cha (lõi gửi chấm phụ false, 0 con) không làm mất chấm phụ, số con, branch, link PR', () => {
    const { parent, a } = family();
    const kids = [{ ...a, state: 'waiting' as const, waitingFor: 'approval' as const }, ...(parent.children ?? []).slice(1)];
    const tree = fakeTree({ projects: [{ project: P, roots: [{ ...parent, needsYouDescendant: true, children: kids }] }] });
    const next = applyUpsert(tree, { type: 'session_upsert', projectId: P.id, parentId: null, node: fromKernel({ ...parent, title: 'Đổi tên' }) });
    expect(next?.projects[0]?.roots[0]).toMatchObject({
      title: 'Đổi tên', needsYouDescendant: true, childCount: 3, branch: 'aidev/mui/1-goc', prUrl: 'https://github.com/o/r/pull/7',
    });
    expect(next?.projects[0]?.roots[0]?.children).toHaveLength(3);
  });

  it('withDerived: con waiting(children) và chat rảnh không tính; giá trị mới của event thắng giá trị cũ', () => {
    const { parent } = family();
    const nested = fakeNode(5, { state: 'waiting', waitingFor: 'children' });
    const idleChat = fakeNode(6, { workflowId: 'chat', state: 'waiting', waitingFor: 'input' });
    const old = { ...parent, needsYouDescendant: true };
    expect(withDerived({ ...fromKernel(parent), children: [nested, idleChat] }, old)).toMatchObject({ needsYouDescendant: false, childCount: 3 });
    expect(withDerived({ ...fromKernel(parent), branch: 'aidev/mui/1-moi' }, old)).toMatchObject({ branch: 'aidev/mui/1-moi', needsYouDescendant: true });
    expect(withDerived(fromKernel(parent), undefined)).toMatchObject({ childCount: 0, needsYouDescendant: false, branch: null, prUrl: null });
  });

  it('con lưu trữ → bỏ khỏi cha, chấm phụ tính lại', () => {
    const { parent, a } = family();
    const waiting = { ...a, state: 'waiting' as const, waitingFor: 'approval' as const };
    const tree: SessionTree = fakeTree({ projects: [{ project: P, roots: [{ ...parent, needsYouDescendant: true, children: [waiting] }] }] });
    const next = applyUpsert(tree, { type: 'session_upsert', projectId: P.id, parentId: parent.id, node: fromKernel({ ...waiting, archived: true }) });
    expect(next?.projects[0]?.roots[0]).toMatchObject({ needsYouDescendant: false, children: [] });
  });
});

describe('T-01-10: bộ lọc "Cần tôi" (F01 R7, AC-01-04)', () => {
  it('AC-01-04 (UI): chỉ session waiting cần người + cha của chúng; cha chỉ kèm con khớp', async () => {
    const { parent, a } = family();
    const kids = [{ ...a, state: 'waiting' as const, waitingFor: 'approval' as const }, ...(parent.children ?? []).slice(1)];
    const alone = fakeNode(10, { title: 'Chờ nhập', state: 'waiting', waitingFor: 'input' });
    const busy = fakeNode(11, { title: 'Đang bận', state: 'running' });
    const nested = fakeNode(12, { title: 'Chờ con khác', state: 'waiting', waitingFor: 'children' });
    setup({ chats: 0, loose: [], projects: [{ project: P, roots: [{ ...parent, children: kids }, alone, busy, nested] }] });
    await screen.findByRole('treeitem', { name: /Đang bận/ });
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Cần tôi' }));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /Đang bận/ })).toBeNull());
    const names = screen.getAllByRole('treeitem').map((r) => r.textContent ?? '');
    expect(names.some((n) => n.includes('Gốc cha') && n.includes(CHILD_DOT))).toBe(true);
    expect(names.some((n) => n.includes('con billing'))).toBe(true);
    expect(names.some((n) => n.includes('Chờ nhập'))).toBe(true);
    for (const gone of ['con search', 'con docs', 'Chờ con khác']) expect(names.some((n) => n.includes(gone))).toBe(false);
  });
});
