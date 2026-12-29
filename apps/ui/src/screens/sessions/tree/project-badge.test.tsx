// @vitest-environment jsdom
// T-01-11: badge ⚠ của thư mục project là nút → màn Projects đúng project + tab theo lý do đầu tiên (AC-01-10); cây đọc
// lại sau lệnh `project.*` thành công và sau lỗi `trust_required` khi tạo session (F01 Q3), kể cả khi màn Sessions đang
// ẩn (B4 của chạy thử Phase 1).
import { ApiFailure, apiError, type SessionTree } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeEngine, type FakeEngine } from '../../../dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { useCreateSession } from '../../../dialogs/new-session/hooks.ts';
import { createFakeProjects, fakeProject, type FakeProjectsStore } from '../../projects/fake.ts';
import { registerFakeSessions } from '../fake/engine.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionSidebar } from './SessionSidebar.tsx';

beforeAll(() => {
  installFakeLayout(8000);
  installDomStubs();
});
afterEach(cleanup);

const HEALTH = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
const WEB = '01JF0000000000000000000001';
const API = '01JF0000000000000000000002';

/** Cây đọc thẳng kho project (như engine thật): project mới / `health` mới chỉ hiện khi cây gọi lại `session.tree`. */
function engineWith(): { engine: FakeEngine; projects: FakeProjectsStore } {
  const projects = createFakeProjects([
    fakeProject({ id: WEB, name: 'web-shop', path: 'D:\\repos\\web-shop', trust: { state: 'needs_retrust' }, health: { ...HEALTH, trustRequired: true } }),
    fakeProject({ id: API, name: 'api', path: 'D:\\repos\\api', health: { ...HEALTH, requiresUpdate: true, fetchStale: true } }),
  ]);
  const engine = createFakeEngine({ handlers: projects.handlers });
  registerFakeSessions(engine, { chats: 0, loose: [], projects: [] });
  engine.handle(
    'session.tree',
    (): SessionTree => ({
      chats: 0,
      loose: { roots: [], nextCursor: null },
      projects: [...projects.list()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({ project: { id: p.id, name: p.name, path: p.path }, health: p.health, roots: [], nextCursor: null })),
    }),
  );
  return { engine, projects };
}

const treeCalls = (engine: FakeEngine) => engine.calls.filter((c) => c.name === 'session.tree').length;

describe('badge ⚠ của thư mục project (T-01-11)', () => {
  it('AC-01-10: bấm ⚠ của project cần tin cậy lại → màn Projects, đúng project, tab Tổng quan; thư mục không bung / thu', async () => {
    const user = userEvent.setup();
    const { engine } = engineWith();
    await renderShellApp('vi', { engine });
    const badge = await screen.findByRole('button', { name: 'Cần tin cậy lại project. Mở web-shop ở màn Projects' }, { timeout: 5000 });
    expect(badge.getAttribute('title')).toBe('Cần tin cậy lại project');
    const row = screen.getByRole('treeitem', { name: /web-shop/ });
    const expanded = row.getAttribute('aria-expanded');

    await user.click(badge);
    expect(await screen.findByRole('tab', { name: 'Tổng quan', selected: true })).toBeTruthy();
    expect(within(screen.getByRole('tablist', { name: 'Chi tiết project' }).parentElement as HTMLElement).getByText(/web-shop/)).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe(expanded);
  });

  it('AC-01-10: tooltip và tên đọc liệt kê mọi lý do; Enter trên nút (Tab từ dòng) → tab của lý do đầu tiên (Ràng buộc nhóm)', async () => {
    const user = userEvent.setup();
    const { engine } = engineWith();
    await renderShellApp('vi', { engine });
    const badge = await screen.findByRole('button', { name: 'Cần cập nhật aidev, Base có thể đã cũ (fetch lỗi). Mở api ở màn Projects' }, { timeout: 5000 });
    expect(badge.getAttribute('title')).toBe('Cần cập nhật aidev\nBase có thể đã cũ (fetch lỗi)');
    // Roving focus: nút chỉ vào được bằng Tab khi dòng của nó đang giữ focus.
    expect(badge.tabIndex).toBe(-1);
    const row = screen.getByRole('treeitem', { name: /^api/ });
    row.focus();
    await waitFor(() => expect(badge.tabIndex).toBe(0));
    await user.tab();
    expect(document.activeElement).toBe(badge);
    const expanded = row.getAttribute('aria-expanded');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('tab', { name: 'Ràng buộc nhóm', selected: true })).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe(expanded);
  });

  it('AC-01-10: Space trên nút cũng mở màn Projects', async () => {
    const user = userEvent.setup();
    const { engine } = engineWith();
    await renderShellApp('vi', { engine });
    const badge = await screen.findByRole('button', { name: /Mở web-shop ở màn Projects/ }, { timeout: 5000 });
    screen.getByRole('treeitem', { name: /web-shop/ }).focus();
    await user.tab();
    expect(document.activeElement).toBe(badge);
    await user.keyboard(' ');
    expect(await screen.findByRole('tab', { name: 'Tổng quan', selected: true })).toBeTruthy();
  });
});

