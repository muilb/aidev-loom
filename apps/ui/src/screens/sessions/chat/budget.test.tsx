// @vitest-environment jsdom
import { type SessionDetail, settingsView } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSettings } from '../fake/engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { budgetCap, needsBudgetAnswer, proposeRaise, validateRaise } from './budget.ts';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const EXCEEDED: Partial<SessionDetail> = {
  state: 'failed',
  stateReason: 'budget_exceeded',
  resumable: true,
  budget: { tokens: 300_000, turns: 40, minutes: null },
  usage: { tokens: 300_000, turns: 12, minutes: 3, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
};

function setup(patch: Partial<SessionDetail> = EXCEEDED, sessionCap = { tokens: 1_000_000, turns: 100, minutes: 240 }) {
  const engine = createFakeEngine();
  let current = fakeSession({ chat: true, ...patch });
  const settings = fakeSettings();
  settings.budget.session = sessionCap;
  settings.budget.chat = { tokens: 100_000, turns: 40, minutes: null };
  engine.handle('settings.get', () => settingsView(settings));
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map());
  engine.handle('session.resume', ({ budget }) => {
    current = { ...current, state: 'waiting', waitingFor: 'input', stateReason: null, budget: { ...current.budget, ...budget } };
    return { session: current };
  });
  return renderWithEngine(<ChatPane sessionId={current.id} />, { engine });
}

const prompt = () => screen.findByRole('region', { name: 'Chat đã chạm trần budget' });

describe('Chat chạm trần budget (F04 R9)', () => {
  it('AC-04-10: kiểm tra giá trị — chỉ tăng, không vượt trần (trần project / app)', () => {
    expect(needsBudgetAnswer({ state: 'failed', stateReason: 'budget_exceeded', resumable: true })).toBe(true);
    expect(needsBudgetAnswer({ state: 'failed', stateReason: 'step_failed', resumable: true })).toBe(false);
    expect(budgetCap({ tokens: 5_000_000, turns: 50 })).toEqual({ tokens: 5_000_000, turns: 50 });
    expect(budgetCap(undefined)).toEqual({ tokens: 2_000_000, turns: 200 });
    expect(validateRaise('200000', 300_000, 1_000_000)).toEqual({ error: 'not_higher' });
    expect(validateRaise('1000001', 300_000, 1_000_000)).toEqual({ error: 'over_cap' });
    expect(validateRaise('abc', 300_000, 1_000_000)).toEqual({ error: 'not_number' });
    expect(validateRaise('600000', 300_000, 1_000_000)).toEqual({ value: 600_000 });
  });

  it('AC-04-10: chạm trần → hỏi tăng / kết thúc; ô tăng vượt trần → lỗi tại trường, nút vô hiệu; tăng hợp lệ → session.resume({budget})', async () => {
    const user = userEvent.setup();
    const { engine } = setup();
    const box = within(await prompt());
    const tokens = box.getByRole('textbox', { name: 'Token tối đa' });
    await waitFor(() => expect((tokens as HTMLInputElement).value).toBe('600.000'));
    await user.clear(tokens);
    await user.type(tokens, '1500000');
    expect(tokens.getAttribute('aria-invalid')).toBe('true');
    expect(box.getByText('Vượt trần 1.000.000.')).toBeTruthy();
    expect((box.getByRole('button', { name: 'Tăng budget và tiếp tục' }) as HTMLButtonElement).disabled).toBe(true);

    await user.clear(tokens);
    await user.type(tokens, '900000');
    await user.click(box.getByRole('button', { name: 'Tăng budget và tiếp tục' }));
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'session.resume')?.input).toEqual({ sessionId: fakeSession({ chat: true }).id, budget: { tokens: 900_000, turns: 80 } }));
    // Engine đưa chat về rảnh → hộp biến mất, ô nhập gửi được.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Chat đã chạm trần budget' })).toBeNull());
  });

  it('AC-04-10, F12 R9: trần nâng trong Settings quá 2.000.000 → tăng được tới trần đang đặt', async () => {
    const user = userEvent.setup();
    const { engine } = setup({ ...EXCEEDED, budget: { tokens: 2_000_000, turns: 200, minutes: null } }, { tokens: 5_000_000, turns: 200, minutes: 240 });
    const box = within(await prompt());
    const tokens = box.getByRole('textbox', { name: 'Token tối đa' });
    await waitFor(() => expect((tokens as HTMLInputElement).value).toBe('4.000.000'));
    await user.clear(tokens);
    await user.type(tokens, '5000001');
    expect(box.getByText('Vượt trần 5.000.000.')).toBeTruthy();
    await user.clear(tokens);
    await user.type(tokens, '5000000');
    await user.click(box.getByRole('button', { name: 'Tăng budget và tiếp tục' }));
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'session.resume')?.input).toMatchObject({ budget: { tokens: 5_000_000, turns: 200 } }));
  });

  it('F12 R9: trần đổi ở cửa sổ khác → mở lại hộp tăng budget thì đọc trần mới', async () => {
    const user = userEvent.setup();
    const cap = { tokens: 1_000_000, turns: 100, minutes: 240 };
    setup(EXCEEDED, cap);
    expect(await screen.findByText('Trần: 1.000.000')).toBeTruthy();
    cap.tokens = 3_000_000;
    await user.click(screen.getByRole('button', { name: 'Kết thúc' }));
    await user.click(screen.getByRole('button', { name: 'Tăng budget…' }));
    expect(await screen.findByText('Trần: 3.000.000')).toBeTruthy();
  });

  it('F12 R9: trần đã hạ dưới budget hiện tại → trường đó giữ nguyên (không lỗi), vẫn tăng được trường kia', async () => {
    expect(proposeRaise({ tokens: 300_000, turns: 40 }, { tokens: 200_000, turns: 60 })).toEqual({ tokens: 300_000, turns: 60 });
    expect(validateRaise('300000', 300_000, 200_000)).toEqual({ value: 300_000 });
    expect(validateRaise('300001', 300_000, 200_000)).toEqual({ error: 'over_cap' });
    const user = userEvent.setup();
    const { engine } = setup(EXCEEDED, { tokens: 200_000, turns: 60, minutes: 240 });
    const box = within(await prompt());
    await waitFor(() => expect((box.getByRole('textbox', { name: 'Số lượt tối đa' }) as HTMLInputElement).value).toBe('60'));
    await user.click(box.getByRole('button', { name: 'Tăng budget và tiếp tục' }));
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'session.resume')?.input).toMatchObject({ budget: { tokens: 300_000, turns: 60 } }));
  });

  it('F04 R9: "Kết thúc" không gọi lệnh nào, chat giữ failed; mở lại được bằng "Tăng budget…"', async () => {
    const user = userEvent.setup();
    const { engine } = setup();
    const before = engine.calls.length;
    await user.click(within(await prompt()).getByRole('button', { name: 'Kết thúc' }));
    expect(screen.queryByRole('region', { name: 'Chat đã chạm trần budget' })).toBeNull();
    // Không command nào (chỉ query đọc: session.get, settings.get, agents.resolve…).
    const COMMANDS = ['session.resume', 'session.cancel', 'session.cancelTurn', 'session.archive', 'input.submit', 'chat.setAgent'];
    expect(engine.calls.slice(before).filter((c) => COMMANDS.includes(c.name))).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Tăng budget…' }));
    expect(await prompt()).toBeTruthy();
  });
});
