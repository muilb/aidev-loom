// @vitest-environment jsdom
// T-02-11: tạo session có workspace (F02 R2, R3, R8) — nhóm workflow theo nguồn, `@` trong ô yêu cầu, điền sẵn cho
// "Chạy lại" (F01 R8), giữ nội dung khi rời hộp thoại để mở màn tin cậy, tạo xong thì mở và chọn session.
import { ApiFailure, apiError, type Project, type ProjectHealth, type WorkflowSummary } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, createFakeNewSession } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialogProvider, useNewSessionDialog, type NewSessionDialogApi, type OpenNewSessionOptions } from '../src/dialogs/new-session/index.ts';
import { groupBySource } from '../src/dialogs/new-session/model.ts';
import { rawParams } from '../src/dialogs/new-session/params.tsx';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { fakeNode, fakeTree } from '../src/screens/sessions/fake/tree.ts';
import { installFakeLayout } from '../src/screens/sessions/test-utils.tsx';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const WEB = FAKE_PROJECT_IDS.webShop;
const API = FAKE_PROJECT_IDS.api;
const HEALTH: ProjectHealth = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
const MINE: WorkflowSummary = { ...FAKE_CHAT_WORKFLOW, id: 'mine', title: 'Quy trình riêng', source: 'user' };
const OVERRIDE: WorkflowSummary = { ...FAKE_IMPLEMENT_WORKFLOW, title: 'Thực hiện (bản project)', source: 'project', overridden: true };
const FILES = [
  { path: 'src', kind: 'dir' as const },
  { path: 'src/form.ts', kind: 'file' as const },
  { path: 'src/user.ts', kind: 'file' as const },
];

function setup(opts: { workflows?: WorkflowSummary[]; project?: Partial<Project> } = {}) {
  const items = defaultFakeProjects().map((p) => (p.id === WEB ? fakeProject({ ...p, ...opts.project }) : p));
  const ns = createFakeNewSession({ workflows: opts.workflows ?? [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW] });
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeProjects(items).handlers, ...ns.handlers } });
  engine.handle('project.files', ({ prefix }) => ({ items: FILES.filter((f) => f.path.startsWith(prefix ?? '')) }));
  let api: NewSessionDialogApi | undefined;
  const Grab = () => {
    api = useNewSessionDialog();
    return null;
  };
  const onOpenTrust = vi.fn();
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <NewSessionDialogProvider onOpenTrust={onOpenTrust}>
            <Grab />
          </NewSessionDialogProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const open = async (o: OpenNewSessionOptions = {}) => {
    act(() => api?.open(o));
    await screen.findByRole('dialog', { name: 'Session mới' });
    await screen.findByRole('radio', { name: /Chat/ });
  };
  const created = () => engine.calls.filter((c) => c.name === 'session.create').map((c) => c.input as Record<string, unknown>);
  return { user: userEvent.setup(), engine, open, created, onOpenTrust };
}

const request = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ });
const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const enabled = () => waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
const checked = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name }).checked;

describe('Danh sách workflow theo nguồn (F02 R3)', () => {
  it('nhóm built-in → của tôi → project, bỏ nhóm trống; nhãn "ghi đè" ở dòng của project; lọc giữ nhóm', async () => {
    const env = setup({ workflows: [OVERRIDE, MINE, FAKE_CHAT_WORKFLOW] });
    await env.open({ projectId: WEB });
    const groups = within(screen.getByRole('group', { name: 'Workflow' })).getAllByRole('region').map((g) => [within(g).getByRole('heading').textContent, within(g).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)]);
    expect(groups).toEqual([
      ['built-in', ['chat']],
      ['của tôi', ['mine']],
      ['project', ['implement']],
    ]);
    expect(within(screen.getByRole('region', { name: 'project' })).getByText('ghi đè')).toBeTruthy();
    await env.user.type(screen.getByRole('searchbox', { name: 'Lọc workflow' }), 'riêng');
    expect(within(screen.getByRole('group', { name: 'Workflow' })).getAllByRole('region')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'của tôi' })).toBeTruthy();
  });

  it('groupBySource giữ thứ tự engine trong nhóm', () => {
    const a = { ...MINE, id: 'a' };
    const b = { ...MINE, id: 'b' };
    expect(groupBySource([b, FAKE_CHAT_WORKFLOW, a]).map((g) => g.items.map((w) => w.id))).toEqual([['chat'], ['b', 'a']]);
  });
});

