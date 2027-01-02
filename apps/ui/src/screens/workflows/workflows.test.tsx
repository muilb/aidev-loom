// @vitest-environment jsdom
// T-05-04, T-05-05: danh sách và xem trước của màn Workflows (F05 R1, R5; AC-05-09) trong khung F16 thật với engine giả. Phần soạn:
// `editor/editor.test.tsx` (T-05-28).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiFailure, apiError, type ApiOutput, type AppSettings, type WorkflowSkipped, type WorkflowSummary } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../test/shell/helpers.tsx';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW } from '../../dialogs/new-session/fake.ts';
import { createFakeEngine, type FakeHandlers } from '../../dev/fake-engine.ts';
import { SAVE_DEBOUNCE_MS } from '../../shell/PersistedShell.tsx';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../settings/fake.ts';
import { FAKE_BUILT_IN_IMPLEMENT, FAKE_SKIPPED, FAKE_STEPS, FAKE_TEAM_IMPLEMENT, createFakeWorkflows, mergeFakeLayers, type FakeWorkflowsOptions } from './fake.ts';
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
    previews: () => engine.calls.filter((c) => c.name === 'workflow.preview').map((c) => c.input),
  };
}

const group = (name: string) => screen.findByRole('region', { name }, { timeout: 3000 });
const rows = (g: HTMLElement) => within(g).getAllByRole('button').map((b) => b.textContent);
const waitSave = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));

