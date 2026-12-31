// @vitest-environment jsdom
// T-16-41: cửa sổ theo project — F16 §4.9 (R23–R27), AC-16-19, AC-16-20, AC-16-23, AC-16-25 (phần UI, bridge giả), và các dải báo ở khung.
import type { ApprovalSummary, SessionsTopicEvent, SettingsPatch } from '@aidev/contracts';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { parseWindowMode, type WindowMode } from '../../src/app/window-mode.ts';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { createFakeNewSession } from '../../src/dialogs/new-session/fake.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { createFakeBoard } from '../../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../../src/screens/projects/fake.ts';
import { fakeChat, registerFakeChatList } from '../../src/screens/sessions/fake/chats.ts';
import { fakeNode, fakeTree } from '../../src/screens/sessions/fake/tree.ts';
import { installFakeLayout } from '../../src/screens/sessions/test-utils.tsx';
import { createFakeSettings, defaultFakeSettings, type FakeSettingsStore } from '../../src/screens/settings/fake.ts';
import { SAVE_DEBOUNCE_MS } from '../../src/shell/PersistedShell.tsx';
import { installDomStubs } from './helpers.tsx';

configure({ asyncUtilTimeout: 5000 });

const WEB = FAKE_PROJECT_IDS.webShop;
const API = FAKE_PROJECT_IDS.api;
const WEB_NODE = fakeNode(1, { title: 'Sửa giỏ hàng' });
const API_NODE = fakeNode(2, { title: 'Thêm endpoint' });
const A1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C011';

beforeAll(() => {
  installDomStubs();
  installFakeLayout(4000);
});

const focusMain = vi.fn();
const openProject = vi.fn();
let onChanged: Array<(what: 'settings' | 'projects') => void> = [];
beforeEach(async () => {
  localStorage.clear();
  focusMain.mockClear();
  openProject.mockClear();
  onChanged = [];
  (globalThis as { aidev?: unknown }).aidev = {
    window: {
      focusMain,
      openProject,
      openSession: vi.fn(),
      onNavigate: () => () => {},
      onChanged: (cb: (what: 'settings' | 'projects') => void) => {
        onChanged.push(cb);
        return () => {
          onChanged = onChanged.filter((x) => x !== cb);
        };
      },
    },
  };
  await Promise.all([import('../../src/screens/sessions/SessionsBody.tsx'), import('../../src/screens/projects/index.tsx'), import('../../src/screens/workflows/index.tsx')]);
});
afterEach(() => {
  cleanup();
  delete (globalThis as { aidev?: unknown }).aidev;
});

const approval = (projectId: string | null, sessionId: string): ApprovalSummary => ({
  id: A1, sessionId, sessionTitle: 'x', projectId, kind: 'changes', title: 'Duyệt', createdAt: 1_760_000_000_000, expiresAt: null,
});

interface Env {
  engine: FakeEngine;
  settings: FakeSettingsStore;
}

function makeEngine(settings = createFakeSettings(), pending: ApprovalSummary[] = []): Env {
  const engine = createFakeEngine({ handlers: { ...createFakeNewSession().handlers, ...createFakeProjects().handlers, ...settings.handlers } });
  const folders = [
    { project: { id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' }, roots: [WEB_NODE] },
    { project: { id: API, name: 'api', path: 'D:\\repos\\api' }, roots: [API_NODE] },
  ];
  engine.handle('session.tree', ({ projectId }) =>
    fakeTree({ chats: projectId === undefined ? 3 : 1, projects: folders.filter((f) => projectId === undefined || f.project.id === projectId) }),
  );
  engine.handle('approvals.pending', ({ limit }) => ({ items: pending.slice(0, limit), nextCursor: null }));
  return { engine, settings };
}

async function open(env: Env, windowMode: WindowMode) {
  const i18n = createI18n('vi');
  const utils = render(<App engine={env.engine} i18n={i18n} queryClient={createQueryClient()} windowMode={windowMode} />);
  await screen.findByRole('navigation');
  return { ...utils, i18n, user: userEvent.setup() };
}
const project = (projectId: string): WindowMode => ({ kind: 'project', projectId });
const icon = (name: string) => within(screen.getByRole('navigation')).getByRole('button', { name });
const current = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('data-screen');
const saves = (e: FakeEngine) => e.calls.filter((c) => c.name === 'settings.update').map((c) => (c.input as SettingsPatch).ui);
const settle = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));

