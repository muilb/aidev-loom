// @vitest-environment jsdom
import type { SessionDetail } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane, chatCanSend } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

function setup(initial: SessionDetail, lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  let current = initial;
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map());
  engine.handle('input.submit', () => {
    current = { ...current, state: 'running', waitingFor: null };
    return { session: current };
  });
  engine.handle('session.cancelTurn', () => ({ session: current }));
  const r = renderWithEngine(<ChatPane sessionId={initial.id} />, { engine, lng });
  const push = (patch: Partial<SessionDetail>) => {
    current = { ...current, ...patch };
    act(() => engine.emit(`session:${initial.id}`, [{ type: 'session', session: current }]));
  };
  return { ...r, push };
}

const idleChat = () => fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' });
const submits = (engine: ReturnType<typeof createFakeEngine>) => engine.calls.filter((c) => c.name === 'input.submit');

describe('khung chat (T-04-20)', () => {
  it('F04 R2b: giữa hai lượt hiện ○ rảnh, không có Dừng lượt, không có Dừng session ở header', async () => {
    const { container } = setup(idleChat());
    await screen.findByRole('textbox', { name: 'Tin nhắn' });
    expect(container.querySelector('.ch-status')?.textContent).toBe('○ rảnh');

    expect(screen.queryByRole('button', { name: 'Dừng lượt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dừng' })).toBeNull();
  });

  it('F04 R4: Enter gửi, Shift+Enter xuống dòng (phím từ contracts/shortcuts.ts)', async () => {
    const { engine } = setup(idleChat());
    const box = await screen.findByRole('textbox', { name: 'Tin nhắn' });
    const user = userEvent.setup();
    await user.type(box, 'dòng 1{Shift>}{Enter}{/Shift}dòng 2');
    expect((box as HTMLTextAreaElement).value).toBe('dòng 1\ndòng 2');
    expect(submits(engine)).toHaveLength(0);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(submits(engine)).toHaveLength(1));
    expect(submits(engine)[0]?.input).toMatchObject({ text: 'dòng 1\ndòng 2' });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
  });

  it('F04 R4: Enter khi đang gõ IME (tiếng Nhật) không gửi', async () => {
    const { engine } = setup(idleChat(), 'ja');
    const box = await screen.findByRole('textbox', { name: 'メッセージ' });
    fireEvent.change(box, { target: { value: 'にほんご' } });
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(submits(engine)).toHaveLength(0);
  });

  it('AC-04-04 (UI): đang trả lời → ▶ đang trả lời + nút Dừng lượt gọi session.cancelTurn; không gửi được tin mới', async () => {
    const { engine, push } = setup(idleChat());
    await screen.findByRole('textbox', { name: 'Tin nhắn' });
    push({ state: 'running', waitingFor: null });
    const stop = await screen.findByRole('button', { name: 'Dừng lượt' });
    expect(screen.getByText('đang trả lời')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Gửi' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.setup().click(stop);
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.cancelTurn')).toBe(true));
    push({ state: 'waiting', waitingFor: 'input' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Dừng lượt' })).toBeNull());
  });

  it('AC-04-02 (UI): chatCanSend chỉ khi waiting(input)', () => {
    expect(chatCanSend({ state: 'waiting', waitingFor: 'input' })).toBe(true);
    expect(chatCanSend({ state: 'running', waitingFor: null })).toBe(false);
    expect(chatCanSend({ state: 'failed', waitingFor: null })).toBe(false);
  });
});
