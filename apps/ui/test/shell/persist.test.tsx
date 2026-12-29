// @vitest-environment jsdom
// T-16-09: lưu / khôi phục bố cục `ui.*` (F16 R3, R4, R10, AC-16-07).
import {
  ApiFailure,
  AppSettingsSchema,
  apiError,
  type AppSettings,
  type SessionDetail,
  type SettingsPatch,
  settingsView,
} from '@aidev/contracts';
import { act, cleanup, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenExtra, useScreenLocation, useShell } from '../../src/shell/context.tsx';
import { initialShellState, shellReducer } from '../../src/shell/layout-state.ts';
import { SAVE_DEBOUNCE_MS } from '../../src/shell/PersistedShell.tsx';
import { fromSettingsScreen, stateFromSettings, toSettingsScreen, uiPatchFromState } from '../../src/shell/persist.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const S1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const P1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';

const DEFAULTS: AppSettings = AppSettingsSchema.parse({
  general: { language: 'vi', theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' },
  limits: { maxParallel: 2, maxPerProject: 2, providers: {} },
  budget: {
    chat: { tokens: 300_000, turns: 40, minutes: null },
    session: { tokens: 2_000_000, turns: 200, minutes: 240 },
    tree: { tokens: 20_000_000, turns: 2_000 },
  },
  agents: { roles: {} },
  security: { readScope: 'worktree', guards: [] },
  ui: {
    lastScreen: 'sessions',
    selectedProjectId: null,
    sidebar: {},
    collapsedProjects: [],
    sessions: { view: 'empty', openSessionId: null },
    projects: { projectId: null, tab: 'overview' },
    settings: { category: 'general' },
    lastWorkflow: {},
    workflows: { projectId: null, workflow: null },
    memory: { projectId: null },
    audit: { projectId: null },
  },
});

const session = (id: string): SessionDetail => ({
  id,
  seq: 1,
  title: 'Hỏi về cấu trúc repo',
  projectId: null,
  parentId: null,
  workflow: { id: 'chat', title: 'Chat', source: 'built-in', hash: 'a'.repeat(64) },
  request: null,
  params: {},
  state: 'waiting',
  stateReason: null,
  waitingFor: 'input',
  queueReason: null,
  resumable: false,
  currentStepId: 'chat',
  iteration: 1,
  budget: { tokens: 300_000, turns: 40, minutes: null },
  usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  agent: null,
  isolationLevel: 'A',
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 2,
  endedAt: null,
});

/** Engine giả có kho cài đặt + kho session (xoá được). */
function engineWithStore() {
  let settings = structuredClone(DEFAULTS);
  const sessions = new Set([S1]);
  const updates: SettingsPatch[] = [];
  const engine: FakeEngine = createFakeEngine();
  engine.handle('settings.get', () => settingsView(settings));
  engine.handle('settings.update', (patch) => {
    updates.push(patch);
    settings = AppSettingsSchema.parse({
      ...settings,
      ui: { ...settings.ui, ...patch.ui },
      general: { ...settings.general, ...patch.general },
    });
    return settings;
  });
  engine.handle('session.get', ({ sessionId }) => {
    if (!sessions.has(sessionId)) throw new ApiFailure(apiError('not_found', 'session'));
    return session(sessionId);
  });
  engine.handle('projects.list', () => ({ items: [] }));
  return { engine, updates, sessions, settings: () => settings };
}

/** Màn Sessions thử: hiện session đang mở, có nút mở S1. */
function SessionsProbe() {
  const [loc, setLoc] = useScreenLocation();
  const shell = useShell();
  const [tabs, setTab] = useScreenExtra('projects');
  return (
    <section>
      <output aria-label="open-session">{loc ?? 'empty'}</output>
      <button type="button" onClick={() => setLoc(S1)}>
        open-S1
      </button>
      <button type="button" onClick={() => shell.toggleSidebar()}>
        toggle
      </button>
      <output aria-label="projects-tab">{tabs.tab ?? 'none'}</output>
      <button type="button" onClick={() => setTab({ tab: 'agent' })}>
        tab-agent
      </button>
    </section>
  );
}

async function withSessionsProbe(run: () => Promise<void>): Promise<void> {
  const def = getScreen('sessions');
  const original = def.component;
  (def as { component: unknown }).component = SessionsProbe;
  try {
    await run();
  } finally {
    (def as { component: unknown }).component = original;
  }
}

const waitSave = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));

