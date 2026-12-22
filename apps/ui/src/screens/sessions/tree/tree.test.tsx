// @vitest-environment jsdom
import { SESSION_STATES, type Id, type SessionTree } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeNode, fakeProject, fakeTree, type FakeTreeInput } from '../fake/tree.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { flattenTree } from './model.ts';
import { SessionTreeView, type SessionTreeViewProps } from './SessionTreeView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

function actions() {
  return {
    onOpenSession: vi.fn(),
    onOpenChats: vi.fn(),
    onToggleProject: vi.fn(),
    onSelectProject: vi.fn(),
    onLoadMore: vi.fn(),
    onAddProject: vi.fn(),
    onNewSession: vi.fn(),
    onOpenProjectSettings: vi.fn(),
    onOpenProjectHealth: vi.fn(),
    commands: { rename: vi.fn(), setPinned: vi.fn(), archive: vi.fn(), stop: vi.fn(), copyRequest: vi.fn(), rerun: vi.fn(), openPr: vi.fn(), openFolder: vi.fn(), copyBranch: vi.fn(), error: null, clearError: vi.fn() },
  };
}

function renderTree(tree: SessionTree, extra: Partial<SessionTreeViewProps> = {}, lng: 'vi' | 'ja' = 'vi') {
  const a = actions();
  const r = renderWithEngine(<SessionTreeView tree={tree} collapsed={new Set<Id>()} selectedSessionId={null} {...a} {...extra} />, { lng });
  return { ...r, a };
}

const labels = () => screen.getAllByRole('treeitem').map((el) => el.textContent ?? '');

