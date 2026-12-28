// @vitest-environment jsdom
import { ApiFailure, apiError, type Id, type SessionNode, type SessionTree } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeNode, fakeProject, fakeTree } from '../fake/tree.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { treeKey } from './keys.ts';
import { flattenTree } from './model.ts';
import { sessionMenuActions } from './SessionMenu.tsx';
import { SessionTreeView } from './SessionTreeView.tsx';
import { useTreeCommands } from './useTreeCommands.ts';
import type { OpenNewSessionOptions } from '../../../dialogs/new-session/index.ts';

beforeAll(() => installFakeLayout());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const P = fakeProject(1, 'web-shop');
const RUNNING = fakeNode(1, { title: 'Đang chạy A', state: 'running', updatedAt: 9 });
const DONE = fakeNode(2, { title: 'Xong B', state: 'succeeded', updatedAt: 1 });
const PR_URL = 'https://github.com/brycen/web-shop/pull/7';
const WITH_PR = fakeNode(3, { title: 'Có PR C', state: 'succeeded', updatedAt: 0, branch: 'aidev/mui/42-them-validate-email', prUrl: PR_URL });
const TREE = fakeTree({ projects: [{ project: P, roots: [RUNNING, DONE, WITH_PR] }] });

const key = (k: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean }> = {}) => ({ key: k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

interface HarnessProps {
  tree: SessionTree;
  onOpen(n: SessionNode): void;
  clipboard: { writeText(t: string): Promise<void> };
  onRerun?: (opts: OpenNewSessionOptions) => void;
  onOpenInNewWindow?: (node: SessionNode) => void;
}

function Harness({ tree, onOpen, clipboard, onRerun, onOpenInNewWindow }: HarnessProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<Id>>(new Set());
  const commands = useTreeCommands(clipboard);
  const toggle = (id: Id) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <SessionTreeView
      tree={tree}
      collapsed={collapsed}
      selectedSessionId={null}
      commands={commands}
      onOpenSession={onOpen}
      onOpenChats={() => {}}
      onToggleProject={toggle}
      onSelectProject={() => {}}
      onLoadMore={() => {}}
      onAddProject={() => {}}
      onNewSession={() => {}}
      onOpenProjectSettings={() => {}}
      onOpenProjectHealth={() => {}}
      {...(onRerun ? { onRerun } : {})}
      {...(onOpenInNewWindow ? { onOpenInNewWindow } : {})}
    />
  );
}

function setup(opts: Partial<Pick<HarnessProps, 'tree' | 'onRerun' | 'onOpenInNewWindow'>> = {}) {
  const engine = createFakeEngine();
  const calls: string[] = [];
  const inputs: unknown[] = [];
  for (const name of ['session.rename', 'session.pin', 'session.archive', 'session.cancel'] as const) {
    engine.handle(name, (input) => {
      calls.push(name);
      inputs.push(input);
      return { session: fakeSession() };
    });
  }
  engine.handle('session.get', () => fakeSession({ request: 'Thêm validate email cho form đăng ký' }));
  const onOpen = vi.fn();
  const clipboard = { writeText: vi.fn(async (_text: string) => {}) };
  renderWithEngine(<Harness tree={opts.tree ?? TREE} onOpen={onOpen} clipboard={clipboard} {...opts} />, { engine });
  return { engine, calls, inputs, onOpen, clipboard, user: userEvent.setup() };
}

const focused = () => document.activeElement?.textContent ?? '';

/** Mở menu của một dòng (mặc định "Có PR C") rồi chọn mục bằng ↓ + Enter, không dùng chuột. */
async function pick(user: ReturnType<typeof userEvent.setup>, label: string, row: RegExp = /Có PR C/) {
  screen.getByRole('treeitem', { name: row }).focus();
  await user.keyboard('{Shift>}{F10}{/Shift}');
  await screen.findByRole('menu');
  for (let i = 0; i < 10 && focused() !== label; i++) await user.keyboard('{ArrowDown}');
  expect(focused()).toBe(label);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

describe('phím trong cây + menu (T-01-03)', () => {
  it('F01 §5: ←/→ thu gọn / bung thư mục, ← từ session về thư mục, phím lấy từ contracts/shortcuts', () => {
    const rows = flattenTree(TREE, new Set(), 'vi');
    const folder = rows.findIndex((r) => r.kind === 'project');
    expect(treeKey(key('ArrowLeft'), rows, folder)).toEqual({ kind: 'toggle', index: folder });
    expect(treeKey(key('ArrowRight'), rows, folder)).toEqual({ kind: 'focus', index: folder + 1 });
    expect(treeKey(key('ArrowLeft'), rows, folder + 1)).toEqual({ kind: 'focus', index: folder });
    expect(treeKey(key('F10', { shiftKey: true }), rows, folder + 1)).toEqual({ kind: 'menu', index: folder + 1 });
    expect(treeKey(key('F2'), rows, folder)).toEqual({ kind: 'none' });
    expect(treeKey(key('n', { ctrlKey: true }), rows, 0)).toEqual({ kind: 'none' });
  });

  it('F01 §5: dòng gợi ý thư mục trống — → từ thư mục xuống gợi ý, ← từ gợi ý về thư mục, không mở menu / đổi tên', () => {
    const rows = flattenTree(fakeTree({ projects: [{ project: P, roots: [] }] }), new Set(), 'vi');
    const folder = rows.findIndex((r) => r.kind === 'project');
    expect(rows[folder + 1]?.kind).toBe('emptyProject');
    expect(treeKey(key('ArrowRight'), rows, folder)).toEqual({ kind: 'focus', index: folder + 1 });
    expect(treeKey(key('ArrowLeft'), rows, folder + 1)).toEqual({ kind: 'focus', index: folder });
    expect(treeKey(key('F10', { shiftKey: true }), rows, folder + 1)).toEqual({ kind: 'none' });
    expect(treeKey(key('F2'), rows, folder + 1)).toEqual({ kind: 'none' });
  });

  it('AC-01-07: ↑↓ di chuyển focus, Enter mở session, ← thu gọn thư mục — chỉ bằng bàn phím', async () => {
    const { user, onOpen } = setup();
    await user.tab();
    expect(focused()).toMatch(/^Chats/);
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(focused()).toContain('web-shop'));
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(focused()).toContain('Đang chạy A'));
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(RUNNING, P.id);
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(focused()).toContain('web-shop'));
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.queryByText('Đang chạy A')).toBeNull());
    expect(screen.getByRole('treeitem', { name: /web-shop/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('AC-01-07: F2 đổi tên; Shift+F10 mở menu → Ghim, Sao chép yêu cầu, Huỷ (xác nhận) bằng bàn phím', async () => {
    const { user, calls, clipboard } = setup();
    await user.click(screen.getByRole('treeitem', { name: /Xong B/ }));
    await user.keyboard('{F2}');
    const input = await screen.findByRole('textbox', { name: 'Tên mới' });
    await user.clear(input);
    await user.type(input, 'Tên mới B{Enter}');
    await waitFor(() => expect(calls).toContain('session.rename'));

    screen.getByRole('treeitem', { name: /Đang chạy A/ }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent)).toEqual(['Đổi tên', 'Ghim', 'Lưu trữ', 'Huỷ', 'Sao chép yêu cầu']);
    await user.click(screen.getByRole('menuitem', { name: 'Ghim' }));
    await waitFor(() => expect(calls).toContain('session.pin'));

    screen.getByRole('treeitem', { name: /Đang chạy A/ }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Sao chép yêu cầu' }));
    await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith('Thêm validate email cho form đăng ký'));

    screen.getByRole('treeitem', { name: /Đang chạy A/ }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Huỷ' }));
    expect(calls).not.toContain('session.cancel');
    await user.click(await screen.findByRole('button', { name: 'Huỷ session' }));
    await waitFor(() => expect(calls).toContain('session.cancel'));
  });

  it('AC-01-06: Lưu trữ session đang chạy hỏi xác nhận; đồng ý → một lệnh session.archive (engine tự huỷ trước)', async () => {
    const { user, calls } = setup();
    screen.getByRole('treeitem', { name: /Đang chạy A/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(await screen.findByRole('menuitem', { name: 'Lưu trữ' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(calls).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Huỷ và lưu trữ' }));
    await waitFor(() => expect(calls).toEqual(['session.archive']));
  });

  it('AC-01-06: session đã kết thúc lưu trữ ngay, không hỏi', async () => {
    const { user, calls } = setup();
    screen.getByRole('treeitem', { name: /Xong B/ }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Lưu trữ' }));
    await waitFor(() => expect(calls).toEqual(['session.archive']));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('AC-01-13, AC-01-07: Mở PR gọi openExternal đúng URL, Sao chép tên branch chép đúng chuỗi — chỉ bằng bàn phím', async () => {
    const openExternal = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('aidev', { shell: { openExternal } });
    const { user, clipboard } = setup();
    await pick(user, 'Mở PR');
    await waitFor(() => expect(openExternal.mock.calls).toEqual([[PR_URL]]));
    await waitFor(() => expect(focused()).toContain('Có PR C'));
    await pick(user, 'Sao chép tên branch');
    await waitFor(() => expect(clipboard.writeText.mock.calls).toEqual([['aidev/mui/42-them-validate-email']]));
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('AC-01-13: Mở PR lỗi (bridge trả ok: false, hoặc không có bridge) → báo lý do ở cây; lỗi không có câu riêng → mã lỗi', async () => {
    vi.stubGlobal('aidev', { shell: { openExternal: async () => ({ ok: false, error: apiError('internal', 'x', { reason: 'open_failed' }) }) } });
    const { user } = setup();
    await pick(user, 'Mở PR');
    expect((await screen.findByRole('alert')).textContent).toBe('Hệ điều hành không mở được.');
    vi.stubGlobal('aidev', undefined);
    await pick(user, 'Mở PR');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Chỉ mở được trong ứng dụng desktop.'));
    vi.stubGlobal('aidev', { shell: { openExternal: async () => ({ ok: false, error: apiError('internal', 'x') }) } });
    await pick(user, 'Mở PR');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Không thực hiện được (internal).'));
  });

  it('F01 R8: Mở PR chỉ khi có prUrl, Sao chép tên branch chỉ khi có branch', () => {
    const actions = (over: Partial<SessionNode>) => sessionMenuActions(fakeNode(5, { state: 'succeeded', ...over }), { canOpenWindow: true });
    expect(actions({ branch: null, prUrl: null })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'copyRequest']);
    expect(actions({ branch: 'aidev/mui/5-x', prUrl: null })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'openFolder', 'copyBranch', 'copyRequest']);
    expect(actions({ branch: 'aidev/mui/5-x', prUrl: PR_URL })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'openFolder', 'openPr', 'copyBranch', 'copyRequest']);
  });

  it('F01 R8: mục menu theo trạng thái — không có Huỷ khi đã kết thúc hoặc chat rảnh; cửa sổ mới khi khung hỗ trợ', () => {
    expect(sessionMenuActions(DONE, { canOpenWindow: false })).not.toContain('stop');
    expect(sessionMenuActions(fakeNode(3, { workflowId: 'chat', state: 'waiting', waitingFor: 'input' }), { canOpenWindow: false })).not.toContain('stop');
    expect(sessionMenuActions(fakeNode(4, { pinned: true }), { canOpenWindow: true })).toEqual(['rename', 'unpin', 'archive', 'openWindow', 'copyRequest']);
  });
});

describe('menu R8: Chạy lại, Mở thư mục worktree, đủ mục bằng bàn phím (T-01-14)', () => {
  const FAILED = fakeNode(6, { title: 'Lỗi E', state: 'failed', stateReason: 'interrupted', updatedAt: 0, branch: 'aidev/mui/6-loi' });
  const PINNED = fakeNode(7, { title: 'Đã ghim F', state: 'succeeded', pinned: true, updatedAt: 0 });
  const ALL = fakeTree({ projects: [{ project: P, roots: [RUNNING, DONE, WITH_PR, FAILED, PINNED] }] });
  const OLD = fakeSession({
    n: 6,
    projectId: P.id,
    workflow: { ...fakeSession().workflow, id: 'fix-ticket', title: 'Sửa ticket' },
    request: 'Sửa lỗi giỏ hàng',
    params: { ticket: 'SHOP-12', labels: ['bug', 'cart'] },
    state: 'failed',
  });

  async function menuOf(user: ReturnType<typeof userEvent.setup>, row: RegExp): Promise<string[]> {
    screen.getByRole('treeitem', { name: row }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu');
    const labels = [...menu.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent ?? '');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    return labels;
  }

  it('F01 R8, Q6: Chạy lại ở mọi trạng thái (sau Huỷ, trước Mở trong cửa sổ mới) khi có hộp thoại Session mới; vắng → không hiện', () => {
    for (const state of ['queued', 'running', 'waiting', 'paused', 'succeeded', 'failed', 'cancelled'] as const) {
      const node = fakeNode(8, { state, branch: 'aidev/mui/8-x', waitingFor: state === 'waiting' ? 'approval' : null });
      const a = sessionMenuActions(node, { canOpenWindow: true, canRerun: true });
      expect(a.filter((x) => x === 'rerun')).toHaveLength(1);
      expect(a.indexOf('rerun')).toBe(a.indexOf('openWindow') - 1);
      if (a.includes('stop')) expect(a.indexOf('stop')).toBe(a.indexOf('rerun') - 1);
      expect(a.indexOf('openFolder')).toBe(a.indexOf('openWindow') + 1);
      expect(sessionMenuActions(node, { canOpenWindow: true })).not.toContain('rerun');
    }
    expect(sessionMenuActions(fakeNode(9, { archived: true }), { canOpenWindow: false, canRerun: true })).toContain('rerun');
  });

  it('F01 R8, Q6: Mở thư mục worktree chỉ khi session có worktree (cây biết qua branch)', () => {
    expect(sessionMenuActions(fakeNode(10, { branch: null }), { canOpenWindow: false })).not.toContain('openFolder');
    expect(sessionMenuActions(fakeNode(10, { branch: 'aidev/mui/10-x' }), { canOpenWindow: false })).toContain('openFolder');
  });

  it('AC-01-07, Q6: Chạy lại → session.get → hộp thoại Session mới điền sẵn project, workflow, yêu cầu, tham số; không gửi lệnh khác', async () => {
    const onRerun = vi.fn();
    const { user, engine, calls } = setup({ tree: ALL, onRerun });
    engine.handle('session.get', ({ sessionId }) => ({ ...OLD, id: sessionId }));
    await pick(user, 'Chạy lại', /Lỗi E/);
    await waitFor(() => expect(onRerun).toHaveBeenCalledTimes(1));
    expect(onRerun.mock.calls[0]).toEqual([{ projectId: P.id, workflowId: 'fix-ticket', request: 'Sửa lỗi giỏ hàng', params: { ticket: 'SHOP-12', labels: ['bug', 'cart'] } }]);
    expect(engine.calls.filter((c) => c.name === 'session.get').map((c) => c.input)).toEqual([{ sessionId: FAILED.id }]);
    expect(calls).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Q6: Chạy lại — session không có yêu cầu → ô yêu cầu trống; session.get lỗi → báo mã lỗi, không mở hộp thoại', async () => {
    const onRerun = vi.fn();
    const { user, engine } = setup({ tree: ALL, onRerun });
    engine.handle('session.get', () => ({ ...OLD, request: null, projectId: null }));
    await pick(user, 'Chạy lại', /Xong B/);
    await waitFor(() => expect(onRerun).toHaveBeenCalledTimes(1));
    expect(onRerun.mock.calls[0]?.[0]).toMatchObject({ projectId: null, request: '' });
    engine.handle('session.get', () => {
      throw new ApiFailure(apiError('not_found', 'x'));
    });
    await pick(user, 'Chạy lại', /Xong B/);
    expect((await screen.findByRole('alert')).textContent).toContain('not_found');
    expect(onRerun).toHaveBeenCalledTimes(1);
  });

  it('AC-01-07, Q6: Mở thư mục worktree gọi openSessionFolder(id session); worktree đã dọn → báo lý do', async () => {
    const openSessionFolder = vi.fn(async (_id: string) => ({ ok: true }));
    vi.stubGlobal('aidev', { shell: { openExternal: vi.fn(), openSessionFolder } });
    const { user } = setup({ tree: ALL });
    await pick(user, 'Mở thư mục worktree', /Lỗi E/);
    await waitFor(() => expect(openSessionFolder.mock.calls).toEqual([[FAILED.id]]));
    await waitFor(() => expect(focused()).toContain('Lỗi E'));
    expect(screen.queryByRole('alert')).toBeNull();
    openSessionFolder.mockResolvedValueOnce({ ok: false, error: apiError('not_found', 'x', { reason: 'worktree_missing' }) } as never);
    await pick(user, 'Mở thư mục worktree', /Lỗi E/);
    expect((await screen.findByRole('alert')).textContent).toBe('Thư mục worktree không còn.');
    expect(await menuOf(user, /Xong B/)).not.toContain('Mở thư mục worktree');
  });

  it('AC-01-07: mọi mục R8 chọn được chỉ bằng bàn phím (Shift+F10 / phím Menu, ↓, Enter, Tab trong hộp thoại)', async () => {
    const openExternal = vi.fn(async () => ({ ok: true }));
    const openSessionFolder = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('aidev', { shell: { openExternal, openSessionFolder } });
    const onRerun = vi.fn();
    const onOpenInNewWindow = vi.fn();
    const { user, calls, inputs, clipboard } = setup({ tree: ALL, onRerun, onOpenInNewWindow });

    // Đủ 11 nhãn R8 xuất hiện ở các dòng (Ghim / Bỏ ghim tuỳ trạng thái).
    const seen = new Set([...(await menuOf(user, /Đang chạy A/)), ...(await menuOf(user, /Có PR C/)), ...(await menuOf(user, /Đã ghim F/))]);
    expect([...seen].sort()).toEqual(
      ['Đổi tên', 'Ghim', 'Bỏ ghim', 'Lưu trữ', 'Huỷ', 'Chạy lại', 'Mở trong cửa sổ mới', 'Mở thư mục worktree', 'Mở PR', 'Sao chép tên branch', 'Sao chép yêu cầu'].sort(),
    );

    await pick(user, 'Đổi tên', /Xong B/);
    const input = await screen.findByRole('textbox', { name: 'Tên mới' });
    await user.keyboard('{Control>}a{/Control}Tên mới B{Enter}');
    await waitFor(() => expect(inputs.at(-1)).toEqual({ sessionId: DONE.id, title: 'Tên mới B' }));
    expect(input.isConnected).toBe(false);

    await pick(user, 'Ghim', /Xong B/);
    await waitFor(() => expect(inputs.at(-1)).toEqual({ sessionId: DONE.id, pinned: true }));
    await pick(user, 'Bỏ ghim', /Đã ghim F/);
    await waitFor(() => expect(inputs.at(-1)).toEqual({ sessionId: PINNED.id, pinned: false }));

    await pick(user, 'Lưu trữ', /Xong B/);
    await waitFor(() => expect(inputs.at(-1)).toEqual({ sessionId: DONE.id, archived: true }));
    await pick(user, 'Lưu trữ', /Đang chạy A/);
    await screen.findByRole('alertdialog');
    await user.keyboard('{Tab}');
    expect(focused()).toBe('Huỷ và lưu trữ');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(inputs.at(-1)).toEqual({ sessionId: RUNNING.id, archived: true }));

    await pick(user, 'Huỷ', /Đang chạy A/);
    await screen.findByRole('alertdialog');
    await user.keyboard('{Tab}');
    expect(focused()).toBe('Huỷ session');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls.at(-1)).toBe('session.cancel'));

    await pick(user, 'Chạy lại', /Có PR C/);
    await waitFor(() => expect(onRerun).toHaveBeenCalledTimes(1));
    await pick(user, 'Mở trong cửa sổ mới', /Có PR C/);
    expect(onOpenInNewWindow).toHaveBeenCalledWith(WITH_PR);
    await pick(user, 'Mở thư mục worktree');
    await waitFor(() => expect(openSessionFolder).toHaveBeenCalledWith(WITH_PR.id));
    await pick(user, 'Mở PR');
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(PR_URL));
    await pick(user, 'Sao chép tên branch');
    await waitFor(() => expect(clipboard.writeText).toHaveBeenLastCalledWith('aidev/mui/42-them-validate-email'));
    await pick(user, 'Sao chép yêu cầu');
    await waitFor(() => expect(clipboard.writeText).toHaveBeenLastCalledWith('Thêm validate email cho form đăng ký'));
    expect(calls).toEqual(['session.rename', 'session.pin', 'session.pin', 'session.archive', 'session.archive', 'session.cancel']);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
