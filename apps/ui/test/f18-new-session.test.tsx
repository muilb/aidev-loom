// @vitest-environment jsdom
// F18 R4, R5, R10, R11, R20, R21 ở hộp thoại Session mới, với engine giả.
import { ApiFailure, apiError, type AttachmentRef, type ProviderStatus, type SessionDetail, type WorkflowPreview, type WorkflowSummary } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFakeAttachments } from '../src/components/attachments/fake.ts';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialogProvider, rerunOptions, useNewSessionDialog, type NewSessionDialogApi } from '../src/dialogs/new-session/index.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { fakeProvider } from '../src/screens/sessions/fake/agents.ts';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { renderWithEngine } from '../src/screens/sessions/test-utils.tsx';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 80, 0, 0, 0, 60]);
const image = (name: string) => new File([PNG], name, { type: 'image/png' });
const text = (name: string) => new File(['dòng 1'], name, { type: 'text/plain' });
const SILENT: WorkflowSummary = { ...FAKE_CHAT_WORKFLOW, id: 'silent', title: 'Không cần yêu cầu', input: { request: 'none' } };
const TASK: WorkflowSummary = { ...FAKE_CHAT_WORKFLOW, id: 'task', title: 'Làm việc' };

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 80, height: 60, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {}, fillRect() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([PNG])));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Setup { capabilities?: Partial<ProviderStatus['models'][number]['capabilities']>; preview?: Partial<WorkflowPreview>; background?: boolean }

async function setup({ capabilities = {}, preview = {}, background = false }: Setup = {}) {
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, TASK, SILENT] });
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeProjects().handlers, ...ns.handlers } });
  const drafts = registerFakeAttachments(engine);
  const claude = fakeProvider('claude');
  const models = claude.models.map((m, i) => (i === 0 ? { ...m, id: 'claude-sonnet-5-5', capabilities: { ...m.capabilities, ...capabilities } } : m));
  engine.handle('providers.status', () => ({ items: [{ ...claude, models }] }));
  engine.handle('workflow.preview', (input) => ({ ...(ns.handlers['workflow.preview'](input) as WorkflowPreview), ...preview }));
  let api: NewSessionDialogApi | undefined;
  const Grab = () => ((api = useNewSessionDialog()), null);
  const pending = vi.fn();
  renderWithEngine(<NewSessionDialogProvider onOpenSecurity={() => {}} {...(background && { onPending: pending })}><Grab /></NewSessionDialogProvider>, { engine });
  const user = userEvent.setup();
  const picker = () => document.querySelector<HTMLInputElement>('input[type=file]') as HTMLInputElement;
  const sent = () => engine.calls.filter((c) => c.name === 'session.create').map((c) => (c.input as { attachments?: string[] }).attachments);
  return { engine, drafts, ns, user, picker, sent, pending, open: (o?: Parameters<NewSessionDialogApi['open']>[0]) => waitFor(() => (api as NewSessionDialogApi).open(o)) };
}
const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: /Yêu cầu/ });
const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const ready = () => waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
const chips = () => within(screen.queryByRole('list', { name: 'File đính kèm' }) ?? document.createElement('ul')).queryAllByRole('listitem').map((li) => li.textContent);
const ref = (id: string, name: string, state: AttachmentRef['state'] = 'kept'): AttachmentRef => ({ id, name, state, kind: 'text', bytes: 2048 });

/** Đính kèm đã gửi ở session cũ, engine giả còn giữ. */
function sentFile(drafts: Awaited<ReturnType<typeof setup>>['drafts'], n: number, name: string): AttachmentRef {
  const id = `01J00000000000000000CTD00${n}`;
  drafts.set(id, { kind: 'text', attachment: { id, name, bytes: 2048, kind: 'text', mediaType: 'text/plain', chars: 6, masked: 0, encoding: 'utf-8' }, text: 'dòng 1' });
  return ref(id, name);
}

