// @vitest-environment jsdom
import type { AgentResolution, ProviderStatus, SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeChatResolution, fakeProvider } from '../fake/agents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { agentOptions } from './agentOptions.ts';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

function setup(providers: ProviderStatus[], resolution: AgentResolution = fakeChatResolution()) {
  const engine = createFakeEngine();
  let current: SessionDetail = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', agent: { provider: 'claude', model: 'sonnet' } });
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

describe('chọn provider + model của chat (T-04-21)', () => {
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
