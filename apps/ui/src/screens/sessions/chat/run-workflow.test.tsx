// @vitest-environment jsdom
import type { TranscriptEntry } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { createFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeTranscript, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';
import { lastAgentMessage } from './runWorkflow.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const text = (turn: number, t: string, type: 'text' | 'user' = 'text'): TranscriptEntry => ({
  id: `e${turn}-${t}`,
  stepRunId: '01S0000000000000000000000A',
  turn,
  ts: 0,
  item: { type, text: t },
});

describe('Chạy workflow từ chat (F04 R7)', () => {
  it('AC-04-08: tin nhắn cuối của agent = mọi đoạn text của lượt gần nhất có text', () => {
    expect(lastAgentMessage([text(1, 'cũ'), text(2, 'hỏi', 'user'), text(2, 'Phần 1'), text(2, 'Phần 2'), text(3, 'hỏi tiếp', 'user')])).toBe('Phần 1\n\nPhần 2');
    expect(lastAgentMessage([])).toBe('');
  });

  it('AC-04-08: "Chạy workflow…" → hộp thoại Session mới có project của chat, ô yêu cầu là tin nhắn cuối của agent; chat không đổi', async () => {
    const user = userEvent.setup();
    const engine = createFakeEngine();
    const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: FAKE_PROJECT_IDS.webShop };
    for (const [name, fn] of Object.entries(createFakeProjects().handlers)) engine.handle(name as never, fn as never);
    engine.handle('session.get', () => session);
    registerFakeTranscript(engine, new Map([[session.id, fakeTranscript(session.id, 2)]]));
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });

    await user.click(await screen.findByRole('button', { name: 'Chạy workflow…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Session mới' });
    await waitFor(() => expect((within(dialog).getByRole('combobox', { name: 'Project' }) as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('web-shop'));
    const request = within(dialog).getByRole('textbox', { name: 'Yêu cầu' });
    await waitFor(() => expect((request as HTMLTextAreaElement).value).toBe('Trả lời **lượt 2**, xem `src/a2.ts`.\n\nXong lượt 2.'));
    // Chat còn nguyên: không command nào gửi cho chat.
    const COMMANDS = ['session.cancel', 'session.cancelTurn', 'session.archive', 'input.submit', 'chat.setAgent', 'session.resume'];
    expect(engine.calls.filter((c) => COMMANDS.includes(c.name))).toEqual([]);
    expect(engine.calls.some((c) => c.name === 'session.create')).toBe(false);
  });
});