describe('gửi kèm yêu cầu (F18 R4, R5)', () => {
  it('chọn file → gửi mã bản nháp theo thứ tự; chưa có chữ thì vẫn chưa bắt đầu được', async () => {
    const { open, user, picker, sent, drafts } = await setup();
    await open();
    await box();
    await user.upload(picker(), [image('a.png'), text('b.txt')]);
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await user.type(await box(), 'sửa giúp');
    await ready();
    const ids = [...drafts.keys()];
    await user.click(start());
    await waitFor(() => expect(sent()).toEqual([ids]));
  });

  it('không có đính kèm → `session.create` không có trường `attachments`', async () => {
    const { open, user, engine } = await setup();
    await open();
    await user.type(await box(), 'chào');
    await ready();
    await user.click(start());
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.create')).toBe(true));
    expect(engine.calls.find((c) => c.name === 'session.create')?.input).not.toHaveProperty('attachments');
  });

  it.each([true, false])('AC-18-03: tạo lỗi → chữ và đủ đính kèm còn nguyên, bấm lại là gửi được (tạo nền: %s)', async (background) => {
    const { open, user, picker, engine, ns, sent, drafts, pending } = await setup({ background });
    const create = ns.handlers['session.create'];
    engine.handle('session.create', async () => Promise.reject(new ApiFailure(apiError('internal', 'fake'))));
    await open();
    await user.type(await box(), 'sửa giúp');
    await user.upload(picker(), [image('a.png'), text('b.txt')]);
    await ready();
    await user.click(start());
    expect((await screen.findByRole('alert')).textContent).toContain('Không tạo được session');
    expect(pending).toHaveBeenCalledTimes(background ? 1 : 0);
    expect([(await box()).value, chips().length]).toEqual(['sửa giúp', 2]);
    const ids = [...drafts.keys()];
    expect(ids).toHaveLength(2);
    engine.handle('session.create', create);
    await ready();
    await user.click(start());
    await waitFor(() => expect(sent()).toEqual([ids, ids]));
  });

  it('engine không còn bản nháp → câu báo riêng, không phải mã lỗi', async () => {
    const { open, user, engine } = await setup();
    engine.handle('session.create', () => { throw new ApiFailure(apiError('validation_failed', 'x', { reason: 'unknown_attachment' })); });
    await open();
    await user.type(await box(), 'chào');
    await ready();
    await user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe('Không gửi được file đính kèm. Hãy bỏ ra, đính kèm lại rồi bấm Bắt đầu.');
  });

  it('R5: workflow không nhận yêu cầu → không có chỗ đính kèm, không gửi file; đổi lại thì file còn đó', async () => {
    const { open, user, picker, sent } = await setup();
    await open();
    await box();
    await user.upload(picker(), text('b.txt'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    await user.click(screen.getByRole('radio', { name: /Không cần yêu cầu/ }));
    expect(document.querySelector('input[type=file]')).toBeNull();
    await user.click(screen.getByRole('radio', { name: /Làm việc/ }));
    await waitFor(() => expect(chips()).toHaveLength(1));
    await user.click(screen.getByRole('radio', { name: /Không cần yêu cầu/ }));
    await ready();
    await user.click(start());
    await waitFor(() => expect(sent()).toEqual([undefined]));
  });
});

describe('bỏ bản nháp khi không còn ai giữ (F18 R18)', () => {
  /** Hộp thoại có một file đã nhận. */
  async function withFile(env: Awaited<ReturnType<typeof setup>>, name = 'b.txt') {
    await env.open();
    await box();
    await env.user.upload(env.picker(), text(name));
    await waitFor(() => expect(env.drafts.size).toBe(1));
    await waitFor(() => expect(chips()).toHaveLength(1));
  }

  it.each([
    ['Huỷ', (user: Awaited<ReturnType<typeof setup>>['user']) => user.click(screen.getByRole('button', { name: /Huỷ/ }))],
    ['Esc', (user: Awaited<ReturnType<typeof setup>>['user']) => user.keyboard('{Escape}')],
  ])('đóng bằng %s → engine không còn giữ bản nháp nào', async (_, close) => {
    const env = await setup();
    await withFile(env);
    await close(env.user);
    await waitFor(() => expect(env.drafts.size).toBe(0));
  });

  it('đóng khi đang đọc file → đọc xong cũng bỏ', async () => {
    const env = await setup();
    let finish = () => {};
    const removed: string[] = [];
    const attachment = { id: '01J00000000000000000ATT900', name: 'b.txt', bytes: 1, kind: 'text' as const, mediaType: 'text/plain' as const, chars: 1, masked: 0, encoding: 'utf-8' as const };
    env.engine.handle('attachment.add', () => new Promise((done) => (finish = () => done({ attachment }))));
    env.engine.handle('attachment.remove', ({ id }) => (removed.push(id), { ok: true }));
    await env.open();
    await box();
    await env.user.upload(env.picker(), text('b.txt'));
    await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'attachment.add')).toBe(true));
    await env.user.keyboard('{Escape}');
    finish();
    await waitFor(() => expect(removed).toEqual([attachment.id]));
  });

  it('mở lại với nội dung khác khi đang mở → bỏ bản nháp của nội dung cũ', async () => {
    const env = await setup();
    await withFile(env);
    await env.open({ request: 'việc khác' });
    await waitFor(() => expect(env.drafts.size).toBe(0));
    expect(chips()).toEqual([]);
  });

  it('đóng để mở màn khác theo lời nhắc → giữ bản nháp; quay lại thì file còn đó, đóng hẳn mới bỏ', async () => {
    const env = await setup();
    env.engine.handle('session.create', () => { throw new ApiFailure(apiError('audit_unavailable', 'fake', { reason: 'no_safe_storage' })); });
    await withFile(env);
    await env.user.type(await box(), 'chào');
    await ready();
    await env.user.click(start());
    await env.user.click(await screen.findByRole('button', { name: /Bảo mật/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(env.drafts.size).toBe(1);
    await env.open();
    await box();
    expect([chips().length, env.drafts.size]).toEqual([1, 1]);
    await env.user.keyboard('{Escape}');
    await waitFor(() => expect(env.drafts.size).toBe(0));
  });

  it('tạo nền: giữ tới khi engine trả lời, kể cả khi workflow không nhận yêu cầu nên file không được gửi', async () => {
    const env = await setup({ background: true });
    let finish = () => {};
    const create = env.ns.handlers['session.create'];
    env.engine.handle('session.create', (input) => new Promise((done) => (finish = () => done(create(input) as never))));
    await withFile(env);
    await env.user.click(screen.getByRole('radio', { name: /Không cần yêu cầu/ }));
    await ready();
    await env.user.click(start());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(env.sent()).toEqual([undefined]));
    expect(env.drafts.size).toBe(1);
    finish();
    await waitFor(() => expect(env.drafts.size).toBe(0));
  });
});

describe('Xem trước và model không nhận ảnh (F18 R10, R11)', () => {
  it('R10: có cách tính đã đo → tổng token ảnh ở Xem trước; chưa có → không hiện dòng đó', async () => {
    const measured = await setup({ capabilities: { image: true, imageTokens: { patch: 10, maxEdge: 2000, maxTokens: 5000 } } });
    await measured.open();
    await box();
    await measured.user.upload(measured.picker(), [image('a.png'), image('b.png')]);
    expect((await screen.findByText('Ảnh đính kèm')).nextElementSibling?.textContent).toBe('~96 token');
    cleanup();
    const other = await setup({ capabilities: { image: true } });
    await other.open();
    await box();
    await other.user.upload(other.picker(), image('a.png'));
    await waitFor(() => expect(chips()).toEqual(['a.png80×60']));
    expect(screen.queryByText('Ảnh đính kèm')).toBeNull();
  });

  it('AC-18-08: model đang chọn không nhận ảnh → khoá Bắt đầu, nêu model và vai trò; bỏ ảnh ra thì mở; file chữ không bị khoá', async () => {
    const { open, user, picker } = await setup({ capabilities: { image: false } });
    await open();
    await user.type(await box(), 'xem');
    await user.upload(picker(), [image('a.png'), text('b.txt')]);
    expect(await screen.findByText('Model claude-sonnet-5-5 của vai trò assistant không nhận ảnh. Hãy bỏ ảnh ra hoặc đổi model.')).toBeTruthy();
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Bỏ a.png ra' }));
    await ready();
    expect(document.activeElement).toBe(await box());
  });

  it('R11, R12: vai trò không nhận yêu cầu thì model của nó không làm khoá', async () => {
    const { open, user, picker } = await setup({ capabilities: { image: false }, preview: { requestRoles: ['planner'] } });
    await open();
    await user.type(await box(), 'xem');
    await user.upload(picker(), image('a.png'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    await ready();
  });
});

describe('dùng lại đính kèm (F18 R20, R21)', () => {
  it('AC-18-16: Chạy lại → file còn thì chép sẵn, file đã dọn thì nêu tên và vẫn tạo được', async () => {
    const { open, user, drafts, sent } = await setup();
    const kept = sentFile(drafts, 1, 'loi.txt');
    const lost = ref('01J00000000000000000CTD009', 'mat.txt');
    const session: SessionDetail = { ...fakeSession({}), projectId: null, workflow: { ...fakeSession({}).workflow, id: 'task' }, request: 'sửa', params: {}, attachments: [kept, lost, ref('01J00000000000000000CTD008', 'cu.txt', 'cleaned')] };
    await open(rerunOptions(session));
    await box();
    await waitFor(() => expect(chips()).toEqual(['loi.txt2 kB', 'mat.txtfile đã dọn', 'cu.txtfile đã dọn']));
    await ready();
    await user.click(start());
    await waitFor(() => expect(sent()).toHaveLength(1));
    const [ids] = sent();
    expect(ids).toHaveLength(1);
    expect(ids).not.toContain(kept.id);
  });

  it('file của chat: mặc định chưa chọn; chọn thì chép, bỏ chọn thì bỏ bản chép; đã dọn thì không chọn được', async () => {
    const { open, user, drafts } = await setup();
    const kept = sentFile(drafts, 1, 'loi.txt');
    await open({ request: 'làm tiếp', chatFiles: [kept, ref('01J00000000000000000CTD008', 'cu.txt', 'cleaned')] });
    const pick = await screen.findByRole('checkbox', { name: /loi\.txt/ });
    expect(chips()).toEqual([]);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /cu\.txt.*file đã dọn/ }).disabled).toBe(true);
    await user.click(pick);
    await waitFor(() => expect(chips()).toEqual(['loi.txt2 kB']));
    await user.click(pick);
    expect(chips()).toEqual([]);
    await waitFor(() => expect([...drafts.keys()]).toEqual([kept.id]));
  });

  it('chạy lại một chat: file thuộc từng tin nên chỉ đưa ra để chọn', () => {
    const chat = { ...fakeSession({ chat: true }), attachments: [ref('01J00000000000000000CTD001', 'a.txt')] };
    expect(rerunOptions(chat)).toMatchObject({ chatFiles: chat.attachments });
    expect(rerunOptions(chat)).not.toHaveProperty('attachments');
  });
});
