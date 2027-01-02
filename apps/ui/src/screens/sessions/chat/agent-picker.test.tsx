// @vitest-environment jsdom
import { ApiFailure, apiError, type AgentResolution, type ProjectConfigOutput, type ProjectSettingsV2, type ProviderStatus, type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeChatResolution, fakeProvider } from '../fake/agents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { FAKE_PROJECT_IDS, fakeProject } from '../../projects/fake.ts';
import { createFakeSettings } from '../../settings/fake.ts';
import { agentOptions, chatLimits } from './agentOptions.ts';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

function setup(providers: ProviderStatus[], resolution: AgentResolution = fakeChatResolution(), projectId: string | null = null) {
  const engine = createFakeEngine();
  let current: SessionDetail = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', agent: { provider: 'claude', model: 'sonnet' }, projectId });
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map());
  engine.handle('agents.resolve', () => ({ roles: [resolution] }));
  engine.handle('providers.status', () => ({ items: providers }));
  engine.handle('chat.setAgent', ({ provider, model }) => {
    current = { ...current, agent: { provider, model } };
    return { session: current };
  });
  renderWithEngine(<ChatPane sessionId={current.id} />, { engine });
  return { engine, user: userEvent.setup() };
}

/** Codex như manifest thật: không ép được phạm vi đọc (`readScope: 'none'`). */
function codex(opts: { loggedIn?: boolean } = {}): ProviderStatus {
  const p = fakeProvider('codex', { ...opts, models: [{ id: 'gpt-6-luna', family: 'gpt-6', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' }] });
  return { ...p, manifest: { ...p.manifest, capabilities: { ...p.manifest.capabilities, readScope: 'none' } } };
}

const PID = FAKE_PROJECT_IDS.webShop;
function config(restrict: ProjectConfigOutput['teamConstraints']['restrict'] = {}, problems: ProjectConfigOutput['problems'] | null = []): ProjectConfigOutput {
  return {
    teamConstraints: { requires: null, restrict, source: {}, teamConfigSha: null },
    guards: { items: [], errors: [] },
    roles: { items: [], errors: [] },
    files: [],
    ...(problems ? { problems } : {}),
  };
}

/** Chat trong project `web-shop`, app `security.readScope: worktree`. */
function setupProject(providers: ProviderStatus[], settings: Partial<ProjectSettingsV2>, cfg = config()) {
  const r = setup(providers, fakeChatResolution(), PID);
  const project = fakeProject({ id: PID, name: 'web-shop', path: 'D:\\repos\\web shop' });
  project.settings = { ...project.settings, ...settings };
  r.engine.handle('settings.get', createFakeSettings().handlers['settings.get']);
  r.engine.handle('projects.list', () => ({ items: [{ project, running: 0, waiting: 0 }] }));
  r.engine.handle('project.config', () => cfg);
  return r;
}

const comboName = { name: 'Provider và model của chat' };

describe('chọn provider + model của chat (T-04-21)', () => {
  it('T-16-62: chưa có danh sách model nào → khung chat vẫn dùng được, ô chọn báo đang đọc, đọc xong thì tự có đủ', async () => {
    const reading: ProviderStatus = { ...fakeProvider('claude', { models: [] }), modelsPending: true, modelsReadAt: null };
    const { engine } = setup([reading]);
    const select = await screen.findByRole('combobox', { name: 'Provider và model của chat' });
    expect(await within(select).findByRole('option', { name: 'Đang đọc danh sách model…' })).toHaveProperty('disabled', true);
    engine.handle('providers.status', () => ({ items: [fakeProvider('claude')] }));
    await waitFor(() => expect(within(select).queryByRole('option', { name: 'Đang đọc danh sách model…' })).toBeNull(), { timeout: 3000 });
  });

  it('F04 R6, §5 (T-04-39): ô chọn ở trong khung ô nhập, ngay trước nút Gửi; header không còn ô chọn; đổi agent không gửi tin đang gõ', async () => {
    const { engine, user } = setup([fakeProvider('claude')]);
    const select = (await screen.findByRole('combobox', comboName)) as HTMLSelectElement;
    const input = screen.getByRole('textbox', { name: 'Tin nhắn' });
    const box = input.parentElement as HTMLElement;
    expect([...box.querySelectorAll('textarea, select, button')]).toEqual([input, screen.getByRole('button', { name: 'Đính kèm ảnh hoặc file chữ' }), select, screen.getByRole('button', { name: 'Gửi' })]);
    expect(document.querySelector('header select')).toBeNull();
    await user.type(input, 'đang gõ dở');
    await waitFor(() => expect(within(select).getByRole('option', { name: 'claude · opus' })).toBeTruthy());
    await user.selectOptions(select, 'claude/opus');
    expect(await screen.findByText('Áp dụng từ lượt sau.')).toBeTruthy();
    expect(input).toHaveProperty('value', 'đang gõ dở');
    expect(engine.calls.some((c) => c.name === 'input.submit')).toBe(false);
  });

  it('AC-04-07 (UI): đổi claude/sonnet → claude/opus gọi chat.setAgent, báo áp dụng từ lượt sau', async () => {
    const { engine, user } = setup([fakeProvider('claude')]);
    const select = (await screen.findByRole('combobox', { name: 'Provider và model của chat' })) as HTMLSelectElement;
    await waitFor(() => expect(within(select).getByRole('option', { name: 'claude · opus' })).toBeTruthy());
    expect(select.value).toBe('claude/sonnet');
    await user.selectOptions(select, 'claude/opus');
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'chat.setAgent')).toBe(true));
    expect(engine.calls.find((c) => c.name === 'chat.setAgent')?.input).toMatchObject({ provider: 'claude', model: 'opus' });
    expect(await screen.findByText('Áp dụng từ lượt sau.')).toBeTruthy();
    await waitFor(() => expect(select.value).toBe('claude/opus'));
  });

  it('F04 R6: provider chưa đăng nhập hoặc bị nhóm giới hạn → khoá, có lý do', async () => {
    setup(
      [fakeProvider('claude'), fakeProvider('codex', { loggedIn: false })],
      fakeChatResolution({ skipped: [{ ref: { provider: 'claude', model: 'opus' }, reason: 'team_restricted' }] }),
    );
    const select = await screen.findByRole('combobox', { name: 'Provider và model của chat' });
    const codex = await within(select).findByRole('option', { name: 'codex · sonnet — chưa đăng nhập' });
    expect((codex as HTMLOptionElement).disabled).toBe(true);
    const opus = within(select).getByRole('option', { name: 'claude · opus — bị nhóm giới hạn' });
    expect((opus as HTMLOptionElement).disabled).toBe(true);
  });

  it('agentOptions: mục đang dùng luôn có; lý do resolve thắng trạng thái đăng nhập', () => {
    const opts = agentOptions(undefined, [], { provider: 'claude', model: 'haiku' });
    expect(opts).toEqual([{ provider: 'claude', model: 'haiku', disabledReason: null }]);
    const r = agentOptions(fakeChatResolution({ skipped: [{ ref: { provider: 'claude', model: 'sonnet' }, reason: 'team_restricted' }], selected: null }), [fakeProvider('claude')], null);
    expect(r.find((o) => o.model === 'sonnet')?.disabledReason).toBe('team_restricted');
  });
});

describe('chat có Codex (T-04-29)', () => {
  it('AC-04-07 (UI): project chỉ cho đọc trong worktree → codex khoá, lý do "không ép được phạm vi đọc"', async () => {
    const { engine } = setupProject([fakeProvider('claude'), codex()], {});
    const select = await screen.findByRole('combobox', comboName);
    const opt = await within(select).findByRole('option', { name: 'codex · gpt-6-luna — không ép được phạm vi đọc' });
    expect((opt as HTMLOptionElement).disabled).toBe(true);
    expect(engine.calls.some((c) => c.name === 'chat.setAgent')).toBe(false);
  });

  it('AC-04-07 (UI): project bật provider không ép được phạm vi đọc → chọn codex gọi chat.setAgent, báo áp dụng từ lượt sau', async () => {
    const { engine, user } = setupProject([fakeProvider('claude'), codex()], { allowUnscopedProviders: true });
    const select = (await screen.findByRole('combobox', comboName)) as HTMLSelectElement;
    await waitFor(() => expect((within(select).getByRole('option', { name: 'codex · gpt-6-luna' }) as HTMLOptionElement).disabled).toBe(false));
    await user.selectOptions(select, 'codex/gpt-6-luna');
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'chat.setAgent')?.input).toMatchObject({ provider: 'codex', model: 'gpt-6-luna' }));
    expect(await screen.findByText('Áp dụng từ lượt sau.')).toBeTruthy();
  });

  it('F04 R6: nhóm chỉ cho claude → codex khoá vì bị nhóm giới hạn, kể cả khi đã mở phạm vi đọc', async () => {
    setupProject([fakeProvider('claude'), codex()], { readScope: 'unrestricted' }, config({ providers: ['claude'] }));
    const select = await screen.findByRole('combobox', comboName);
    const opt = await within(select).findByRole('option', { name: 'codex · gpt-6-luna — bị nhóm giới hạn' });
    expect((opt as HTMLOptionElement).disabled).toBe(true);
  });

  it('F04 R6: codex chưa đăng nhập → khoá, lý do chưa đăng nhập', async () => {
    setupProject([fakeProvider('claude'), codex({ loggedIn: false })], { readScope: 'unrestricted' });
    const select = await screen.findByRole('combobox', comboName);
    expect(((await within(select).findByRole('option', { name: 'codex · gpt-6-luna — chưa đăng nhập' })) as HTMLOptionElement).disabled).toBe(true);
  });

  it('engine từ chối (phạm vi đọc của session chặt hơn) → báo lý do của engine, mục đó khoá, agent giữ nguyên', async () => {
    const { engine, user } = setupProject([fakeProvider('claude'), codex()], { readScope: 'unrestricted' });
    engine.handle('chat.setAgent', ({ provider, model }) => {
      throw new ApiFailure(apiError('validation_failed', 'fake', { reason: 'agent_unavailable', agentErrors: { assistant: [{ ref: { provider, model }, reason: 'read_scope' }] } }));
    });
    const select = (await screen.findByRole('combobox', comboName)) as HTMLSelectElement;
    await waitFor(() => expect((within(select).getByRole('option', { name: 'codex · gpt-6-luna' }) as HTMLOptionElement).disabled).toBe(false));
    await user.selectOptions(select, 'codex/gpt-6-luna');
    expect(await screen.findByText('Không đổi được model: không ép được phạm vi đọc.')).toBeTruthy();
    expect(((await within(select).findByRole('option', { name: 'codex · gpt-6-luna — không ép được phạm vi đọc' })) as HTMLOptionElement).disabled).toBe(true);
    expect(select.value).toBe('claude/sonnet');
  });

  it('T-12-81: project.yaml hỏng → Codex khoá; sửa xong thì tự mở lại, kể cả khi lần chọn agent trước đó cũng khoá nó', async () => {
    const codexRef = { provider: 'codex', model: 'gpt-6-luna' };
    const cfg = config({}, [{ source: 'local', file: '.aidev/project.yaml', reason: 'invalid', message: 'x' }]);
    const { engine } = setupProject([fakeProvider('claude'), codex()], { readScope: 'unrestricted' }, cfg);
    let skipped: AgentResolution['skipped'] = [{ ref: codexRef, reason: 'read_scope' }];
    engine.handle('agents.resolve', () => ({ roles: [{ ...fakeChatResolution(), skipped }] }));
    const select = await screen.findByRole('combobox', comboName);
    const option = () => within(select).getByRole('option', { name: /gpt-6-luna/ }) as HTMLOptionElement;
    await waitFor(() => expect(option().disabled).toBe(true));
    cfg.problems = [];
    skipped = [];
    engine.handle('project.config', () => structuredClone(cfg));
    await waitFor(() => expect(option().disabled).toBe(false), { timeout: 9_000 });
  }, 20_000);

  it('chatLimits: cùng luật engine — project ghi đè app, nhóm chỉ siết, project.yaml không đọc được → chặt nhất, thiếu dữ liệu → không kết luận', () => {
    const base = fakeProject({ id: PID, name: 'p', path: 'D:\\p' }).settings;
    const s = (patch: Partial<ProjectSettingsV2>) => ({ ...base, ...patch });
    expect(chatLimits(false, 'unrestricted', undefined, undefined)).toEqual({ providers: null, unscopedOk: true });
    expect(chatLimits(false, 'worktree', undefined, undefined)).toEqual({ providers: null, unscopedOk: false });
    expect(chatLimits(false, undefined, undefined, undefined)).toEqual({});
    expect(chatLimits(true, 'unrestricted', s({}), config())).toEqual({ providers: null, unscopedOk: true });
    expect(chatLimits(true, 'unrestricted', s({ readScope: 'worktree' }), config())).toEqual({ providers: null, unscopedOk: false });
    expect(chatLimits(true, 'worktree', s({ readScope: 'unrestricted' }), config({ minReadScope: 'worktree' }))).toEqual({ providers: null, unscopedOk: false });
    expect(chatLimits(true, 'worktree', s({ allowUnscopedProviders: true }), config({ allowUnscopedProviders: false }))).toEqual({ providers: null, unscopedOk: false });
    expect(chatLimits(true, 'worktree', s({ allowUnscopedProviders: true }), config())).toEqual({ providers: null, unscopedOk: true });
    const bad = config({}, [{ source: 'team', file: '.aidev/project.yaml', reason: 'invalid', message: 'x' }]);
    expect(chatLimits(true, 'unrestricted', s({ allowUnscopedProviders: true }), bad)).toEqual({ providers: null, unscopedOk: false });
    // Engine chưa điền `problems` / chưa tải cấu hình → không kết luận (trừ khi cài đặt đã chặt nhất).
    expect(chatLimits(true, 'unrestricted', s({}), config({}, null))).toEqual({ providers: null });
    expect(chatLimits(true, 'unrestricted', s({}), undefined)).toEqual({});
    expect(chatLimits(true, 'worktree', s({}), undefined)).toEqual({ unscopedOk: false });
    expect(chatLimits(true, undefined, s({}), config())).toEqual({ providers: null });
  });
});
