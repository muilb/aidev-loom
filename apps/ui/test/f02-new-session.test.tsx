// @vitest-environment jsdom
// T-02-03: hộp thoại Session mới (Phase 1) trên engine giả.
import type { SessionDetail, WorkflowSummary } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { HISTORY_KEY, HISTORY_MAX, loadHistory, pushHistory } from '../src/dialogs/new-session/history.ts';
import { FAKE_CHAT_WORKFLOW, createFakeNewSession, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialog, NewSessionDialogProvider, useNewSessionDialog } from '../src/dialogs/new-session/index.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

const EXPLAIN: WorkflowSummary = {
  id: 'explain',
  title: 'Giải thích code',
  description: 'Đọc và giải thích',
  source: 'built-in',
  stepCount: 2,
  input: { request: 'optional' },
  params: {},
  workspace: 'none',
  overridden: false,
  effective: true,
};
/** Workflow test `input.request: none` — chỉ có trong fixture test (F02 plan §3). */
const NO_REQUEST: WorkflowSummary = { ...EXPLAIN, id: 'report', title: 'Báo cáo tuần', input: { request: 'none' }, stepCount: 1 };

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function setup(opts: FakeNewSessionOptions & { projects?: ReturnType<typeof defaultFakeProjects>; lng?: 'vi' | 'ja' } = {}) {
  const settings = createFakeSettings();
  const projects = createFakeProjects(opts.projects);
  const ns = createFakeNewSession({ ...opts, workflows: opts.workflows ?? [FAKE_CHAT_WORKFLOW, EXPLAIN, NO_REQUEST] });
  const engine = createFakeEngine({ handlers: { ...settings.handlers, ...projects.handlers, ...ns.handlers } });
  const i18n = createI18n(opts.lng ?? 'vi');
  const queryClient = createQueryClient();
  const wrap = (ui: React.ReactNode) => (
    <EngineProvider transport={engine}>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>
  );
  return { engine, settings, ns, i18n, wrap, user: userEvent.setup() };
}

function Opener({ projectId, workflowId, request }: { projectId?: string | null; workflowId?: string; request?: string }) {
  const { open } = useNewSessionDialog();
  return (
    <button type="button" onClick={() => open({ ...(projectId === undefined ? {} : { projectId }), ...(workflowId ? { workflowId } : {}), ...(request === undefined ? {} : { request }) })}>
      open
    </button>
  );
}

async function openDialog(env: ReturnType<typeof setup>, props: { projectId?: string | null; workflowId?: string; request?: string } = {}, onCreated = vi.fn()) {
  render(
    env.wrap(
      <NewSessionDialogProvider onCreated={onCreated}>
        <Opener {...props} />
      </NewSessionDialogProvider>,
    ),
  );
  await env.user.click(screen.getByRole('button', { name: 'open' }));
  await screen.findByRole('dialog', { name: 'Session mới' });
  // Đợi danh sách workflow + Xem trước nạp xong.
  await screen.findByRole('radio', { name: /Chat/ });
  return onCreated;
}

const startButton = () => screen.getByRole('button', { name: /Bắt đầu/ });
const requestBox = () => screen.getByRole('textbox', { name: /Yêu cầu/ });
const createCalls = (env: ReturnType<typeof setup>) => env.engine.calls.filter((c) => c.name === 'session.create');

describe('history (F02 R11)', () => {
  it('↑ lưu cục bộ tối đa 50 mục, mới nhất trước, không trùng', () => {
    for (let i = 0; i < HISTORY_MAX + 5; i++) pushHistory(`req ${i}`);
    pushHistory('req 10');
    const h = loadHistory();
    expect(h).toHaveLength(HISTORY_MAX);
    expect(h[0]).toBe('req 10');
    expect(h.filter((x) => x === 'req 10')).toHaveLength(1);
    localStorage.setItem(HISTORY_KEY, '{hỏng');
    expect(loadHistory()).toEqual([]);
    expect(loadHistory(null)).toEqual([]);
  });
});