describe('cây đọc lại sau lệnh project (F01 Q3, B4)', () => {
  it('B4: thêm project ở màn Projects → chuyển sang Sessions thấy thư mục mới, không cần event sessions', async () => {
    const user = userEvent.setup();
    const { engine } = engineWith();
    await renderShellApp('vi', { engine });
    await screen.findByRole('treeitem', { name: /web-shop/ }, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    await user.click(await screen.findByRole('button', { name: '+ Thêm project' }));
    await user.type(await screen.findByRole('textbox', { name: 'Đường dẫn thư mục repo' }), 'C:/src/alpha');
    await user.click(screen.getByRole('button', { name: 'Thêm' }));
    await user.click(await screen.findByRole('button', { name: 'Tin cậy project này' }));
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'project.trust')).toBe(true));

    await user.click(screen.getByRole('button', { name: 'Sessions' }));
    const tree = within(await screen.findByRole('tree'));
    expect(await tree.findByRole('treeitem', { name: /alpha/ })).toBeTruthy();
  });

  it('F01 Q3: tạo session bị lỗi trust_required → cây đọc lại (badge ⚠ mới hiện)', async () => {
    const user = userEvent.setup();
    const { engine, projects } = engineWith();
    engine.handle('session.create', () => {
      const p = projects.list().find((x) => x.id === API);
      if (p) p.health = { ...p.health, trustRequired: true };
      throw new ApiFailure(apiError('trust_required', 'fake', { details: { projectId: API } }));
    });
    const noop = vi.fn();
    function CreateButton() {
      const { create } = useCreateSession({ onDone: noop });
      const args = { workflow: FAKE_CHAT_WORKFLOW, projectId: API, request: 'x', params: {}, title: '', lastWorkflow: {}, expected: { source: 'built-in' as const, hash: 'a'.repeat(64) } };
      return (
        <button type="button" onClick={() => create(args)}>
          tạo
        </button>
      );
    }
    renderWithEngine(
      <>
        <CreateButton />
        <SessionSidebar
          selectedSessionId={null}
          onOpenSession={noop}
          onOpenChats={noop}
          onSelectProject={noop}
          onNewSession={noop}
          onAddProject={noop}
          onOpenProjectSettings={noop}
          onOpenProjectHealth={noop}
        />
      </>,
      { engine },
    );
    await screen.findByRole('treeitem', { name: /^api/ });
    const before = treeCalls(engine);
    await user.click(screen.getByRole('button', { name: 'tạo' }));
    await waitFor(() => expect(treeCalls(engine)).toBe(before + 1));
    expect(await screen.findByRole('button', { name: /^Cần tin cậy lại project, Cần cập nhật aidev/ })).toBeTruthy();
    expect(noop).not.toHaveBeenCalled();
  });
});