describe('Danh sách theo nguồn (F05 R1)', () => {
  it('F05 R1: nhóm built-in và project:<tên>; mỗi dòng tiêu đề, id, mô tả, số bước; đọc kèm dòng bị che', async () => {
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
    // Chưa mở workflow nào thì chưa có nút của màn soạn.
    for (const name of [/Lưu/, /Nhân bản/, /Xoá/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('AC-05-08 (UI): cặp trùng id → cả hai dòng có nhãn "ghi đè" kèm cảnh báo nói session mới chạy bản nào', async () => {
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

describe('File workflow của project bị bỏ qua (02 §3.9b, Owner chốt 2026-12-22)', () => {
  const skipped = (files: WorkflowSkipped[], project: WorkflowSummary[] = PROJECT_ROWS): OpenOpts => ({ workflows: { project: (id) => (id === WEB ? project : []), skipped: (id) => (id === WEB ? files : []) } });
  const lines = (toggle: HTMLElement) => within(document.getElementById(toggle.getAttribute('aria-controls') ?? '') as HTMLElement).getAllByRole('listitem').map((li) => li.textContent);

  it('F05 R1: một dòng cảnh báo ở nhóm project; mở bằng bàn phím → tên file và lý do theo mã; message của engine chỉ hiện với invalid', async () => {
    const t = await open(skipped(FAKE_SKIPPED));
    const project = await group('project:web-shop');
    const toggle = within(project).getByRole('button', { name: '4 file workflow bị bỏ qua' });
    expect(toggle.textContent).toContain('⚠');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(project).queryByText(/ban-sao/)).toBeNull();
    toggle.focus();
    await t.user.keyboard('{Enter}');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(lines(toggle)).toEqual([
      'ban-sao.yaml Trùng id với một file khác của project; file kia được dùng.',
      'kiem-tra-truoc-khi-phat-hanh-ban-chinh-thuc-cho-khach-hang.yaml Nội dung không hợp lệ.steps.0.with.prompt: Invalid input: expected string, received undefined',
      'release-v2.yaml Cần aidev hỗ trợ workflow@2.',
      'tat-ca.yaml File lớn hơn 64 KB.',
    ]);
    await t.user.keyboard('{Enter}');
    expect(within(project).queryByText(/ban-sao/)).toBeNull();
    // Dòng workflow của project vẫn đủ; nhóm built-in không có cảnh báo.
    expect(within(project).getByRole('button', { name: /fix-ticket/ })).toBeTruthy();
    expect(within(await group('built-in')).queryByText(/bị bỏ qua/)).toBeNull();
  });

  it('AC-05-36, T-05-59: hai file cùng tên khác đuôi và phần quá 500 workflow → nói rõ lý do', async () => {
    const t = await open(skipped([
      { file: '.aidev/workflows/a.yml', reason: 'yml_extension', message: 'x' },
      { file: '.aidev/workflows/z.yaml', reason: 'over_limit', message: 'x' },
    ]));
    const toggle = within(await group('project:web-shop')).getByRole('button', { name: '2 file workflow bị bỏ qua' });
    await t.user.click(toggle);
    expect(lines(toggle)).toEqual(['a.yml Trùng tên với a.yaml. App đang dùng a.yaml.', 'z.yaml Nằm ngoài 500 workflow đầu nên không có trong danh sách.']);
  });

  it('F05 R1: project chỉ có file hỏng → vẫn cảnh báo, không nói là chưa có workflow riêng; [] hoặc vắng → không cảnh báo', async () => {
    await open(skipped(FAKE_SKIPPED.slice(0, 1), []));
    const project = await group('project:web-shop');
    expect(within(project).getByRole('button', { name: '1 file workflow bị bỏ qua' })).toBeTruthy();
    expect(within(project).queryByText('Project này chưa có workflow riêng.')).toBeNull();
    cleanup();
    await open(skipped([], []));
    expect(within(await group('project:web-shop')).getByText('Project này chưa có workflow riêng.')).toBeTruthy();
    expect(screen.queryByText(/bị bỏ qua/)).toBeNull();
    cleanup();
    await open({ over: { 'workflow.list': () => ({ items: mergeFakeLayers([FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW]) }) } });
    expect(within(await group('project:web-shop')).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText(/bị bỏ qua/)).toBeNull();
  });

  it('F16 R5: đổi project của màn → cảnh báo theo project mới, danh sách đang mở đóng lại', async () => {
    const t = await open({ workflows: { skipped: (id) => FAKE_SKIPPED.slice(0, id === WEB ? 2 : 3) } });
    await t.user.click(await within(await group('project:web-shop')).findByRole('button', { name: '2 file workflow bị bỏ qua' }));
    const combo = screen.getByRole('combobox', { name: 'Project của màn này' });
    await t.user.selectOptions(combo, await within(combo).findByRole('option', { name: 'api' }));
    const toggle = await within(await group('project:api')).findByRole('button', { name: '3 file workflow bị bỏ qua' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Về lại project đã đọc (có sẵn trong cache, không qua "Đang tải…").
    await t.user.click(toggle);
    await t.user.selectOptions(combo, 'web-shop');
    expect(within(await group('project:web-shop')).getByRole('button', { name: '2 file workflow bị bỏ qua' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('đọc lại project bị lỗi khi cache còn file bị bỏ qua → chỉ báo lỗi, không giữ cảnh báo cũ', async () => {
    const list = createFakeWorkflows({ project: () => PROJECT_ROWS, skipped: () => FAKE_SKIPPED }).handlers['workflow.list'];
    let fail = false;
    const t = await open({
      ui: { projects: { projectId: WEB, tab: 'workflows' } },
      over: {
        'workflow.list': (input) => {
          if (fail && input.projectId !== undefined) throw new ApiFailure(apiError('internal', 'x'));
          return list(input);
        },
      },
    });
    await within(await group('project:web-shop')).findByRole('button', { name: /bị bỏ qua/ });
    fail = true;
    await t.user.keyboard('{Control>}3{/Control}'); // Tab Workflows của project đọc lại cùng cache.
    await waitFor(() => expect(screen.getAllByText(/Không đọc được workflow của project/).length).toBeGreaterThan(1), { timeout: 3000 });
    expect(screen.queryByText(/bị bỏ qua/)).toBeNull();
  });

  it('tên file, message là chữ của repo: hiện như dữ liệu, ký tự vô hình thành dạng thấy được; hai file cùng tên sau khi cắt vẫn đủ hai dòng', async () => {
    const evil: WorkflowSkipped = { file: '.aidev/workflows/<b>a</b>\u202egnp.yaml', reason: 'invalid', message: '<img src=x>\u200b' };
    const t = await open(skipped([evil, evil, { ...evil, file: 'khac/x.yaml', message: '' }]));
    const toggle = within(await group('project:web-shop')).getByRole('button', { name: '3 file workflow bị bỏ qua' });
    await t.user.click(toggle);
    const line = '<b>a</b>⟨U+202E⟩gnp.yaml Nội dung không hợp lệ.<img src=x>⟨U+200B⟩';
    expect(lines(toggle)).toEqual([line, line, 'khac/x.yaml Nội dung không hợp lệ.']);
    expect(toggle.parentElement?.querySelector('b, img')).toBeNull();
    expect(toggle.parentElement?.querySelectorAll('bdi')).toHaveLength(5);
  });

  it('JA: dòng cảnh báo và từng lý do; tên file dài xuống dòng, không cắt', async () => {
    const t = await open({ ...skipped(FAKE_SKIPPED), lng: 'ja' });
    const toggle = within(await group('プロジェクト:web-shop')).getByRole('button', { name: '4 件のワークフローファイルがスキップされました' });
    await t.user.click(toggle);
    const [dup, invalid, major, large] = lines(toggle);
    expect(dup).toContain('ID が重複しているため');
    expect(invalid).toContain('内容が正しくありません。');
    expect(major).toBe('release-v2.yaml workflow@2 に対応した aidev が必要です。');
    expect(large).toContain('64 KB を超えています');
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../workflows.css'), 'utf8');
    expect(css).toMatch(/\.wf-skipped \{[^}]*overflow-wrap: anywhere/);
    expect(css).not.toMatch(/text-overflow|line-clamp/);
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
    const project = await group('プロジェクト:web-shop');
    const team = within(project).getByRole('button', { name: /bản nhóm/ }).textContent;
    expect(team).toContain('6 ステップ');
    expect(team).toContain('同じ ID の組み込み版の代わりに使われます。');
    expect(screen.getByText('プレビューするワークフローを選択してください')).toBeTruthy();
  });
});

/** Mở màn với workflow đã chọn sẵn (khung nhớ, F16 R4). */
const openOn = (source: 'built-in' | 'project', id: string, o: OpenOpts = {}) => open({ ...o, ui: { workflows: { projectId: null, workflow: { source, id } }, ...o.ui } });
const stepList = (name = 'Các bước') => screen.findByRole('table', { name }, { timeout: 3000 });
function stepOf(list: HTMLElement, id: string): HTMLElement {
  const el = list.querySelector<HTMLElement>(`[data-step="${id}"]`);
  if (!el) throw new Error(`không có bước ${id}`);
  return el;
}
const stepIds = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('tbody tr')].map((tr) => tr.dataset.step);
/** Bốn ô của một bước: số thứ tự, tên, loại, ghi chú. */
const cells = (step: HTMLElement) => [...step.children].map((c) => c.textContent?.trim());

describe('Khung xem trước (F05 R5)', () => {
  it('AC-05-09 (UI): `implement` — bảng bước đánh số theo thứ tự, `test` ghi chữ "trượt thì quay lại code" kèm số lần tối đa, `policy` tự chèn ngay trước `pr`', async () => {
    await openOn('built-in', 'implement');
    const list = await stepList();
    expect(within(list).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Số thứ tự', 'Tên', 'Loại', 'Ghi chú']);
    expect(stepIds(list)).toEqual(['plan', 'approve-plan', 'code', 'commit', 'test', 'approve', 'policy', 'pr']);
    expect(cells(stepOf(list, 'test'))).toEqual(['5', 'test', 'check', 'trượt thì quay lại code · tối đa 3 lần']);
    expect(within(list).getByRole('rowheader', { name: 'test' })).toBeTruthy();
    expect(list.textContent).not.toMatch(/[✕→]/);
    expect(list.textContent?.match(/trượt/g)).toHaveLength(1);
    // Mờ + chữ "tự chèn", chỉ ở bước `auto`.
    expect(list.querySelectorAll('[data-auto="true"]')).toHaveLength(1);
    expect(stepOf(list, 'policy').dataset.auto).toBe('true');
    expect(within(stepOf(list, 'policy')).getByText('tự chèn')).toBeTruthy();
    expect(within(list).getAllByText('tự chèn')).toHaveLength(1);
    expect(screen.getByText('Bước tự chèn do app thêm khi chạy, không tính vào số bước của workflow.')).toBeTruthy();
  });

  it('AC-05-09 (UI): bước có `when` hiện điều kiện, không gạch theo tham số; bước không có thì không ghi', async () => {
    await openOn('built-in', 'implement');
    const list = await stepList();
    const step = stepOf(list, 'approve-plan');
    expect(cells(step)).toEqual(['2', 'approve-plan', 'approval', 'Chỉ chạy khi params.approvePlan']);
    expect(step.querySelector('code')?.textContent).toBe('params.approvePlan');
    expect(list.querySelector('s')).toBeNull();
    expect(within(list).getAllByText(/Chỉ chạy khi/)).toHaveLength(1);
  });

  it('AC-07-10 (UI): hàng `review` liệt kê từng reviewer với agent được chọn và lý do bỏ qua; bước khác không có danh sách', async () => {
    const r = (role: string, model: string | null) => ({ role, base: 'reviewer' as const, selected: model === null ? null : { provider: 'claude', model }, remaining: [], skipped: [{ ref: { provider: 'codex', model: 'default' }, reason: 'not_logged_in' as const }] });
    await openOn('built-in', 'implement', { workflows: { steps: { 'built-in:implement': [{ id: 'code' }, { id: 'soat', uses: 'review', reviewers: [r('reviewer', 'sonnet'), r('sec', null)] }] } } });
    const list = await stepList();
    expect(within(stepOf(list, 'soat')).getAllByRole('listitem').map((x) => x.textContent)).toEqual([
      'Reviewer 1 (reviewer): claude / sonnetbỏ qua codex / default: chưa đăng nhập', 'Reviewer 2 (sec): không có agent dùng đượcbỏ qua codex / default: chưa đăng nhập',
    ]);
    expect(within(stepOf(list, 'code')).queryByRole('list')).toBeNull();
  });

  it('AC-05-09 (UI): bước tự chèn mờ bằng màu đạt AA (`--fg-muted`), không giảm opacity', () => {
    const css = readFileSync(resolve(fileURLToPath(import.meta.url), '../workflows.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '');
    expect(css).toMatch(/\.wf-step\[data-auto='true'\] \{[^}]*color: var\(--fg-muted\)/);
    expect(css).not.toMatch(/opacity\s*:/);
  });

  it('F05 R2: xem trước cả built-in lẫn project, chỉ đọc: có nút Nhân bản, Xuất YAML, không có Lưu / Xoá', async () => {
    const t = await open();
    const article = async (g: string, row: RegExp) => {
      await t.user.click(within(await group(g)).getByRole('button', { name: row }));
      await stepList();
      return screen.getByRole('article');
    };
    for (const [g, row, first] of [['built-in', /^Chat/, 'chat'], ['project:web-shop', /fix-ticket/, 'main'], ['project:web-shop', /bản nhóm/, 'code']] as const) {
      const a = await article(g, row);
      expect(stepIds(within(a).getByRole('table', { name: 'Các bước' }))[0]).toBe(first);
      // Nút trong khung: Nhân bản, Xuất YAML, Chạy thử (T-05-32), và lối vào màn tin cậy, chỉ với workflow của project (T-05-15).
      expect(within(a).queryAllByRole('button').map((b) => b.textContent)).toEqual(['Nhân bản', 'Xuất YAML', 'Chạy thử', ...(g === 'built-in' ? [] : ['Xem và tin cậy'])]);
      for (const name of [/Lưu/, /Xoá/, /Dry-run/]) expect(screen.queryByRole('button', { name })).toBeNull();
    }
    // `on_fail: continue` ghi bằng chữ, không vẽ mũi tên; không có bước tự chèn thì không có dòng giải thích.
    const lint = stepOf(await stepList(), 'lint');
    expect(cells(lint)).toEqual(['3', 'lint', 'check', 'trượt vẫn chạy tiếp']);
    await article('built-in', /^Chat/);
    expect(screen.queryByText(/Bước tự chèn/)).toBeNull();
  });

  it('F05 R1, R5: gọi `workflow.preview` đúng `source` (kể cả dòng bị che) và project của màn; chưa chọn → không gọi', async () => {
    const t = await open();
    const shadowed = within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ });
    expect(t.previews()).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'Xem trước' })).toBeNull();
    await t.user.click(shadowed);
    expect(stepIds(await stepList())).toContain('plan');
    expect(t.previews()).toEqual([{ id: 'implement', source: 'built-in', projectId: WEB }]);
    await t.user.click(within(await group('project:web-shop')).getByRole('button', { name: /bản nhóm/ }));
    await waitFor(async () => expect(stepIds(await stepList())).toContain('lint'));
    expect(t.previews().at(-1)).toEqual({ id: 'implement', source: 'project', projectId: WEB });
    cleanup();
    // Project của màn khác project đang chọn; và chưa có project nào.
    const other = await openOn('built-in', 'chat', { ui: { workflows: { projectId: API, workflow: { source: 'built-in', id: 'chat' } } } });
    await stepList();
    expect(other.previews()).toEqual([{ id: 'chat', source: 'built-in', projectId: API }]);
    cleanup();
    const none = await openOn('built-in', 'chat', { projects: [], ui: { selectedProjectId: null, workflows: { projectId: null, workflow: { source: 'built-in', id: 'chat' } } } });
    await stepList();
    expect(none.previews()).toEqual([{ id: 'chat', source: 'built-in' }]);
  });

  it('project đọc lỗi → built-in vẫn xem trước được (đọc không kèm project, như danh sách)', async () => {
    const t = await openOn('built-in', 'implement', { workflows: { failing: new Set([WEB]) } });
    expect(stepIds(await stepList())).toContain('plan');
    expect(t.previews()).toEqual([{ id: 'implement', source: 'built-in' }]);
    expect(screen.getAllByRole('alert')).toHaveLength(1); // chỉ lỗi ở nhóm project
  });

  it('đang tải → "Đang tải…"; lỗi → báo kèm mã; Thử lại bằng bàn phím → giữ focus ở khung, đọc lại', async () => {
    const fake = createFakeWorkflows().handlers['workflow.preview'];
    const pending: { resolve(v: ApiOutput<'workflow.preview'>): void; reject(e: unknown): void }[] = [];
    const out = fake({ id: 'implement', source: 'built-in', params: {} });
    const t = await openOn('built-in', 'implement', { over: { 'workflow.preview': () => new Promise((resolve, reject) => pending.push({ resolve, reject })) } });
    const panel = await screen.findByRole('region', { name: 'Xem trước' });
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(within(panel).getByRole('status').textContent).toBe('Đang tải…');
    act(() => pending[0]?.reject(new ApiFailure(apiError('internal', 'x'))));
    expect((await within(panel).findByRole('alert')).textContent).toContain('Không đọc được xem trước của workflow (internal).');
    expect(within(panel).queryByRole('status')).toBeNull();
    within(panel).getByRole('button', { name: 'Thử lại' }).focus();
    await t.user.keyboard('{Enter}');
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(document.activeElement).toBe(panel);
    expect((await within(panel).findByRole('status')).textContent).toBe('Đang tải…');
    expect(within(panel).queryByRole('alert')).toBeNull();
    act(() => pending[1]?.resolve(out));
    expect(stepIds(await stepList())).toHaveLength(8);
  });

  it('chọn lại dòng đã đọc → đọc lại (`staleTime: 0`); lần đọc lại lỗi → báo lỗi thay vì bước cũ, Thử lại → "Đang tải…"', async () => {
    const fake = createFakeWorkflows().handlers['workflow.preview'];
    let mode: 'ok' | 'fail' | 'hang' = 'ok';
    const t = await openOn('built-in', 'implement', {
      over: {
        'workflow.preview': (input) => {
          if (mode === 'fail') throw new ApiFailure(apiError('internal', 'x'));
          return mode === 'hang' ? new Promise(() => {}) : fake(input);
        },
      },
    });
    await stepList();
    const pick = async (name: RegExp) => t.user.click(within(await group('built-in')).getByRole('button', { name }));
    await pick(/^Chat/);
    await waitFor(async () => expect(stepIds(await stepList())).toEqual(['chat']));
    mode = 'fail';
    await pick(/Thực hiện một thay đổi/);
    const panel = screen.getByRole('region', { name: 'Xem trước' });
    const alert = await within(panel).findByRole('alert');
    expect(screen.queryByRole('list', { name: 'Các bước' })).toBeNull();
    mode = 'hang';
    await t.user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect((await within(panel).findByRole('status')).textContent).toBe('Đang tải…');
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('đổi workflow nhanh: kết quả về muộn của dòng cũ không đè dòng mới', async () => {
    const fake = createFakeWorkflows({ project: () => PROJECT_ROWS }).handlers['workflow.preview'];
    const waiting = new Map<string, () => void>();
    const t = await open({ over: { 'workflow.preview': (input) => new Promise((resolve) => waiting.set(`${input.source}:${input.id}`, () => resolve(fake(input)))) } });
    await t.user.click(within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ }));
    await waitFor(() => expect(waiting.has('built-in:implement')).toBe(true));
    await t.user.click(within(await group('project:web-shop')).getByRole('button', { name: /bản nhóm/ }));
    await waitFor(() => expect(waiting.has('project:implement')).toBe(true));
    act(() => waiting.get('project:implement')?.());
    expect(stepIds(await stepList())).toContain('lint');
    await act(async () => {
      waiting.get('built-in:implement')?.();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(stepIds(await stepList())).toEqual(['code', 'commit', 'lint', 'test', 'approve', 'policy', 'pr']);
    // Sang dòng chưa có dữ liệu: "đang tải", không để bước của dòng trước dưới tên dòng mới.
    await t.user.click(within(await group('project:web-shop')).getByRole('button', { name: /fix-ticket/ }));
    expect(screen.queryByRole('list', { name: 'Các bước' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Xem trước' })).getByRole('status').textContent).toBe('Đang tải…');
  });

  it('`when`, loại bước là chữ của repo: hiện như dữ liệu, ký tự vô hình thành dạng thấy được', async () => {
    const when = "params.a == '<img src=x onerror=alert(1)>\u202e'";
    await openOn('built-in', 'implement', { workflows: { steps: { 'built-in:implement': [{ id: 'code', uses: '<b>x</b>\u200b', when }] } } });
    const step = stepOf(await stepList(), 'code');
    expect(step.querySelector('img, b')).toBeNull();
    expect(step.querySelector('code')?.textContent).toBe("params.a == '<img src=x onerror=alert(1)>⟨U+202E⟩'");
    expect(step.textContent).toContain('<b>x</b>⟨U+200B⟩');
  });

  it('bàn phím (NFR-09): Tab tới dòng, Enter chọn → xem trước; focus giữ ở dòng', async () => {
    const t = await open();
    const row = within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ });
    for (let i = 0; i < 30 && document.activeElement !== row; i++) await t.user.tab();
    expect(document.activeElement).toBe(row);
    await t.user.keyboard('{Enter}');
    expect(stepIds(await stepList())).toContain('policy');
    expect(document.activeElement).toBe(row);
  });

  it('JA: mũi tên, điều kiện, tự chèn, lỗi', async () => {
    await openOn('built-in', 'implement', { lng: 'ja' });
    const list = await stepList('ステップ');
    expect(screen.getByRole('region', { name: 'プレビュー' })).toBeTruthy();
    expect(cells(stepOf(list, 'test'))[3]).toBe('失敗したら code に戻る · 最大 3 回');
    expect(stepOf(list, 'approve-plan').textContent).toContain('実行条件 params.approvePlan');
    expect(within(stepOf(list, 'policy')).getByText('自動挿入')).toBeTruthy();
    cleanup();
    await openOn('project', 'implement', { lng: 'ja' });
    expect(stepOf(await stepList('ステップ'), 'lint').textContent).toContain('失敗しても続行');
    cleanup();
    await openOn('built-in', 'implement', { lng: 'ja', over: { 'workflow.preview': () => { throw new ApiFailure(apiError('internal', 'x')); } } });
    expect((await screen.findByRole('alert')).textContent).toContain('ワークフローのプレビューを読み込めません（internal）。');
  });
});

describe('model / engine giả', () => {
  it('bước giả khớp số bước khai báo của dòng; `source` vắng → dòng có hiệu lực; nguồn không có → not_found', () => {
    for (const w of [FAKE_BUILT_IN_IMPLEMENT, FAKE_TEAM_IMPLEMENT, FAKE_FIX_TICKET_WORKFLOW]) {
      expect(FAKE_STEPS[`${w.source}:${w.id}`]?.filter((s) => !s.auto)).toHaveLength(w.stepCount);
    }
    const preview = createFakeWorkflows({ project: () => PROJECT_ROWS }).handlers['workflow.preview'];
    expect(preview({ id: 'implement', projectId: WEB, params: {} }).steps.map((s) => s.id)).toContain('lint');
    expect(() => preview({ id: 'chat', projectId: WEB, source: 'project', params: {} })).toThrow();
  });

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
