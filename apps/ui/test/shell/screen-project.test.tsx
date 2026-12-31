// @vitest-environment jsdom
// T-16-19: project riêng của màn (F16 R5, AC-16-03 phần khung) với một màn giả gắn vào Workflows / Memory / Audit thật.
import { ApiFailure, apiError, type AppSettings } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../../src/screens/projects/fake.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { createFakeSettings, defaultFakeSettings } from '../../src/screens/settings/fake.ts';
import { useShell } from '../../src/shell/context.tsx';
import { PROJECT_SCREENS } from '../../src/shell/layout-state.ts';
import { SAVE_DEBOUNCE_MS } from '../../src/shell/PersistedShell.tsx';
import { NoProjectGate } from '../../src/shell/screen-project/NoProjectGate.tsx';
import { ScreenProjectSwitcher } from '../../src/shell/screen-project/ScreenProjectSwitcher.tsx';
import { useScreenProject } from '../../src/shell/screen-project/useScreenProject.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const GONE = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D9';

/** Màn giả: project của màn, ô đổi, và nút đổi project đang chọn như bấm trong cây session. */
function Probe() {
  const { projectId, followsSelected } = useScreenProject();
  const { selectProject } = useShell();
  return (
    <NoProjectGate>
      <ScreenProjectSwitcher />
      <output aria-label="project">{`${projectId ?? 'none'}|${followsSelected ? 'follow' : 'own'}`}</output>
      <button type="button" onClick={() => selectProject(API)}>
        select-api
      </button>
    </NoProjectGate>
  );
}

const originals = PROJECT_SCREENS.map((s) => [getScreen(s), getScreen(s).component] as const);
beforeAll(installDomStubs);
beforeEach(() => originals.forEach(([def]) => ((def as { component: unknown }).component = Probe)));
afterEach(() => {
  cleanup();
  originals.forEach(([def, component]) => ((def as { component: unknown }).component = component));
});

const waitSave = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));

async function open(ui: Partial<AppSettings['ui']> = {}, { projects = defaultFakeProjects(), over = {} as FakeHandlers } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'memory', selectedProjectId: WEB, ...ui } });
  const store = createFakeProjects(projects);
  const engine = createFakeEngine({ handlers: { ...store.handlers, ...settings.handlers, ...over } });
  await renderShellApp('vi', { engine });
  const shown = () => screen.getByRole('status', { name: 'project' }).textContent;
  return {
    engine,
    store,
    user: userEvent.setup(),
    ui: () => settings.current().ui,
    shown,
    /** Chọn trong ô đổi project, sau khi danh sách project đã về. */
    pick: async (name: string) => {
      const combo = screen.getByRole('combobox', { name: 'Project của màn này' });
      await userEvent.selectOptions(combo, await within(combo).findByRole('option', { name }));
    },
    combo: () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project của màn này' }),
    bar: () => screen.getByRole('contentinfo').textContent,
  };
}