describe('persist: ánh xạ khung ↔ ui.*', () => {
  it('needsYou ↔ needs-you; màn khác giữ tên', () => {
    expect(toSettingsScreen('needsYou')).toBe('needs-you');
    expect(fromSettingsScreen('needs-you')).toBe('needsYou');
    expect(toSettingsScreen('audit')).toBe('audit');
  });

  it('F17: đã lưu màn Bảng việc mà bản này chưa có → về màn mặc định, bỏ sidebar của màn đó', () => {
    const back = stateFromSettings({ ...DEFAULTS.ui, lastScreen: 'board', sidebar: { board: { width: 300, hidden: true }, audit: { width: 320, hidden: false } } });
    expect(back.active).toBe('sessions');
    expect(back.sidebar).toEqual({ audit: { width: 320, hidden: false } });
  });

  it('khứ hồi: màn cuối, project đang chọn, sidebar theo màn, vị trí từng màn; giữ phần của màn khác', () => {
    let s = initialShellState();
    s = shellReducer(s, { type: 'navigate', screen: 'sessions', objectId: S1 });
    s = shellReducer(s, { type: 'navigate', screen: 'settings', objectId: 'jev' });
    s = shellReducer(s, { type: 'setSidebarWidth', screen: 'settings', width: 320 });
    s = shellReducer(s, { type: 'toggleSidebar', screen: 'projects', hidden: true });
    s = shellReducer(s, { type: 'navigate', screen: 'needsYou' });
    s = shellReducer(s, { type: 'selectProject', projectId: P1 });
    s = shellReducer(s, { type: 'setExtra', patch: { projects: { tab: 'agent' } } });
    const patch = uiPatchFromState(s);
    expect(patch).toEqual({
      lastScreen: 'needs-you',
      selectedProjectId: P1,
      sidebar: { settings: { width: 320, hidden: false }, projects: { width: 280, hidden: true } },
      sessions: { view: 'session', openSessionId: S1 },
      projects: { projectId: null, tab: 'agent' },
      settings: { category: 'jev' },
      workflows: { projectId: null, workflow: null },
      memory: { projectId: null },
      audit: { projectId: null },
    });
    const back = stateFromSettings({ ...DEFAULTS.ui, ...patch });
    expect(back.active).toBe('needsYou');
    expect(back.selectedProjectId).toBe(P1);
    expect(back.locations).toMatchObject({ sessions: S1, settings: 'jev' });
    expect(back.sidebar.projects).toEqual({ width: 280, hidden: true });
    expect(back.extras).toEqual({ sessions: { view: 'session' }, projects: { tab: 'agent' }, workflows: { projectId: null, workflow: null }, memory: { projectId: null }, audit: { projectId: null } });
  });

  it('sessions.view khớp session đang mở; chats giữ nguyên; setExtra không đổi gì thì giữ state', () => {
    const chats = shellReducer(initialShellState(), { type: 'setExtra', patch: { sessions: { view: 'chats' } } });
    expect(uiPatchFromState(chats).sessions).toEqual({ view: 'chats', openSessionId: null });
    expect(shellReducer(chats, { type: 'setExtra', patch: { sessions: { view: 'chats' } } })).toBe(chats);
    const stale = initialShellState('sessions', { extras: { sessions: { view: 'session' } } });
    expect(uiPatchFromState(stale).sessions).toEqual({ view: 'empty', openSessionId: null });
    const opened = shellReducer(initialShellState('sessions', { extras: { sessions: { view: 'empty' } } }), { type: 'navigate', screen: 'sessions', objectId: S1 });
    expect(uiPatchFromState(opened).sessions).toEqual({ view: 'session', openSessionId: S1 });
  });
});

describe('AC-16-07: đóng app khi đang mở session X → mở lại thấy X', () => {
  it('lưu qua settings.update, mở lại khôi phục X; X đã xoá → trang trống, không lỗi', async () => {
    const store = engineWithStore();
    await withSessionsProbe(async () => {
      await renderShellApp('vi', { engine: store.engine });
      const user = userEvent.setup();
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe('empty');
      await waitSave();
      // Khôi phục xong mà chưa đổi gì → không ghi.
      expect(store.updates).toHaveLength(0);

      await user.click(screen.getByRole('button', { name: 'open-S1' }));
      await user.click(screen.getByRole('button', { name: 'toggle' }));
      await waitSave();
      expect(store.settings().ui.sessions).toEqual({ view: 'session', openSessionId: S1 });
      expect(store.settings().ui.sidebar.sessions).toEqual({ width: 280, hidden: true });
      expect(store.settings().ui.collapsedProjects).toEqual([]);
      cleanup();

      // Mở lại app: đúng màn, đúng session, sidebar vẫn ẩn.
      await renderShellApp('vi', { engine: store.engine });
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(S1);
      expect(screen.queryByRole('complementary')).toBeNull();
      cleanup();

      // Session X bị xoá khỏi DB → trang trống.
      store.sessions.delete(S1);
      await renderShellApp('vi', { engine: store.engine });
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe('empty');
    });
  });

  it('R3: useScreenExtra — khung là nơi duy nhất ghi ui.projects, gộp tab với project đang mở', async () => {
    const store = engineWithStore();
    await store.engine.call('settings.update', { ui: { projects: { projectId: P1, tab: 'overview' } } });
    // Không đọc được danh sách project → khung giữ nguyên P1.
    store.engine.handle('projects.list', () => {
      throw new ApiFailure(apiError('internal', 'projects'));
    });
    await withSessionsProbe(async () => {
      await renderShellApp('vi', { engine: store.engine });
      expect(screen.getByRole('status', { name: 'projects-tab' }).textContent).toBe('overview');
      await userEvent.setup().click(screen.getByRole('button', { name: 'tab-agent' }));
      expect(screen.getByRole('status', { name: 'projects-tab' }).textContent).toBe('agent');
      await waitSave();
      expect(store.settings().ui.projects).toEqual({ projectId: P1, tab: 'agent' });
    });
  });

  it('R10: mở lại về đúng màn; project đã gỡ thì bỏ chọn; engine chưa có settings → mặc định', async () => {
    const store = engineWithStore();
    await store.engine.call('settings.update', { ui: { lastScreen: 'audit', selectedProjectId: P1 } });
    await renderShellApp('vi', { engine: store.engine });
    expect(screen.getByRole('button', { name: 'Audit' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('contentinfo').textContent).toContain('Chưa chọn project');
    cleanup();

    await renderShellApp('vi', { engine: createFakeEngine() });
    expect(screen.getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page');
  });

  it('F16 R2: tuỳ chọn "Hiện nhãn dưới icon" từ settings', async () => {
    const store = engineWithStore();
    await store.engine.call('settings.update', { general: { iconLabels: true } });
    await renderShellApp('vi', { engine: store.engine });
    const nav = screen.getByRole('navigation');
    expect(nav.querySelectorAll('.shell-iconbar-label')).toHaveLength(7);
  });
});
