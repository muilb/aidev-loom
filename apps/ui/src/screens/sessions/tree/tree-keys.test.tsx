// @vitest-environment jsdom
import { apiError, type Id, type SessionNode, type SessionTree } from '@aidev/contracts';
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

function Harness({ tree, onOpen, clipboard }: { tree: SessionTree; onOpen(n: SessionNode): void; clipboard: { writeText(t: string): Promise<void> } }) {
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
    />
  );
}

function setup() {
  const engine = createFakeEngine();
  const calls: string[] = [];
  for (const name of ['session.rename', 'session.pin', 'session.archive', 'session.cancel'] as const) {
    engine.handle(name, () => {
      calls.push(name);
      return { session: fakeSession() };
    });
  }
  engine.handle('session.get', () => fakeSession({ request: 'Thêm validate email cho form đăng ký' }));
  const onOpen = vi.fn();
  const clipboard = { writeText: vi.fn(async (_text: string) => {}) };
  renderWithEngine(<Harness tree={TREE} onOpen={onOpen} clipboard={clipboard} />, { engine });
  return { engine, calls, onOpen, clipboard, user: userEvent.setup() };
}

const focused = () => document.activeElement?.textContent ?? '';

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

  /** Mở menu của "Có PR C" rồi chọn mục bằng ↓ + Enter, không dùng chuột. */
  async function pick(user: ReturnType<typeof userEvent.setup>, label: string) {
    screen.getByRole('treeitem', { name: /Có PR C/ }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await screen.findByRole('menu');
    for (let i = 0; i < 10 && focused() !== label; i++) await user.keyboard('{ArrowDown}');
    expect(focused()).toBe(label);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  }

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

  it('AC-01-13: Mở PR lỗi (bridge trả ok: false, hoặc không có bridge) → báo mã lỗi ở cây', async () => {
    vi.stubGlobal('aidev', { shell: { openExternal: async () => ({ ok: false, error: apiError('internal', 'x', { reason: 'open_failed' }) }) } });
    const { user } = setup();
    await pick(user, 'Mở PR');
    expect((await screen.findByRole('alert')).textContent).toContain('internal');
    vi.stubGlobal('aidev', undefined);
    await pick(user, 'Mở PR');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('unsupported'));
  });

  it('F01 R8: Mở PR chỉ khi có prUrl, Sao chép tên branch chỉ khi có branch', () => {
    const actions = (over: Partial<SessionNode>) => sessionMenuActions(fakeNode(5, { state: 'succeeded', ...over }), { canOpenWindow: true });
    expect(actions({ branch: null, prUrl: null })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'copyRequest']);
    expect(actions({ branch: 'aidev/mui/5-x', prUrl: null })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'copyBranch', 'copyRequest']);
    expect(actions({ branch: 'aidev/mui/5-x', prUrl: PR_URL })).toEqual(['rename', 'pin', 'archive', 'openWindow', 'openPr', 'copyBranch', 'copyRequest']);
  });

  it('F01 R8: mục menu theo trạng thái — không có Huỷ khi đã kết thúc hoặc chat rảnh; cửa sổ mới khi khung hỗ trợ', () => {
    expect(sessionMenuActions(DONE, { canOpenWindow: false })).not.toContain('stop');
    expect(sessionMenuActions(fakeNode(3, { workflowId: 'chat', state: 'waiting', waitingFor: 'input' }), { canOpenWindow: false })).not.toContain('stop');
    expect(sessionMenuActions(fakeNode(4, { pinned: true }), { canOpenWindow: true })).toEqual(['rename', 'unpin', 'archive', 'openWindow', 'copyRequest']);
  });
});
