// @vitest-environment jsdom
// T-05-04: màn Workflows chỉ đọc (F05 R1, AC-05-15 phần UI) trong khung F16 thật với engine giả.
import { ApiFailure, apiError, type AppSettings, type WorkflowSummary } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../test/shell/helpers.tsx';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW } from '../../dialogs/new-session/fake.ts';
import { createFakeEngine, type FakeHandlers } from '../../dev/fake-engine.ts';
import { SAVE_DEBOUNCE_MS } from '../../shell/PersistedShell.tsx';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../settings/fake.ts';
import { FAKE_TEAM_IMPLEMENT, createFakeWorkflows, mergeFakeLayers, type FakeWorkflowsOptions } from './fake.ts';
import { counterpart, groupBySource } from './model.ts';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const PROJECT_ROWS = [FAKE_FIX_TICKET_WORKFLOW, FAKE_TEAM_IMPLEMENT];

beforeAll(installDomStubs);
afterEach(cleanup);

interface OpenOpts {
  ui?: Partial<AppSettings['ui']>;
  lng?: 'vi' | 'ja';
  workflows?: FakeWorkflowsOptions;
  projects?: ReturnType<typeof defaultFakeProjects>;
  over?: FakeHandlers;
}

async function open({ ui = {}, lng = 'vi', workflows = { project: (id) => (id === WEB ? PROJECT_ROWS : []) }, projects = defaultFakeProjects(), over = {} }: OpenOpts = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: WEB, ...ui } });
  const engine = createFakeEngine({ handlers: { ...createFakeProjects(projects).handlers, ...settings.handlers, ...createFakeWorkflows(workflows).handlers, ...over } });
  await renderShellApp(lng, { engine });
  return {
    engine,
    user: userEvent.setup(),
    ui: () => settings.current().ui,
    calls: () => engine.calls.filter((c) => c.name === 'workflow.list').map((c) => c.input),
  };
}

const group = (name: string) => screen.findByRole('region', { name }, { timeout: 3000 });
const rows = (g: HTMLElement) => within(g).getAllByRole('button').map((b) => b.textContent);
const waitSave = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));