describe('NewSessionDialog (T-02-03)', () => {
  it('AC-02-04 (UI): workflow `input.request: required` mà ô trống → không tạo được', async () => {
    const env = setup();
    await openDialog(env);
    await waitFor(() => expect(screen.getByRole('radio', { name: /Chat/ })).toHaveProperty('checked', true));
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(startButton());
    await env.user.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Chưa nhập đủ thông tin.')).toBeTruthy();
    expect(createCalls(env)).toHaveLength(0);
  });

  it('AC-02-04 (UI): workflow `input.request: none` → ô yêu cầu ẩn, tiêu đề mặc định = tiêu đề workflow (R9)', async () => {
    const env = setup();
    const onCreated = await openDialog(env, { workflowId: 'report' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /Yêu cầu/ })).toBeNull());
    expect(screen.getByRole('textbox', { name: 'Tiêu đề' }).getAttribute('placeholder')).toBe('Báo cáo tuần');
    await waitFor(() => expect(startButton().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(startButton());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    const session = onCreated.mock.calls[0]?.[0] as SessionDetail;
    expect(session.workflow.id).toBe('report');
    expect(session.request).toBeNull();
    expect(session.title).toBe('Báo cáo tuần');
  });

  it('AC-02-11: thao tác toàn hộp thoại bằng bàn phím — gõ, chọn workflow bằng phím mũi tên, Ctrl+Enter tạo', async () => {
    const env = setup();
    const onCreated = await openDialog(env, { projectId: FAKE_PROJECT_IDS.webShop });
    // Focus đầu tiên: ô yêu cầu.
    await waitFor(() => expect(document.activeElement).toBe(requestBox()));
    await env.user.keyboard('Giải thích module auth');
    // Tab tới ô lọc rồi danh sách workflow (radio group): mũi tên xuống chọn workflow kế tiếp.
    await env.user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Đính kèm ảnh hoặc file chữ' }));
    await env.user.tab();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Lọc workflow' }));
    await env.user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /Chat/ }));
    await env.user.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: /Giải thích code/ })).toHaveProperty('checked', true);
    await waitFor(() => expect(startButton().getAttribute('aria-disabled')).toBe('false'));
    await env.user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    // AC-05-18: luôn gửi bản Xem trước đã đọc.
    expect(createCalls(env)[0]?.input).toEqual({ workflowId: 'explain', projectId: FAKE_PROJECT_IDS.webShop, request: 'Giải thích module auth', params: {}, expectedWorkflow: { source: 'built-in', hash: 'a'.repeat(64) } });
    // Tạo xong → hộp thoại đóng.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('AC-02-11: Escape đóng hộp thoại, không tạo session; nút Huỷ cũng vậy', async () => {
    const env = setup();
    await openDialog(env);
    await env.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await env.user.click(screen.getByRole('button', { name: 'open' }));
    await env.user.click(await screen.findByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createCalls(env)).toHaveLength(0);
  });

  it('F02 R8: workflow chat — Shift+Enter xuống dòng, Enter gửi; tiêu đề mặc định = dòng đầu (R9)', async () => {
    const env = setup();
    const onCreated = await openDialog(env);
    await waitFor(() => expect(document.activeElement).toBe(requestBox()));
    await env.user.keyboard('Dòng đầu tiên{Shift>}{Enter}{/Shift}dòng hai');
    expect((requestBox() as HTMLTextAreaElement).value).toBe('Dòng đầu tiên\ndòng hai');
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Tiêu đề' }).getAttribute('placeholder')).toBe('Dòng đầu tiên');
    await waitFor(() => expect(startButton().getAttribute('aria-disabled')).toBe('false'));
    await env.user.keyboard('{Enter}');
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect((onCreated.mock.calls[0]?.[0] as SessionDetail).title).toBe('Dòng đầu tiên');
  });

  it('AC-02-09: mở lại trong cùng project → workflow mặc định là workflow dùng lần trước', async () => {
    const env = setup();
    await openDialog(env, { projectId: FAKE_PROJECT_IDS.api });
    await env.user.click(screen.getByRole('radio', { name: /Giải thích code/ }));
    await env.user.click(startButton());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Lưu sau khi đã đóng hộp thoại (không bắt việc mở session chờ).
    await waitFor(() => expect(env.settings.current().ui.lastWorkflow).toEqual({ [FAKE_PROJECT_IDS.api]: 'explain' }));

    await env.user.click(screen.getByRole('button', { name: 'open' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /Giải thích code/ })).toHaveProperty('checked', true));
    // Project khác chưa dùng → lần đầu: chat.
    await env.user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'web-shop');
    await waitFor(() => expect(screen.getByRole('radio', { name: /Chat/ })).toHaveProperty('checked', true));
  });

  it('F02 R11: ↑ ở đầu ô yêu cầu gọi lại yêu cầu gần đây, ↓ quay lại bản đang gõ', async () => {
    pushHistory('cũ hơn');
    pushHistory('gần nhất');
    const env = setup();
    await openDialog(env);
    await waitFor(() => expect(document.activeElement).toBe(requestBox()));
    await env.user.keyboard('{ArrowUp}');
    expect((requestBox() as HTMLTextAreaElement).value).toBe('gần nhất');
    (requestBox() as HTMLTextAreaElement).setSelectionRange(0, 0);
    await env.user.keyboard('{ArrowUp}');
    expect((requestBox() as HTMLTextAreaElement).value).toBe('cũ hơn');
    const el = requestBox() as HTMLTextAreaElement;
    el.setSelectionRange(el.value.length, el.value.length);
    await env.user.keyboard('{ArrowDown}');
    expect((requestBox() as HTMLTextAreaElement).value).toBe('gần nhất');
  });

  it('F04 R7: open({ request }) điền sẵn ô yêu cầu; sửa được trước khi tạo', async () => {
    const env = setup();
    await openDialog(env, { projectId: FAKE_PROJECT_IDS.webShop, workflowId: 'explain', request: 'Giải thích module auth' });
    expect((requestBox() as HTMLTextAreaElement).value).toBe('Giải thích module auth');
    await env.user.type(requestBox(), ' kỹ hơn');
    await env.user.click(startButton());
    await waitFor(() => expect(createCalls(env)[0]?.input).toMatchObject({ workflowId: 'explain', request: 'Giải thích module auth kỹ hơn' }));
  });

  it('F02 R6: vai trò không resolve được → nút Bắt đầu vô hiệu, có lý do', async () => {
    const env = setup({ unresolvedRoles: ['assistant'] });
    await openDialog(env);
    await env.user.type(requestBox(), 'hỏi');
    expect(await screen.findByText('Không có agent dùng được cho vai trò: assistant. Vào Settings › Agent để chọn agent khác cho vai trò đó, hoặc đăng nhập agent đang dùng.')).toBeTruthy();
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(/bỏ qua claude \/ sonnet: chưa đăng nhập/)).toBeTruthy();
    expect(screen.getByText('Mức A — agent có quyền như tài khoản của bạn')).toBeTruthy();
  });

  it.each([
    ['vi', 'Bước tom-tat sẽ bị bỏ qua vì chưa có agent cho vai trò assistant. Các bước khác vẫn chạy. Muốn chạy bước này thì chọn agent ở Settings › Agent.'],
    ['ja', '役割 assistant のエージェントがないため、ステップ tom-tat はスキップされます。ほかのステップは実行されます。このステップも実行するには「設定 › エージェント」でエージェントを選んでください。'],
  ] as const)('T-06-70 (%s): vai trò chỉ dùng ở bước bỏ qua được mà thiếu agent → vẫn bắt đầu được, lưu ý nêu đúng bước', async (lng, line) => {
    const env = setup({ unresolvedRoles: ['assistant'], optionalRoles: true, notices: [{ code: 'step_without_agent', stepId: 'tom-tat', role: 'assistant' }] });
    await openDialog(env, { workflowId: 'explain', request: 'x' });
    await act(() => env.i18n.changeLanguage(lng));
    expect(await screen.findByText(line)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: /^(Bắt đầu|開始)/ }).getAttribute('aria-disabled')).toBe('false'));
  });

  it('AC-07-10, AC-07-11 (UI): mỗi reviewer một dòng kèm lý do bỏ qua; reviewer không chọn được → nút Bắt đầu nêu đúng reviewer', async () => {
    const ref = (provider: string, model: string) => ({ provider, model });
    const steps = [{ id: 'code' }, { id: 'soat', uses: 'review', reviewers: [
      { role: 'reviewer', base: 'reviewer' as const, selected: ref('claude', 'claude-sonnet-x'), remaining: [], skipped: [{ ref: ref('codex', 'default'), reason: 'not_logged_in' as const }, { ref: ref('claude', 'opus'), reason: 'diversity' as const }] },
      { role: 'security-reviewer', base: 'reviewer' as const, selected: null, remaining: [], skipped: [{ ref: ref('claude', 'sonnet'), reason: 'diversity' as const }] },
    ] }];
    const env = setup({ steps: { explain: steps } });
    await openDialog(env, { workflowId: 'explain', request: 'x' });
    const line = (await screen.findByText(/reviewer 1 của bước soat/)).textContent;
    expect(line).toBe('reviewer 1 của bước soat (reviewer): claude / claude-sonnet-xbỏ qua codex / default: chưa đăng nhậpbỏ qua claude / opus: trùng với agent khác (đa dạng)');
    expect(screen.getByText('Không có agent dùng được cho vai trò: reviewer 2 của bước soat (security-reviewer). Vào Settings › Agent để chọn agent khác cho vai trò đó, hoặc đăng nhập agent đang dùng.')).toBeTruthy();
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
  });

  it.each([[true], [false]])('AC-07-11 (UI): session.create từ chối vì agent → nêu từng reviewer, từng vai trò, kèm lý do; chỉ thiếu reviewer (%s) thì gợi ý workflow không có bước review', async (onlyReviewer) => {
    const env = setup();
    env.engine.handle('session.create', () => {
      throw { error: { code: 'validation_failed', message: 'x', reason: 'agent_unavailable', agentErrors: {
        'soat#2': [{ ref: { provider: 'claude', model: 'opus' }, reason: 'diversity' }], ...(onlyReviewer ? {} : { planner: [{ ref: { provider: 'codex', model: 'default' }, reason: 'not_logged_in' }] }),
      } } };
    });
    await openDialog(env);
    await env.user.type(requestBox(), 'hỏi');
    await waitFor(() => expect(startButton().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(startButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Không tạo được session vì không có agent dùng được cho:');
    expect([...alert.querySelectorAll('li')].map((x) => x.textContent)).toEqual([
      'reviewer 2 của bước soatbỏ qua claude / opus: trùng với agent khác (đa dạng)', ...(onlyReviewer ? [] : ['vai trò plannerbỏ qua codex / default: chưa đăng nhập']),
    ]);
    expect(alert.textContent).toContain('Vào Settings › Agent để chọn agent khác cho vai trò đó');
    expect(alert.textContent?.includes('Muốn chạy ngay thì chọn workflow không có bước review.')).toBe(onlyReviewer);
  });

  it('F02 R7 (chặn): project cần tin cậy lại → nút Bắt đầu vô hiệu, có lý do', async () => {
    const projects = defaultFakeProjects();
    projects[0] = fakeProject({ id: FAKE_PROJECT_IDS.webShop, name: 'web-shop', path: 'D:\\repos\\web shop', health: { trustRequired: true, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false } });
    const env = setup({ projects });
    await openDialog(env, { projectId: FAKE_PROJECT_IDS.webShop });
    await env.user.type(requestBox(), 'hỏi');
    expect(await screen.findByText('Project cần tin cậy lại trước khi chạy.')).toBeTruthy();
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('lỗi engine theo trường (`validation_failed`) hiện tại trường, hộp thoại vẫn mở', async () => {
    const env = setup();
    env.engine.handle('session.create', () => {
      throw { error: { code: 'validation_failed', message: 'x', fieldErrors: { request: 'too_long' } } };
    });
    const onCreated = await openDialog(env);
    await env.user.type(requestBox(), 'hỏi');
    await waitFor(() => expect(startButton().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(startButton());
    expect(await screen.findByText('Quá dài (tối đa 20 000 ký tự).')).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('NFR-10: đổi sang JA → toàn bộ nhãn hộp thoại đổi ngay', async () => {
    const env = setup();
    render(env.wrap(<NewSessionDialog open onOpenChange={() => undefined} />));
    await screen.findByRole('dialog', { name: 'Session mới' });
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('dialog', { name: '新しいセッション' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /開始/ })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'ワークフロー' })).toBeTruthy();
  });
});