describe('project riêng của màn (T-16-19)', () => {
  it('AC-16-03 (khung): mặc định theo project đang chọn; đổi ở màn không đổi project đang chọn, thanh trạng thái; lưu ui.memory.projectId', async () => {
    const t = await open();
    await waitFor(() => expect(t.bar()).toContain('web-shop'));
    expect(t.shown()).toBe(`${WEB}|follow`);
    expect([...t.combo().options].map((o) => o.text)).toEqual(['Theo app (web-shop)', 'web-shop', 'api']);
    expect(t.combo().title).toBe('Theo project đang chọn (web-shop)');
    await t.pick('api');
    expect(t.shown()).toBe(`${API}|own`);
    expect(t.combo().value).toBe(API);
    expect(t.combo().title).toBe('api');
    expect(t.bar()).toContain('web-shop');
    expect(t.bar()).not.toContain('api');
    await waitSave();
    expect(t.ui()).toMatchObject({ selectedProjectId: WEB, memory: { projectId: API }, audit: { projectId: null }, workflows: { projectId: null } });
    await t.pick('Theo app (web-shop)');
    expect(t.shown()).toBe(`${WEB}|follow`);
    await waitSave();
    expect(t.ui().memory).toEqual({ projectId: null });
  });

  it('T-17-18: ở màn Bảng việc thanh trạng thái hiện project của bảng, cả khi chưa chọn project; sang màn khác thì về project đang chọn', async () => {
    const t = await open({ lastScreen: 'board', selectedProjectId: null });
    await waitFor(() => expect(t.bar()).toContain('Chưa chọn project'));
    await t.pick('api');
    expect(t.bar()).toContain('api · ');
    expect(t.bar()).not.toContain('Chưa chọn project');
    await waitSave();
    expect(t.ui()).toMatchObject({ selectedProjectId: null, lastScreen: 'board', board: { projectId: API } });
    await t.user.click(screen.getByRole('button', { name: 'Memory' }));
    expect(t.bar()).toContain('Chưa chọn project');
  });

  it('AC-17-35: mở lại app thì màn Bảng việc giữ project đã chọn riêng', async () => {
    const t = await open({ lastScreen: 'board', board: { projectId: API } });
    expect(t.shown()).toBe(`${API}|own`);
    await waitFor(() => expect(t.bar()).toContain('api · '));
  });

  it('F16 R5: đổi project đang chọn → màn đang theo thì đổi theo, màn đã chọn riêng thì giữ; mỗi màn một lựa chọn', async () => {
    const t = await open({ audit: { projectId: WEB } });
    await t.user.click(screen.getByRole('button', { name: 'select-api' }));
    expect(t.shown()).toBe(`${API}|follow`);
    await t.user.click(screen.getByRole('button', { name: 'Audit' }));
    expect(t.shown()).toBe(`${WEB}|own`);
  });

  it('F16 R4, R10: mở lại app → giữ project riêng của màn; workflow đang xem không mất khi đổi project', async () => {
    const workflow = { source: 'built-in' as const, id: 'chat' };
    const t = await open({ lastScreen: 'workflows', workflows: { projectId: API, workflow } });
    expect(t.shown()).toBe(`${API}|own`);
    await t.pick('web-shop');
    await waitSave();
    expect(t.ui().workflows).toEqual({ projectId: WEB, workflow });
  });

  it('F12 R4: project riêng đã gỡ → về theo project đang chọn, cả khi mở lại app lẫn khi gỡ lúc đang mở', async () => {
    const t = await open({ memory: { projectId: GONE } });
    expect(t.shown()).toBe(`${WEB}|follow`);
    await t.user.click(screen.getByRole('button', { name: 'select-api' }));
    await waitSave();
    expect(t.ui()).toMatchObject({ selectedProjectId: API, memory: { projectId: null } });
    await t.pick('api');
    await waitSave();
    expect(t.ui().memory).toEqual({ projectId: API });
    cleanup();
    const later = await open({ memory: { projectId: API } });
    await waitFor(() => expect(later.combo().options).toHaveLength(3));
    await later.user.click(screen.getByRole('button', { name: 'Projects' }));
    await later.user.click(await screen.findByRole('button', { name: /^api/ }));
    await later.user.click(await screen.findByRole('button', { name: 'Gỡ khỏi app' }));
    await later.user.click(await screen.findByRole('button', { name: 'Gỡ' }));
    await later.user.click(screen.getByRole('button', { name: 'Memory' }));
    await waitFor(() => expect(later.shown()).toBe(`${WEB}|follow`));
    expect([...later.combo().options].map((o) => o.text)).not.toContain('api');
  });

  it('F16 R5: không đọc được danh sách project → giữ project đã lưu, không báo "chưa có project"', async () => {
    const fail = () => {
      throw new ApiFailure(apiError('internal', 'x'));
    };
    const t = await open({ memory: { projectId: API } }, { over: { 'projects.list': fail } });
    expect(t.shown()).toBe(`${API}|own`);
    expect(screen.queryByText(/Chưa có project nào/)).toBeNull();
  });

  it('F16 R5: có project nhưng chưa chọn project nào → màn vẫn mở, ô đổi ghi "chưa chọn"', async () => {
    const t = await open({ selectedProjectId: null });
    expect(t.shown()).toBe('none|follow');
    expect(t.combo().selectedOptions[0]?.text).toBe('Theo app (chưa chọn)');
  });

  it('F16 R5: chưa có project → trang trống có nút "Thêm project"; thêm xong → thành project đang chọn, màn mở theo nó', async () => {
    const t = await open({ selectedProjectId: null }, { projects: [] });
    expect(await screen.findByText('Chưa có project nào. Thêm một project để dùng màn này.')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    await t.user.click(screen.getByRole('button', { name: 'Thêm project' }));
    const dialog = within(await screen.findByRole('dialog'));
    await t.user.type(dialog.getByRole('textbox'), 'D:\\repos\\moi');
    await t.user.click(dialog.getByRole('button', { name: 'Thêm' }));
    // Đã đăng ký (danh sách không còn rỗng) nhưng còn bước xem / tin cậy → hộp thoại vẫn mở.
    await waitFor(() => expect(t.store.list()).toHaveLength(1));
    await t.user.click(await dialog.findByRole('button', { name: 'Để sau' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(t.shown()).toBe(`${t.store.list()[0]?.id}|follow`));
    await waitFor(() => expect(t.bar()).toContain('moi'));
  });
});
