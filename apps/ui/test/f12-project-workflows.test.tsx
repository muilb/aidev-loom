// @vitest-environment jsdom
// T-12-48: tab Workflows của project (F12 R23) trong khung thật với engine giả: chỉ dòng nguồn `project`, chỉ đọc; chọn một
// dòng → màn Workflows với đúng project, đúng workflow, project đang chọn của app giữ nguyên (F16 R5).
import { ApiFailure, apiError, type ApiOutput, type AppSettings, type WorkflowSummary } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { FAKE_SKIPPED, FAKE_TEAM_IMPLEMENT, createFakeWorkflows, type FakeWorkflowsOptions } from '../src/screens/workflows/fake.ts';
import { SAVE_DEBOUNCE_MS } from '../src/shell/PersistedShell.tsx';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const WEB_ONLY: WorkflowSummary = { ...FAKE_FIX_TICKET_WORKFLOW, id: 'web-only', title: 'Chỉ của web-shop' };
/** Project đang chọn là web-shop, chi tiết đang mở là api. */
const ROWS: FakeWorkflowsOptions = { project: (id) => (id === API ? [FAKE_FIX_TICKET_WORKFLOW, FAKE_TEAM_IMPLEMENT] : [WEB_ONLY]) };

interface OpenOpts {
  workflows?: FakeWorkflowsOptions;
  over?: FakeHandlers;
  lng?: 'vi' | 'ja';
  ui?: Partial<Pick<AppSettings['ui'], 'workflows'>>;
}

async function open({ workflows = ROWS, over = {}, lng = 'vi', ui = {} }: OpenOpts = {}) {
  await import('../src/screens/workflows/index.tsx');
  const projects = createFakeProjects([fakeProject({ id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' }), fakeProject({ id: API, name: 'api', path: 'D:\\repos\\api' })]);
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: API, tab: 'workflows' }, ...ui }, lng);
  const env = await renderInShell({ ...projects.handlers, ...settings.handlers, ...createFakeWorkflows(workflows).handlers, ...over }, lng);
  const panel = await screen.findByRole('tabpanel', { name: lng === 'vi' ? 'Workflows' : 'ワークフロー' });
  const inputs = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, panel, user: userEvent.setup(), lists: () => inputs('workflow.list'), previews: () => inputs('workflow.preview'), ui: () => settings.current().ui };
}

const row = (panel: HTMLElement, name: RegExp) => within(panel).findByRole('button', { name });
const activeScreen = () => document.querySelector('.shell-screen:not([hidden])')?.getAttribute('data-screen');
const waitSave = () => act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));
const failure = () => new ApiFailure(apiError('internal', 'x'));