describe('Đính kèm đường dẫn bằng @ (F02 R2)', () => {
  it('gõ @ → gợi ý từ project.files của project đang chọn; Enter chèn đường dẫn, không gửi (cả với chat)', async () => {
    const env = setup();
    await env.open({ projectId: WEB });
    await enabledAfterTyping(env, 'xem @src/u');
    expect(checked(/Chat/)).toBe(true);
    await waitFor(() => expect(screen.getAllByRole('option', { name: /^src/ }).map((o) => o.textContent)).toEqual(['src/user.ts']));
    expect(env.engine.calls.filter((c) => c.name === 'project.files').at(-1)?.input).toMatchObject({ projectId: WEB, prefix: 'src/u' });
    await env.user.keyboard('{Enter}');
    expect(request().value).toBe('xem src/user.ts ');
    expect(env.created()).toHaveLength(0);
  });

  it('Esc chỉ đóng danh sách gợi ý, lần sau mới đóng hộp thoại; Ctrl+Enter khi danh sách mở vẫn là Bắt đầu', async () => {
    const env = setup();
    await env.open({ projectId: WEB });
    await enabledAfterTyping(env, 'xem @src/');
    await screen.findByRole('listbox', { name: 'Gợi ý file' });
    await env.user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Gợi ý file' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Session mới' })).toBeTruthy();
    await env.user.type(request(), 'f @src/');
    await screen.findByRole('listbox', { name: 'Gợi ý file' });
    env.engine.handle('session.create', () => {
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    await env.user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(env.created()).toHaveLength(1));
    expect(env.created()[0]).toMatchObject({ request: 'xem @src/f @src/' });
    // Không chèn gợi ý vào ô: tạo lỗi thì nội dung còn nguyên như đã gõ.
    expect(request().value).toBe('xem @src/f @src/');
  });

  it('Esc khi không có gợi ý → đóng hộp thoại', async () => {
    const env = setup();
    await env.open({ projectId: WEB });
    await env.user.type(request(), 'xem{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('không có project → không gợi ý, không hỏi engine, không có dòng nhắc @', async () => {
    const env = setup();
    await env.open({ projectId: null });
    await env.user.type(request(), '@src');
    await new Promise((r) => setTimeout(r, 200));
    expect(env.engine.calls.some((c) => c.name === 'project.files')).toBe(false);
    expect(screen.queryByText(/@ để chèn đường dẫn file/)).toBeNull();
  });

  async function enabledAfterTyping(env: ReturnType<typeof setup>, text: string) {
    await env.user.type(request(), text);
    await enabled();
    request().focus();
  }
});

