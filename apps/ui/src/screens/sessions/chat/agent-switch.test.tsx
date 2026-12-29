// @vitest-environment jsdom
import { ApiFailure, apiError, type AgentChoice, type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeChatResolution, fakeProvider } from '../fake/agents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const SONNET: AgentChoice = { provider: 'claude', model: 'sonnet' };
const refusal = (ref: AgentChoice) =>
  new ApiFailure(apiError('validation_failed', 'fake', { reason: 'agent_unavailable', agentErrors: { assistant: [{ ref, reason: 'not_logged_in' }] } }));

/** Engine giả như engine thật: `chat.setAgent` kiểm một lúc rồi mới lưu; lượt mở ra chạy bằng agent đang lưu. */
async function setup(patch: Partial<SessionDetail> = { state: 'waiting', waitingFor: 'input' }, lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  let current: SessionDetail = fakeSession({ chat: true, agent: SONNET, projectId: null, ...patch });
  /** Agent đã chạy mỗi lượt. */
  const ran: string[] = [];
  /** Các lần đổi đang chờ engine kiểm, theo thứ tự gọi; `null` = đổi được. */
  const checks: ((refused: ApiFailure | null) => void)[] = [];
  const openTurn = () => {
    ran.push(current.agent?.model ?? '');
    current = { ...current, state: 'running', waitingFor: null, stateReason: null, resumable: false };
    return { session: current };
  };
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map());
  engine.handle('agents.resolve', () => ({ roles: [fakeChatResolution({ remaining: [{ provider: 'claude', model: 'haiku' }] })] }));
  engine.handle('providers.status', () => ({ items: [fakeProvider('claude')] }));
  engine.handle('chat.setAgent', async ({ provider, model }) => {
    const refused = await new Promise<ApiFailure | null>((resolve) => checks.push(resolve));
    if (refused) throw refused;
    current = { ...current, agent: { provider, model } };
    return { session: current };
  });
  engine.handle('input.submit', openTurn);
  engine.handle('session.resume', openTurn);
  renderWithEngine(<ChatPane sessionId={current.id} />, { engine, lng });
  const select = await screen.findByRole<HTMLSelectElement>('combobox');
  await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
  const count = (name: string) => engine.calls.filter((c) => c.name === name).length;
  return { user: userEvent.setup(), select, box: screen.getByRole<HTMLTextAreaElement>('textbox'), ran, checks, count };
}

/** Cho mọi việc bất đồng bộ đang sẵn sàng chạy hết, để khẳng định "chưa gọi" có nghĩa. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('gửi tin ngay sau khi đổi agent (F04 R4b, R6; T-04-38)', () => {
  it('đang đổi → tin hiện ngay nhưng chưa gửi, ô chọn hiện agent mới; đổi xong thì gửi, lượt chạy bằng agent mới', async () => {
    const s = await setup();
    await s.user.selectOptions(s.select, 'claude/opus');
    expect(await screen.findByText('Đang đổi agent…')).toBeTruthy();
    expect(s.select.value).toBe('claude/opus');
    await s.user.type(s.box, 'chào opus{Enter}');
    expect(await screen.findByText('chào opus', { selector: '.tr-user-text' })).toBeTruthy();
    expect(s.box.value).toBe('');
    await settle();
    expect(s.count('input.submit')).toBe(0);

    s.checks[0]?.(null);
    await waitFor(() => expect(s.ran).toEqual(['opus']));
    expect(await screen.findByText('Áp dụng từ lượt sau.')).toBeTruthy();
    expect(screen.queryByText('Đang đổi agent…')).toBeNull();
    await waitFor(() => expect(s.select.value).toBe('claude/opus'));
  });

  it('không đổi được → không gửi bằng agent cũ, tin về lại ô nhập, báo lý do; bấm gửi lại thì gửi được', async () => {
    const s = await setup();
    await s.user.selectOptions(s.select, 'claude/opus');
    await s.user.type(s.box, 'chào opus{Enter}');
    await s.user.type(s.box, 'gõ thêm');
    s.checks[0]?.(refusal({ provider: 'claude', model: 'opus' }));

    await waitFor(() => expect(s.box.value).toBe('chào opus\ngõ thêm'));
    expect(screen.queryByText('chào opus', { selector: '.tr-user-text' })).toBeNull();
    expect(screen.getByText('Không đổi được model: chưa đăng nhập.')).toBeTruthy();
    expect(screen.getByText('Không gửi được (validation_failed).')).toBeTruthy();
    expect(s.select.value).toBe('claude/sonnet');
    await settle();
    expect(s.ran).toEqual([]);

    await s.user.click(screen.getByRole('button', { name: 'Gửi' }));
    await waitFor(() => expect(s.ran).toEqual(['sonnet']));
  });

  it('chọn liên tiếp → đổi lần lượt; tin đợi lần chọn sau cùng, lần trước bị từ chối không làm hỏng tin', async () => {
    const s = await setup();
    await s.user.selectOptions(s.select, 'claude/opus');
    await s.user.type(s.box, 'chào{Enter}');
    await s.user.selectOptions(s.select, 'claude/haiku');
    await settle();
    expect(s.checks).toHaveLength(1);
    expect(s.select.value).toBe('claude/haiku');

    s.checks[0]?.(refusal({ provider: 'claude', model: 'opus' }));
    await waitFor(() => expect(s.checks).toHaveLength(2));
    await settle();
    expect(s.count('input.submit')).toBe(0);
    expect(screen.getByText('Đang đổi agent…')).toBeTruthy();
    s.checks[1]?.(null);
    await waitFor(() => expect(s.ran).toEqual(['haiku']));
  });

  it('F04 R9b: "Tiếp tục chat" cũng đợi đổi xong, vì tin dở chạy lại bằng agent đang lưu', async () => {
    const s = await setup({ state: 'failed', stateReason: 'interrupted', resumable: true });
    await s.user.selectOptions(s.select, 'claude/opus');
    await s.user.click(screen.getByRole('button', { name: 'Tiếp tục chat' }));
    await settle();
    expect(s.count('session.resume')).toBe(0);
    s.checks[0]?.(null);
    await waitFor(() => expect(s.ran).toEqual(['opus']));
  });

  it('NFR-10: đang đổi agent, tiếng Nhật', async () => {
    const s = await setup(undefined, 'ja');
    await s.user.selectOptions(s.select, 'claude/opus');
    expect(await screen.findByText('エージェントを切り替えています…')).toBeTruthy();
  });
});