describe('Danh sách theo nguồn (F05 R1)', () => {
  it('AC-05-15 (UI): nhóm built-in và project:<tên>; mỗi dòng tiêu đề, id, mô tả, số bước; đọc kèm dòng bị che', async () => {
    const t = await open();
    const builtIn = await group('built-in');
    const project = await group('project:web-shop');
    expect(rows(builtIn)).toEqual([
      'Chatchat · 1 bướcHỏi đáp về code, chỉ đọc',
      expect.stringContaining('Thực hiện một thay đổighi đè'),
    ]);
    const team = within(project).getByRole('button', { name: /Thực hiện \(bản nhóm\)/ });
    expect(team.textContent).toContain('implement · 6 bước');
    expect(within(project).getByRole('button', { name: /fix-ticket/ }).textContent).toContain('Workflow test có tham số');
    expect(t.calls()).toContainEqual({ projectId: WEB, includeShadowed: true });
    // Chỉ đọc (AC-05-15): không có nút Lưu / Nhân bản / Dry-run.
    for (const name of [/Lưu/, /Nhân bản/, /Dry-run/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('AC-05-08 (UI): cặp trùng id → cả hai dòng có nhãn "ghi đè" kèm cảnh báo nói dòng nào được dùng', async () => {
    await open();
    const shadowed = within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ });
    expect(shadowed.textContent).toContain('ghi đè');
    expect(shadowed.textContent).toContain('⚠ Không dùng: bản project:web-shop cùng id được dùng thay.');
    expect(shadowed.getAttribute('data-shadowed')).toBe('true');
    const used = within(await group('project:web-shop')).getByRole('button', { name: /bản nhóm/ });
    expect(used.textContent).toContain('⚠ Dùng thay bản built-in cùng id.');
    expect(used.getAttribute('data-shadowed')).toBeNull();
    // Không trùng → không nhãn.
    expect(within(await group('built-in')).getByRole('button', { name: /^Chat/ }).textContent).not.toContain('ghi đè');
  });

  it('Owner chốt 2026-12-22: chưa có project nào → vẫn hiện built-in, không trang trống, không nhóm project', async () => {
    const t = await open({ projects: [], ui: { selectedProjectId: null } });
    expect(rows(await group('built-in'))).toHaveLength(2);
    expect(screen.queryByText(/Chưa có project nào/)).toBeNull();
    expect(screen.queryByRole('region', { name: /^project:/ })).toBeNull();
    expect(t.calls()).toEqual([{ includeShadowed: true }]);
  });

  it('lỗi đọc project chỉ báo ở nhóm project; built-in vẫn hiện; Thử lại đọc lại', async () => {
    const failing = new Set([WEB]);
    const t = await open({ workflows: { project: () => PROJECT_ROWS, failing } });
    const project = await group('project:web-shop');
    expect(within(project).getByRole('alert').textContent).toContain('Không đọc được workflow của project (internal).');
    const builtIn = await group('built-in');
    expect(rows(builtIn)).toHaveLength(2);
    // Đọc lại không kèm project: không còn cặp ghi đè.
    expect(within(builtIn).queryByText('ghi đè')).toBeNull();
    failing.clear();
    await t.user.click(within(project).getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'project:web-shop' })).getAllByRole('button')).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('project không có workflow riêng → nhóm project nói rõ; lỗi cả danh sách → báo lỗi chung, Thử lại', async () => {
    await open({ ui: { workflows: { projectId: API, workflow: null } } });
    expect(within(await group('project:api')).getByText('Project này chưa có workflow riêng.')).toBeTruthy();
    cleanup();
    let fail = true;
    const list = createFakeWorkflows().handlers['workflow.list'];
    const t = await open({
      ui: { selectedProjectId: null },
      over: {
        'workflow.list': (input) => {
          if (fail) throw new ApiFailure(apiError('internal', 'x'));
          return list(input);
        },
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain('Không đọc được danh sách workflow (internal).');
    fail = false;
    await t.user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await group('built-in');
  });
});

describe('Chọn workflow, project của màn (F16 R4, R5)', () => {
  it('chưa chọn → "Chọn một workflow để xem trước"; chọn → khung chính hiện workflow, lưu ui.workflows.workflow', async () => {
    const t = await open();
    expect(await screen.findByText('Chọn một workflow để xem trước')).toBeTruthy();
    const row = within(await group('project:web-shop')).getByRole('button', { name: /bản nhóm/ });
    await t.user.click(row);
    expect(row.getAttribute('aria-current')).toBe('true');
    const main = screen.getByRole('article', { name: 'Thực hiện (bản nhóm)' });
    expect(main.textContent).toContain('implement · project:web-shop · 6 bước');
    expect(screen.queryByText('Chọn một workflow để xem trước')).toBeNull();
    await waitSave();
    expect(t.ui().workflows).toEqual({ projectId: null, workflow: { source: 'project', id: 'implement' } });
  });

  it('F16 R4: mở lại → giữ workflow đang xem (đúng nguồn, kể cả dòng bị che); không còn trong danh sách → về gợi ý chọn', async () => {
    await open({ ui: { workflows: { projectId: null, workflow: { source: 'built-in', id: 'implement' } } } });
    const shadowed = within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ });
    expect(shadowed.getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('article', { name: 'Thực hiện một thay đổi' })).toBeTruthy();
    cleanup();
    await open({ ui: { workflows: { projectId: null, workflow: { source: 'project', id: 'khong-co' } } } });
    await group('built-in');
    expect(screen.getByText('Chọn một workflow để xem trước')).toBeTruthy();
  });

  it('F16 R5: đổi project của màn → đọc theo project mới, project đang chọn không đổi', async () => {
    const t = await open();
    await group('project:web-shop');
    const combo = screen.getByRole('combobox', { name: 'Project của màn này' });
    await t.user.selectOptions(combo, await within(combo).findByRole('option', { name: 'api' }));
    await group('project:api');
    expect(t.calls()).toContainEqual({ projectId: API, includeShadowed: true });
    await waitSave();
    expect(t.ui()).toMatchObject({ selectedProjectId: WEB, workflows: { projectId: API } });
  });

  it('JA: nhóm, số bước, nhãn ghi đè, gợi ý chọn', async () => {
    await open({ lng: 'ja' });
    const builtIn = await group('組み込み');
    const shadowed = within(builtIn).getByRole('button', { name: /Thực hiện một thay đổi/ });
    expect(shadowed.textContent).toContain('上書き');
    expect(shadowed.textContent).toContain('使われません：同じ ID のプロジェクト:web-shop版が優先されます。');
    expect(within(await group('プロジェクト:web-shop')).getByRole('button', { name: /bản nhóm/ }).textContent).toContain('6 ステップ');
    expect(screen.getByText('プレビューするワークフローを選択してください')).toBeTruthy();
  });
});

describe('model / engine giả', () => {
  it('groupBySource theo thứ tự nạp, bỏ nhóm rỗng; counterpart trả nguồn của dòng kia', () => {
    const items = mergeFakeLayers([FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, FAKE_TEAM_IMPLEMENT]);
    expect(groupBySource([...items].reverse()).map((g) => g.source)).toEqual(['built-in', 'project']);
    const [chat, builtIn, team] = items as [WorkflowSummary, WorkflowSummary, WorkflowSummary];
    expect([chat.overridden, builtIn.effective, team.effective]).toEqual([false, false, true]);
    expect(counterpart(builtIn, items)).toBe('project');
    expect(counterpart(team, items)).toBe('built-in');
    expect(counterpart(chat, items)).toBeNull();
  });

  it('includeShadowed vắng → chỉ dòng có hiệu lực (hộp thoại Session mới không đổi)', () => {
    const list = createFakeWorkflows({ project: () => PROJECT_ROWS }).handlers['workflow.list'];
    expect(list({ projectId: WEB }).items.map((w) => `${w.source}:${w.id}`)).toEqual(['built-in:chat', 'project:fix-ticket', 'project:implement']);
  });
});