describe('Tab Workflows của project (T-12-48)', () => {
  it('F12 R23, F05 R3: chỉ hiện workflow nguồn project của đúng project này, kèm nhãn ghi đè; không có nút Lưu / Nhân bản / Dry-run', async () => {
    const env = await open();
    await row(env.panel, /fix-ticket/);
    const buttons = within(env.panel).getAllByRole('button').map((b) => b.textContent);
    // Nút trong tab chỉ là dòng workflow và lối vào màn tin cậy của từng dòng (T-05-15): không có hành động nào khác.
    expect(buttons).toEqual([
      expect.stringContaining('fix-ticket · 1 bước'),
      'Xem và tin cậy',
      expect.stringMatching(/^Thực hiện \(bản nhóm\)ghi đèimplement · 6 bước.*⚠ Dùng thay bản built-in cùng id\.$/),
      'Xem và tin cậy',
    ]);
    expect(env.panel.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(env.panel.textContent).toContain('.aidev/workflows/');
    expect(env.lists()).toEqual([{ projectId: API, includeShadowed: true }]);
    expect(env.previews()).toEqual([]);
  });

  it('F12 R23, F16 R5: chọn một workflow → màn Workflows với project này và đúng workflow đó; project đang chọn không đổi; Lùi về lại tab', async () => {
    const env = await open();
    await env.user.click(await row(env.panel, /bản nhóm/));
    expect(activeScreen()).toBe('workflows');
    const article = await screen.findByRole('article', { name: 'Thực hiện (bản nhóm)' });
    expect(article.textContent).toContain('implement · project:api · 6 bước');
    await within(article).findByRole('table', { name: 'Các bước' });
    expect(env.previews()).toEqual([{ id: 'implement', source: 'project', projectId: API }]);
    expect((screen.getByRole('combobox', { name: 'Project của màn này' }) as HTMLSelectElement).value).toBe(API);
    expect(within(screen.getByRole('region', { name: 'project:api' })).getByRole('button', { name: /bản nhóm/ }).getAttribute('aria-current')).toBe('true');
    await waitSave();
    expect(env.ui()).toMatchObject({ lastScreen: 'workflows', selectedProjectId: WEB, workflows: { projectId: API, workflow: { source: 'project', id: 'implement' } } });
    await env.user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(activeScreen()).toBe('projects');
    expect(screen.getByRole('tab', { name: 'Workflows' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { name: 'api' })).toBeTruthy();
  });

  it('F12 R23, F16 R4: màn Workflows đang xem workflow của project khác → chuyển sang project và workflow vừa chọn', async () => {
    const env = await open({ ui: { workflows: { projectId: WEB, workflow: { source: 'built-in', id: 'implement' } } } });
    await env.user.keyboard('{Control>}2{/Control}');
    await screen.findByRole('article', { name: 'Thực hiện một thay đổi' });
    await env.user.keyboard('{Control>}3{/Control}');
    await env.user.click(await row(env.panel, /fix-ticket/));
    expect(await screen.findByRole('article', { name: FAKE_FIX_TICKET_WORKFLOW.title })).toBeTruthy();
    expect(env.previews().at(-1)).toEqual({ id: 'fix-ticket', source: 'project', projectId: API });
  });

  it('F12 R23: engine chỉ trả built-in / của tôi (trước T-05-02, hay project chưa có .aidev/workflows/) → trạng thái rỗng kèm gợi ý', async () => {
    const env = await open({ workflows: { user: [{ ...FAKE_IMPLEMENT_WORKFLOW, id: 'cua-toi', source: 'user' }] } });
    expect(await within(env.panel).findByText('Project này chưa có workflow riêng.')).toBeTruthy();
    expect(within(env.panel).getByText(/thêm file \.yaml vào \.aidev\/workflows\//)).toBeTruthy();
    expect(within(env.panel).queryAllByRole('button')).toEqual([]);
    expect(within(env.panel).queryByRole('alert')).toBeNull();
  });

  it('F12 R23, 02 §3.9b: có file bị bỏ qua → dòng cảnh báo mở ra từng file, cả khi project không còn workflow nào dùng được (không nói là rỗng)', async () => {
    const env = await open({ workflows: { ...ROWS, skipped: (id) => (id === API ? FAKE_SKIPPED : []) } });
    const toggle = await row(env.panel, /4 file workflow bị bỏ qua/);
    expect(await row(env.panel, /fix-ticket/)).toBeTruthy();
    toggle.focus();
    await env.user.keyboard('{Enter}');
    expect(within(env.panel).getByText('release-v2.yaml')).toBeTruthy();
    expect(within(env.panel).getByText('Cần aidev hỗ trợ workflow@2.')).toBeTruthy();
    expect(activeScreen()).toBe('projects');
    cleanup();
    const broken = await open({ workflows: { skipped: () => FAKE_SKIPPED.slice(0, 1) } });
    expect(await row(broken.panel, /1 file workflow bị bỏ qua/)).toBeTruthy();
    expect(within(broken.panel).queryByText(/chưa có workflow riêng|Muốn có workflow riêng/)).toBeNull();
  });

  it('F12 R23, F05 R1: file hỏng của người dùng không báo ở tab của project', async () => {
    const env = await open({ workflows: { userSkipped: [{ source: 'user', file: 'workflows/hong.yaml', reason: 'invalid', message: 'x' }] } });
    expect(await within(env.panel).findByText('Project này chưa có workflow riêng.')).toBeTruthy();
    expect(within(env.panel).queryByText(/bị bỏ qua/)).toBeNull();
  });

  it('F12 R23: đang tải → "Đang tải…"; lỗi → báo kèm mã, không nói là rỗng; Thử lại bằng bàn phím → giữ focus trong tab, đọc lại', async () => {
    const fake = createFakeWorkflows(ROWS).handlers['workflow.list'];
    const pending: { resolve(v: ApiOutput<'workflow.list'>): void; reject(e: unknown): void }[] = [];
    const env = await open({
      over: { 'workflow.list': (input) => (input.projectId === undefined ? fake(input) : new Promise((resolve, reject) => pending.push({ resolve, reject }))) },
    });
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(within(env.panel).getByRole('status').textContent).toBe('Đang tải…');
    expect(within(env.panel).queryByText(/chưa có workflow riêng/)).toBeNull();
    act(() => pending[0]?.reject(failure()));
    expect((await within(env.panel).findByRole('alert')).textContent).toContain('Không đọc được workflow của project (internal).');
    expect(within(env.panel).queryByText(/chưa có workflow riêng/)).toBeNull();
    within(env.panel).getByRole('button', { name: 'Thử lại' }).focus();
    await env.user.keyboard('{Enter}');
    await waitFor(() => expect(pending).toHaveLength(2));
    expect((await within(env.panel).findByRole('status')).textContent).toBe('Đang tải…');
    expect(within(env.panel).queryByRole('alert')).toBeNull();
    expect(env.panel.contains(document.activeElement)).toBe(true);
    act(() => pending[1]?.resolve(fake({ projectId: API, includeShadowed: true })));
    expect(await row(env.panel, /fix-ticket/)).toBeTruthy();
  });

  it('F12 R23: mở lại tab → đọc lại (`.aidev/` đổi ngoài app); lần đọc lại lỗi → báo lỗi thay vì danh sách cũ, Thử lại → "Đang tải…"', async () => {
    let rows = [FAKE_FIX_TICKET_WORKFLOW];
    let mode: 'ok' | 'fail' | 'hang' = 'ok';
    const fake = createFakeWorkflows({ project: () => rows }).handlers['workflow.list'];
    const env = await open({
      over: {
        'workflow.list': (input) => {
          if (input.projectId !== undefined && mode === 'fail') throw failure();
          return input.projectId !== undefined && mode === 'hang' ? new Promise(() => {}) : fake(input);
        },
      },
    });
    await row(env.panel, /fix-ticket/);
    const reopen = async () => {
      await env.user.click(screen.getByRole('tab', { name: 'Tổng quan' }));
      await env.user.click(screen.getByRole('tab', { name: 'Workflows' }));
      return screen.findByRole('tabpanel', { name: 'Workflows' });
    };
    rows = [FAKE_FIX_TICKET_WORKFLOW, WEB_ONLY];
    expect(await row(await reopen(), /web-only/)).toBeTruthy();
    mode = 'fail';
    const panel = await reopen();
    const alert = await within(panel).findByRole('alert');
    expect(within(panel).queryByRole('button', { name: /fix-ticket/ })).toBeNull();
    mode = 'hang';
    await env.user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect((await within(panel).findByRole('status')).textContent).toBe('Đang tải…');
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('NFR-09: từ thanh tab, Tab tới dòng workflow rồi Enter → mở màn Workflows với dòng đó', async () => {
    const env = await open();
    const target = await row(env.panel, /bản nhóm/);
    screen.getByRole('tab', { name: 'Workflows' }).focus();
    for (let i = 0; i < 6 && document.activeElement !== target; i++) await env.user.tab();
    expect(document.activeElement).toBe(target);
    await env.user.keyboard('{Enter}');
    expect(activeScreen()).toBe('workflows');
    expect(await screen.findByRole('article', { name: 'Thực hiện (bản nhóm)' })).toBeTruthy();
  });

  it('F12 R23: tiêu đề, mô tả là chữ của repo → hiện như dữ liệu, ký tự vô hình thành dạng thấy được, mô tả nhiều dòng giữ nguyên', async () => {
    const evil: WorkflowSummary = { ...FAKE_FIX_TICKET_WORKFLOW, title: '<b>x</b>\u202egnp', description: '<img src=x>\u200b\ndòng hai' };
    const env = await open({ workflows: { project: () => [evil] } });
    const button = await row(env.panel, /fix-ticket/);
    expect(button.querySelector('b, img')).toBeNull();
    expect(button.textContent).toContain('<b>x</b>⟨U+202E⟩gnp');
    expect(button.textContent).toContain('<img src=x>⟨U+200B⟩\ndòng hai');
    await env.user.click(button);
    const article = await screen.findByRole('article');
    expect(article.textContent).toContain('<b>x</b>⟨U+202E⟩gnp');
    expect(article.textContent).toContain('<img src=x>⟨U+200B⟩\ndòng hai');
  });

  it('NFR-10: JA — giới thiệu, dòng workflow, trạng thái rỗng', async () => {
    const env = await open({ lng: 'ja' });
    expect((await row(env.panel, /implement/)).textContent).toContain('6 ステップ');
    expect(env.panel.textContent).toContain('ここでは表示のみです');
    cleanup();
    const empty = await open({ lng: 'ja', workflows: {} });
    expect(await within(empty.panel).findByText('このプロジェクトには独自のワークフローがありません。')).toBeTruthy();
    expect(within(empty.panel).getByText(/ベースブランチにコミットしてください/)).toBeTruthy();
  });
});