describe('cây session (T-01-02)', () => {
  it('AC-01-01: 2 project + 1 session không có project → Chats, session lẻ, thư mục theo tên, "+ Thêm project"', () => {
    const tree = fakeTree({
      loose: [fakeNode(1, { title: 'Hỏi về cấu trúc repo', workflowId: 'chat', state: 'waiting', waitingFor: 'input' })],
      projects: [
        { project: fakeProject(2, 'web-shop'), roots: [fakeNode(3, { title: 'Thêm validate email', state: 'succeeded' })] },
        { project: fakeProject(1, 'api-server'), roots: [] },
      ],
    });
    renderTree(tree);
    const l = labels();
    expect(l[0]).toMatch(/^Chats/);
    expect(l[1]).toContain('Hỏi về cấu trúc repo');
    expect(l[2]).toContain('api-server');
    expect(l[3]).toBe('Chưa có session · chat ở mục Chats');
    expect(l[4]).toContain('web-shop');
    expect(l[5]).toContain('Thêm validate email');
    expect(l[6]).toContain('Thêm project');
    expect(l).toHaveLength(7);
  });

  it('F01 R2 (B1 chạy thử Phase 1): thư mục bung không có session → dòng gợi ý mờ level 2, không thao tác; thu gọn / còn trang / có session → không có', async () => {
    const empty = fakeProject(1, 'api-server');
    const { a } = renderTree(fakeTree({ chats: 2, projects: [{ project: empty, roots: [] }] }));
    const hint = screen.getByRole('treeitem', { name: 'Chưa có session · chat ở mục Chats' });
    expect(hint.getAttribute('aria-level')).toBe('2');
    expect(hint.getAttribute('aria-disabled')).toBe('true');
    await userEvent.setup().click(hint);
    expect(a.onOpenChats).not.toHaveBeenCalled();
    expect(a.onSelectProject).not.toHaveBeenCalled();

    const kinds = (projects: NonNullable<FakeTreeInput['projects']>, collapsed: Id[] = []) =>
      flattenTree(fakeTree({ projects }), new Set(collapsed), 'vi').map((r) => r.kind);
    expect(kinds([{ project: empty, roots: [] }], [empty.id])).not.toContain('emptyProject');
    expect(kinds([{ project: empty, roots: [fakeNode(3)] }])).not.toContain('emptyProject');
    expect(kinds([{ project: empty, roots: [], nextCursor: 'c' }])).not.toContain('emptyProject');
  });

  it('NFR-10: dòng gợi ý thư mục trống theo ngôn ngữ (ja)', () => {
    renderTree(fakeTree({ projects: [{ project: fakeProject(1, 'api-server'), roots: [] }] }), {}, 'ja');
    expect(screen.getByRole('treeitem', { name: 'セッションはまだありません · チャットは「チャット」にあります' })).toBeTruthy();
  });

  it('F01 R4, R9: gốc ghim trước rồi updatedAt giảm dần; con thụt một mức theo seq tăng dần', () => {
    const parent = fakeNode(10, {
      title: 'Cha',
      updatedAt: 5,
      childCount: 3,
      children: [fakeNode(13, { title: 'c3', seq: 3 }), fakeNode(11, { title: 'c1', seq: 1 }), fakeNode(12, { title: 'c2', seq: 2 })],
    });
    const rows = flattenTree(
      fakeTree({ loose: [fakeNode(20, { title: 'Mới', updatedAt: 9 }), parent, fakeNode(21, { title: 'Ghim', updatedAt: 1, pinned: true })] }),
      new Set(),
      'vi',
    );
    const sessions = rows.flatMap((r) => (r.kind === 'session' ? [[r.node.title, r.level]] : []));
    expect(sessions).toEqual([
      ['Ghim', 1],
      ['Mới', 1],
      ['Cha', 1],
      ['c1', 2],
      ['c2', 2],
      ['c3', 2],
    ]);
  });

  it('AC-01-08 (UI): thư mục trong `collapsed` hiện thu gọn, không có dòng con; bấm thư mục → chọn project + bung/thu gọn', async () => {
    const p = fakeProject(1, 'web-shop');
    const { a } = renderTree(fakeTree({ projects: [{ project: p, roots: [fakeNode(3, { title: 'Ẩn' })] }] }), { collapsed: new Set([p.id]) });
    const folder = screen.getByRole('treeitem', { name: /web-shop/ });
    expect(folder.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Ẩn')).toBeNull();
    await userEvent.setup().click(folder);
    expect(a.onSelectProject).toHaveBeenCalledWith(p.id);
    expect(a.onToggleProject).toHaveBeenCalledWith(p.id);
  });

  it('AC-01-12: thang xám — 7 trạng thái phân biệt bằng ký hiệu, có tên trạng thái cho trình đọc màn hình', () => {
    const loose = SESSION_STATES.map((state, i) => fakeNode(i + 1, { title: `s-${state}`, state, waitingFor: state === 'waiting' ? 'approval' : null }));
    const { container } = renderTree(fakeTree({ loose }));
    const symbols = [...container.querySelectorAll('.st-session .state-symbol')].map((e) => e.textContent);
    expect(new Set(symbols).size).toBe(7);
    expect(screen.getByRole('treeitem', { name: /Đang chờ: s-waiting/ })).toBeTruthy();
  });

  it('F04 R2b: chat chờ lượt sau là ○ rảnh; cha có con cần bạn có chấm phụ', () => {
    const tree = fakeTree({
      loose: [
        fakeNode(1, { title: 'Chat A', workflowId: 'chat', state: 'waiting', waitingFor: 'input' }),
        fakeNode(2, { title: 'Session cha', needsYouDescendant: true }),
      ],
    });
    renderTree(tree);
    const chat = screen.getByRole('treeitem', { name: /Chat A/ });
    expect(within(chat).getByText('○')).toBeTruthy();
    expect(chat.textContent).toContain('rảnh');
    expect(screen.getByRole('treeitem', { name: /Session cha/ }).textContent).toContain('Có session con đang cần bạn');
  });

  it('AC-01-11 (UI): session queued có tooltip lý do chờ "Chờ slot (2/2 đang chạy)"', () => {
    renderTree(fakeTree({ loose: [fakeNode(1, { title: 'Thứ 3', state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } })] }));
    const el = screen.getByRole('treeitem', { name: /Thứ 3/ });
    expect(el.querySelector('[title]')?.getAttribute('title')).toContain('Chờ slot (2/2 đang chạy)');
  });

  it('F01 §6: session failed hiện lý do (stateReason) và "chạy tiếp được" khi resumable; trường vắng → không đoán', () => {
    renderTree(
      fakeTree({
        loose: [
          fakeNode(1, { title: 'Gián đoạn', state: 'failed', stateReason: 'interrupted', resumable: true }),
          fakeNode(2, { title: 'Hết hạn', state: 'failed', stateReason: 'approval_expired', resumable: false }),
          fakeNode(3, { title: 'Chưa rõ', state: 'failed' }),
        ],
      }),
    );
    const tip = (name: string) => screen.getByRole('treeitem', { name: new RegExp(name) }).querySelector('[title]')?.getAttribute('title') ?? '';
    expect(tip('Gián đoạn')).toContain('bị gián đoạn · chạy tiếp được');
    expect(screen.getByRole('treeitem', { name: /Gián đoạn\s?\(bị gián đoạn · chạy tiếp được\)/ })).toBeTruthy();
    expect(tip('Hết hạn')).toContain('quá hạn duyệt');
    expect(tip('Hết hạn')).not.toContain('chạy tiếp được');
    expect(tip('Chưa rõ')).toBe('Chưa rõ\nTính năng mới');
  });

  it('AC-01-09 (NFR-02, phần UI): 1 000 session chỉ dựng phần đang thấy (ảo hoá)', () => {
    const loose = Array.from({ length: 50 }, (_, i) => fakeNode(i + 1, { childCount: 19, children: Array.from({ length: 19 }, (_, j) => fakeNode(1000 + i * 20 + j, { seq: j + 1 })) }));
    renderTree(fakeTree({ loose }));
    expect(screen.getAllByRole('treeitem').length).toBeLessThan(80);
  });

  it('F01 R1, R2, R11: Chats, "Xem thêm", "+ Thêm project" gọi đúng hành động; NFR-10 tiếng Nhật', async () => {
    const p = fakeProject(1, 'web-shop');
    const { a } = renderTree(fakeTree({ projects: [{ project: p, roots: [fakeNode(1)], nextCursor: 'c1' }] }), {}, 'ja');
    const user = userEvent.setup();
    await user.click(screen.getByRole('treeitem', { name: /チャット/ }));
    expect(a.onOpenChats).toHaveBeenCalled();
    await user.click(screen.getByRole('treeitem', { name: /さらに表示/ }));
    expect(a.onLoadMore).toHaveBeenCalledWith(p.id);
    await user.click(screen.getByRole('treeitem', { name: /プロジェクトを追加/ }));
    expect(a.onAddProject).toHaveBeenCalled();
  });
});