describe('F16 §4.9: đọc cửa sổ project từ query', () => {
  it('projectId đúng ULID → cửa sổ project; sai → không mở nhầm thành cửa sổ chính', () => {
    expect(parseWindowMode(`?window=project&projectId=${WEB}`)).toEqual({ kind: 'project', projectId: WEB });
    expect(parseWindowMode('?window=project&projectId=../x')).toEqual({ kind: 'project', projectId: null });
    render(<App engine={createFakeEngine()} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'project', projectId: null }} />);
    expect(screen.getByRole('alert').textContent).toContain('thiếu project');
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});

describe('AC-16-19: cửa sổ project chỉ có project của nó', () => {
  it('cây một thư mục, không có "+ Thêm project"; session của project khác không chen vào', async () => {
    const env = makeEngine();
    await open(env, project(WEB));
    expect(await screen.findByRole('treeitem', { name: /Sửa giỏ hàng/ })).toBeTruthy();
    const event = (node: typeof WEB_NODE, projectId: string | null): SessionsTopicEvent => ({ type: 'session_upsert', node, projectId, parentId: null });
    const reads = () => env.engine.calls.filter((c) => c.name === 'session.tree').length;
    const before = reads();
    await act(async () => env.engine.emit('sessions', [event(API_NODE, API), event(fakeNode(9, { title: 'Không project' }), null), event(fakeNode(3, { title: 'Mới của web' }), WEB)]));
    expect(await screen.findByRole('treeitem', { name: /Mới của web/ })).toBeTruthy();
    const names = screen.getAllByRole('treeitem').map((r) => r.textContent);
    expect(names).toHaveLength(4);
    expect(names.join()).not.toMatch(/Thêm endpoint|Không project|Thêm project/);
    expect(names[0]).toContain('1');
    expect(reads()).toBe(before);
  });

  it('Chats: đọc qua nhiều trang, chỉ giữ chat của project', async () => {
    const env = makeEngine();
    // 250 chat, chỉ hai chat cuối thuộc web-shop: phải đọc hết ba trang.
    registerFakeChatList(env.engine, Array.from({ length: 250 }, (_, i) => fakeChat(i, `Câu hỏi ${i}`, { projectId: i >= 248 ? WEB : API })));
    const { user } = await open(env, project(WEB));
    await user.click(await screen.findByRole('treeitem', { name: /Chats/ }));
    const list = await screen.findByRole('list', { name: 'Chats' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
    expect(env.engine.calls.filter((c) => c.name === 'chat.list')).toHaveLength(3);
  });

  it('Workflows không có ô đổi project; Projects chỉ có project này, không có nút thêm hay mở cửa sổ', async () => {
    const env = makeEngine();
    const { user } = await open(env, project(API));
    await user.click(icon('Workflows'));
    await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'workflow.list' && (c.input as { projectId?: string }).projectId === API)).toBe(true));
    expect(screen.queryByRole('combobox')).toBeNull();
    await user.click(icon('Projects'));
    expect(await screen.findByRole('heading', { name: 'api', level: 2 })).toBeTruthy();
    expect(screen.queryByText('web-shop')).toBeNull();
    expect(screen.queryByRole('button', { name: /Thêm project/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mở project trong cửa sổ mới' })).toBeNull();
  });

  it('F17 T-17-39: Bảng việc chỉ đọc bảng của project này, không có ô đổi project', async () => {
    const env = makeEngine();
    for (const [name, handler] of Object.entries(createFakeBoard().handlers)) env.engine.handle(name as 'board.get', handler as never);
    const { user } = await open(env, project(WEB));
    await user.click(icon('Bảng việc'));
    expect(await screen.findByText('Xuất CSV')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    const read = env.engine.calls.filter((c) => c.name === 'board.get').map((c) => (c.input as { projectId: string }).projectId);
    expect([...new Set(read)]).toEqual([WEB]);
  });

  it('Session mới: chọn sẵn project của cửa sổ, không đổi được', async () => {
    const { user } = await open(makeEngine(), project(API));
    await user.keyboard('{Control>}n{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Session mới' });
    const select = within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
    await waitFor(() => expect(select.value).toBe(API));
    expect(select.disabled).toBe(true);
  });
});

describe('F01 R2: nút + của thư mục project ở cửa sổ chính', () => {
  it('hộp thoại Session mới chọn đúng project của hàng vừa bấm, không phải project đang chọn trước đó', async () => {
    const { user } = await open(makeEngine(), { kind: 'main' });
    for (const [name, id] of [['web-shop', WEB], ['api', API], ['web-shop', WEB]] as const) {
      await user.click(await screen.findByRole('button', { name: `Session mới trong ${name}` }));
      const dialog = await screen.findByRole('dialog', { name: 'Session mới' });
      await waitFor(() => expect(within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe(id));
      await user.click(within(dialog).getByRole('button', { name: 'Huỷ' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });
});

describe('F16 R23: mở project trong cửa sổ mới từ cửa sổ chính', () => {
  it('menu chuột phải và Shift+F10 của thư mục project trong cây', async () => {
    const { user } = await open(makeEngine(), { kind: 'main' });
    const folder = await screen.findByRole('treeitem', { name: /web-shop/ });
    await user.pointer({ keys: '[MouseRight]', target: folder });
    await user.click(await screen.findByRole('menuitem', { name: 'Mở project trong cửa sổ mới' }));
    expect(openProject.mock.calls).toEqual([[WEB]]);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    act(() => folder.focus());
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menuitem', { name: 'Mở project trong cửa sổ mới' })).toBeTruthy();
  });

  it('nút ở chi tiết project; không có bridge thì không có nút', async () => {
    const env = makeEngine();
    const { user, unmount } = await open(env, { kind: 'main' });
    await user.click(icon('Projects'));
    await user.click(await screen.findByRole('button', { name: 'Mở project trong cửa sổ mới' }));
    expect(openProject.mock.calls).toEqual([[WEB]]);
    unmount();
    delete (globalThis as { aidev?: unknown }).aidev;
    const again = await open(env, { kind: 'main' });
    await again.user.click(icon('Projects'));
    await screen.findByRole('heading', { name: 'web-shop', level: 2 });
    expect(screen.queryByRole('button', { name: 'Mở project trong cửa sổ mới' })).toBeNull();
  });
});

describe('AC-16-20: mỗi cửa sổ nhớ vị trí riêng', () => {
  it('chuyển màn ở cửa sổ project chỉ ghi ui.projectWindows của project đó, không gửi `open`; mở lại về đúng chỗ', async () => {
    const env = makeEngine();
    const before = structuredClone(env.settings.current().ui);
    const { user, unmount } = await open(env, project(API));
    await user.click(icon('Workflows'));
    await settle();
    expect(saves(env.engine).length).toBeGreaterThan(0);
    for (const ui of saves(env.engine)) expect(Object.keys(ui ?? {})).toEqual(['projectWindows']);
    expect(saves(env.engine).at(-1)?.projectWindows?.[API]).toMatchObject({ lastScreen: 'workflows' });
    expect(saves(env.engine).at(-1)?.projectWindows?.[API]).not.toHaveProperty('open');
    const { projectWindows, ...rest } = env.settings.current().ui;
    expect(rest).toEqual(before);
    expect(Object.keys(projectWindows ?? {})).toEqual([API]);
    unmount();

    await open(env, project(API));
    expect(current()).toBe('workflows');
    cleanup();
    await open(env, { kind: 'main' });
    expect(current()).toBe('sessions');
  });

  it('cửa sổ chính chuyển màn không đụng vị trí cửa sổ project', async () => {
    const base = defaultFakeSettings();
    const saved = { open: true, lastScreen: 'projects' as const, projects: { tab: 'agent' as const } };
    const env = makeEngine(createFakeSettings({ ...base, ui: { ...base.ui, projectWindows: { [API]: saved } } }));
    const { user } = await open(env, { kind: 'main' });
    await user.click(icon('Workflows'));
    await settle();
    expect(env.settings.current().ui.lastScreen).toBe('workflows');
    expect(env.settings.current().ui.projectWindows).toEqual({ [API]: saved });
    cleanup();
    await open(env, project(API));
    expect((await screen.findByRole('tab', { name: 'Agent' })).getAttribute('aria-selected')).toBe('true');
  });
});

describe('F16 R20, R24, R29: dải báo ở khung của cửa sổ project', () => {
  const interrupted = (env: Env) =>
    env.engine.handle('session.tree', () =>
      fakeTree({ projects: [{ project: { id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' }, roots: [{ ...WEB_NODE, state: 'failed', stateReason: 'interrupted', resumable: true }] }] }),
    );

  it('R24: session bị gián đoạn → chỉ cửa sổ chính báo; cửa sổ project không báo, không đọc danh sách để đếm', async () => {
    const env = makeEngine();
    interrupted(env);
    const { unmount } = await open(env, { kind: 'main' });
    expect(await screen.findByText('1 session bị gián đoạn khi thoát app')).toBeTruthy();
    unmount();

    const own = makeEngine();
    interrupted(own);
    await open(own, project(WEB));
    // Cây vẽ xong session đó rồi mới kết luận: cửa sổ đã có đủ dữ liệu để báo.
    expect(await screen.findByRole('treeitem', { name: /Sửa giỏ hàng/ })).toBeTruthy();
    expect(screen.queryByText(/bị gián đoạn khi thoát app/)).toBeNull();
    expect(own.engine.calls.filter((c) => c.name === 'session.tree' && (c.input as { projectId?: string }).projectId === undefined)).toEqual([]);
  });

  it('AC-16-26: engine dừng → cửa sổ project cũng báo; hết lượt tự chạy lại thì "Thử lại" gọi main', async () => {
    const env = makeEngine();
    const { user } = await open(env, project(WEB));
    act(() => env.engine.setConnection({ state: 'down', generation: 1, cause: 'exited', restarting: true }));
    expect(await screen.findByText('Engine đã dừng — đang chạy lại…')).toBeTruthy();
    act(() => env.engine.setConnection({ state: 'down', generation: 4, cause: 'fatal', restarting: false }));
    await user.click(await screen.findByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(env.engine.restarts()).toBe(1));
  });

  it('AC-13-11, AC-16-25: khoá audit hỏng → cửa sổ project cũng báo; "Mở Settings › Bảo mật" mở ở cửa sổ chính, cửa sổ này giữ màn', async () => {
    Object.assign((globalThis as { aidev?: object }).aidev ?? {}, { audit: { state: async () => ({ status: 'active_key_lost', keyCount: 1 }), rotateKey: vi.fn(), resetKey: vi.fn() } });
    const { user } = await open(makeEngine(), project(WEB));
    expect(await screen.findByText(/Không đọc được khoá audit/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Mở Settings › Bảo mật' }));
    expect(focusMain.mock.calls).toEqual([[{ screen: 'settings', location: 'security' }]]);
    expect(current()).toBe('sessions');
  });
});

describe('AC-16-25, R27: Settings và "Cửa sổ chính"', () => {
  it('icon Settings, Ctrl+, → cửa sổ chính ở màn Settings; cửa sổ này giữ màn', async () => {
    const { user } = await open(makeEngine(), project(WEB));
    await user.click(icon('Settings'));
    await user.keyboard('{Control>},{/Control}');
    expect(focusMain.mock.calls).toEqual([[{ screen: 'settings' }], [{ screen: 'settings' }]]);
    expect(current()).toBe('sessions');
    await user.click(icon('Cửa sổ chính'));
    expect(focusMain).toHaveBeenLastCalledWith();
  });

  it('T-16-55: điểm ngắt ẩn chỉ có ở nhãn dưới icon, không có ở tên đọc và tooltip', async () => {
    const env = makeEngine();
    const { user } = await open(env, project(WEB));
    env.settings.handlers['settings.update']?.({ general: { language: 'ja', iconLabels: true } });
    act(() => onChanged.forEach((cb) => cb('settings')));
    const button = await screen.findByRole('button', { name: 'メインウィンドウ' });
    expect(button.getAttribute('aria-label')).toBe('メインウィンドウ');
    await waitFor(() => expect(button.querySelector('.shell-iconbar-label')?.textContent).toBe('メイン\u200bウィンドウ'));
    await user.hover(button);
    expect((await screen.findByRole('tooltip')).textContent).toBe('メインウィンドウ');
  });

  it('cửa sổ chính không có icon "Cửa sổ chính"', async () => {
    await open(makeEngine(), { kind: 'main' });
    expect(screen.queryByRole('button', { name: 'Cửa sổ chính' })).toBeNull();
  });
});

describe('R26: Ctrl+Shift+N mở đúng cửa sổ', () => {
  const KEYS = '{Control>}{Shift>}N{/Shift}{/Control}';
  const target = (projectId: string, sessionId: string) => ({ screen: 'sessions', location: sessionId, target: { kind: 'approval', id: A1 }, projectId });

  it('cửa sổ chính gửi projectId để main chọn cửa sổ; approval không có project thì mở tại chỗ', async () => {
    const env = makeEngine(undefined, [approval(API, API_NODE.id)]);
    const { user, unmount } = await open(env, { kind: 'main' });
    await user.keyboard(KEYS);
    await waitFor(() => expect(focusMain.mock.calls).toEqual([[target(API, API_NODE.id)]]));
    unmount();
    focusMain.mockClear();
    const loose = makeEngine(undefined, [approval(null, API_NODE.id)]);
    const again = await open(loose, { kind: 'main' });
    await again.user.keyboard(KEYS);
    await settle();
    expect(focusMain).not.toHaveBeenCalled();
    expect(loose.settings.current().ui.sessions.openSessionId).toBe(API_NODE.id);
  });

  it('cửa sổ project: việc của mình mở tại chỗ, việc của project khác gửi sang main', async () => {
    const own = makeEngine(undefined, [approval(WEB, WEB_NODE.id)]);
    const { user, unmount } = await open(own, project(WEB));
    await user.keyboard(KEYS);
    await settle();
    expect(focusMain).not.toHaveBeenCalled();
    expect(own.settings.current().ui.projectWindows?.[WEB]?.sessions?.openSessionId).toBe(WEB_NODE.id);
    unmount();
    const other = await open(makeEngine(undefined, [approval(API, API_NODE.id)]), project(WEB));
    await other.user.keyboard(KEYS);
    await waitFor(() => expect(focusMain.mock.calls).toEqual([[target(API, API_NODE.id)]]));
  });
});

describe('AC-16-23, R25: cửa sổ khác đổi cài đặt / project', () => {
  it('đổi ngôn ngữ và nhãn icon → cửa sổ này đổi theo; huỷ nghe khi đóng', async () => {
    const env = makeEngine();
    const { i18n, unmount } = await open(env, project(WEB));
    env.settings.handlers['settings.update']?.({ general: { language: 'ja', iconLabels: true } });
    act(() => onChanged.forEach((cb) => cb('settings')));
    await waitFor(() => expect(i18n.language).toBe('ja'), { timeout: 1000 });
    await waitFor(() => expect(icon('メインウィンドウ').querySelector('.shell-iconbar-label')).toBeTruthy());
    unmount();
    expect(onChanged).toHaveLength(0);
  });

  it('đổi dữ liệu project → cây đọc lại', async () => {
    const env = makeEngine();
    await open(env, { kind: 'main' });
    await screen.findByRole('treeitem', { name: /web-shop/ });
    env.engine.handle('session.tree', () => fakeTree({ projects: [{ project: { id: WEB, name: 'web-shop-2', path: 'D:\\x' }, roots: [] }] }));
    act(() => onChanged.forEach((cb) => cb('projects')));
    expect(await screen.findByRole('treeitem', { name: /web-shop-2/ })).toBeTruthy();
  });
});