describe('Mở với nội dung điền sẵn ("Chạy lại", F01 R8, F03 R1)', () => {
  it('workflow + yêu cầu + tham số của session cũ → form điền đủ, Bắt đầu gửi lại đúng giá trị đã có kiểu', async () => {
    const env = setup();
    const params = { ticket: 'ABC-12', items: ['auth', 'billing'], maxFiles: 5, approvePlan: true, level: 'high' };
    await env.open({ projectId: WEB, workflowId: 'fix-ticket', request: 'Sửa lỗi', params });
    expect(checked(/theo ticket/)).toBe(true);
    expect(request().value).toBe('Sửa lỗi');
    await enabled();
    expect(rawParams(params)).toEqual({ ticket: 'ABC-12', items: 'auth, billing', maxFiles: '5', approvePlan: true, level: 'high' });
    await env.user.click(start());
    await waitFor(() => expect(env.created()).toHaveLength(1));
    expect(env.created()[0]).toMatchObject({ projectId: WEB, workflowId: 'fix-ticket', request: 'Sửa lỗi', params });
  });

  it('F02 R8 (T-02-14): hộp thoại chờ tạo xong — bấm hai lần liền gửi một lần; lỗi thì bấm lại được', async () => {
    const env = setup();
    await env.open({ projectId: WEB, workflowId: 'chat', request: 'xin chào' });
    await enabled();
    env.engine.handle('session.create', () => {
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    const twice = () => act(async () => void (fireEvent.click(start()), fireEvent.click(start())));
    await twice();
    await screen.findByRole('alert');
    expect(env.created()).toHaveLength(1);
    await enabled();
    await twice();
    await waitFor(() => expect(env.created()).toHaveLength(2));
    await enabled();
    expect(env.created()).toHaveLength(2);
  });

  it('tham số workflow không còn khai báo thì bỏ, vẫn bắt đầu được', async () => {
    const env = setup();
    await env.open({ projectId: WEB, workflowId: 'fix-ticket', params: { ticket: 'ABC-1', cu: 'x' } });
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.created()).toHaveLength(1));
    expect(env.created()[0]?.['params']).not.toHaveProperty('cu');
  });

  it('workflow điền sẵn không còn → nói rõ, không thay bằng workflow khác, chọn workflow khác thì chạy được', async () => {
    const env = setup();
    await env.open({ projectId: WEB, workflowId: 'da-xoa', request: 'Sửa lỗi' });
    expect(await screen.findByText('Không tìm thấy workflow da-xoa. Hãy chọn workflow khác.')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Workflow' })).getAllByRole<HTMLInputElement>('radio').some((r) => r.checked)).toBe(false);
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(screen.getByRole('radio', { name: /Chat/ }));
    expect(screen.queryByText(/Không tìm thấy workflow/)).toBeNull();
    await enabled();
  });
});

describe('Rời hộp thoại để mở màn tin cậy rồi quay lại (F02 R7)', () => {
  const RETRUST = { project: { trust: { state: 'needs_retrust' as const }, health: { ...HEALTH, trustRequired: true } } };

  async function leave(env: ReturnType<typeof setup>) {
    await env.open({ projectId: WEB });
    await env.user.click(screen.getByRole('radio', { name: /theo ticket/ }));
    await env.user.type(request(), 'Sửa form đăng ký');
    await env.user.type(screen.getByLabelText(/^Mã ticket/), 'ABC-9');
    await env.user.type(screen.getByRole('textbox', { name: 'Tiêu đề' }), 'Tên riêng');
    await env.user.click(await screen.findByRole('button', { name: 'Mở màn tin cậy' }));
    expect(env.onOpenTrust).toHaveBeenCalledWith(WEB);
    expect(screen.queryByRole('dialog')).toBeNull();
  }
  const kept = () => [request().value, screen.getByLabelText<HTMLInputElement>(/^Mã ticket/).value, screen.getByRole<HTMLInputElement>('textbox', { name: 'Tiêu đề' }).value, checked(/theo ticket/)];

  it('mở lại → còn workflow, yêu cầu, tham số, tiêu đề; mở cho project khác → đổi project, giữ nội dung', async () => {
    const env = setup(RETRUST);
    await leave(env);
    await env.open({ projectId: WEB });
    expect(kept()).toEqual(['Sửa form đăng ký', 'ABC-9', 'Tên riêng', true]);
    await env.user.click(await screen.findByRole('button', { name: 'Mở màn tin cậy' }));
    await env.open({ projectId: API });
    expect(kept()).toEqual(['Sửa form đăng ký', 'ABC-9', 'Tên riêng', true]);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe(API);
  });

  it('project đổi trong hộp thoại cũng được giữ', async () => {
    const env = setup(RETRUST);
    await env.open({ projectId: API });
    await env.user.type(request(), 'abc');
    await env.user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), WEB);
    await env.user.click(await screen.findByRole('button', { name: 'Mở màn tin cậy' }));
    await env.open({ projectId: API });
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe(WEB);
    expect(request().value).toBe('abc');
    // Lần này mở cho đúng một project khác với lần trước → theo lựa chọn mới, không theo project cũ trong hộp thoại.
    await env.user.click(await screen.findByRole('button', { name: 'Mở màn tin cậy' }));
    await env.open({ projectId: null });
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe('');
    expect(request().value).toBe('abc');
  });

  it('mở điền sẵn không lẫn nội dung bỏ dở; Huỷ thì lần sau là form mới', async () => {
    const env = setup(RETRUST);
    await leave(env);
    await env.open({ projectId: WEB, workflowId: 'chat', request: 'Chạy lại' });
    expect([request().value, checked(/Chat/)]).toEqual(['Chạy lại', true]);
    await env.user.click(screen.getByRole('button', { name: 'Huỷ' }));
    await env.open({ projectId: WEB });
    expect(kept()[0]).toBe('Sửa form đăng ký');
    await env.user.click(screen.getByRole('button', { name: 'Huỷ' }));
    await env.open({ projectId: WEB });
    expect(request().value).toBe('');
  });

  it('Ctrl+N khi hộp thoại đang mở không xoá nội dung đang gõ', async () => {
    const env = setup();
    await env.open({ projectId: WEB });
    await env.user.type(request(), 'đang gõ');
    await env.open({ projectId: WEB });
    expect(request().value).toBe('đang gõ');
  });
});

describe('Bắt đầu trong khung', () => {
  it('AC-02-01 (UI): nhập "Thêm validate email", chọn implement, Bắt đầu → session đúng, mở ở khung chính và được chọn trong sidebar', async () => {
    installFakeLayout();
    const settings = seededSettings({ lastScreen: 'sessions', selectedProjectId: WEB });
    const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW] });
    const project = { id: WEB, name: 'web-shop', path: 'C:\\src\\web-shop' };
    const { engine } = await renderInShell({
      ...settings.handlers,
      ...createFakeProjects().handlers,
      ...createFakeAgents().handlers,
      ...ns.handlers,
      'session.tree': () => fakeTree({ projects: [{ project, roots: [fakeNode(1, { title: 'Session cũ' })] }] }),
      'session.get': ({ sessionId }) => ns.created.find((s) => s.id === sessionId) ?? fakeSession(),
    });
    await screen.findByRole('treeitem', { name: /Session cũ/ });
    const user = userEvent.setup();
    await user.keyboard('{Control>}n{/Control}');
    await user.click(await screen.findByRole('radio', { name: /Thực hiện một thay đổi/ }));
    await user.type(request(), 'Thêm validate email');
    await enabled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const s = ns.created[0];
    expect(s).toMatchObject({ request: 'Thêm validate email', title: 'Thêm validate email', projectId: WEB, workflow: { id: 'implement' } });
    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: WEB, parentId: null, node: fakeNode(2, { id: s?.id ?? '', title: s?.title ?? '', state: 'running', workflowId: 'implement' }) }]));
    expect(await screen.findByRole('treeitem', { name: /Thêm validate email/, selected: true })).toBeTruthy();
    expect(await within(screen.getByRole('main')).findByRole('heading', { name: 'Thêm validate email' })).toBeTruthy();
  });
});
