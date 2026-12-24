// @vitest-environment jsdom
import { type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';
import { needsResume } from './ResumePrompt.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const QUOTA: Partial<SessionDetail> = { state: 'failed', stateReason: 'agent_quota', resumable: true };

function setup(patch: Partial<SessionDetail> = QUOTA, refuse = false) {
  const engine = createFakeEngine();
  let current = fakeSession({ chat: true, ...patch });
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map());
  engine.handle('session.resume', () => {
    if (refuse) throw Object.assign(new Error('x'), { code: 'conflict' });
    current = { ...current, state: 'waiting', waitingFor: 'input', stateReason: null, resumable: false };
    return { session: current };
  });
  engine.handle('input.submit', () => ({ session: current }) as never);
  return renderWithEngine(<ChatPane sessionId={current.id} />, { engine });
}

const box = () => screen.findByRole('region', { name: 'Chat đã dừng vì lỗi' });

describe('Chat dừng vì lỗi (F04 R9b, T-04-33)', () => {
  it('AC-04-13: hiện cho mọi lỗi chạy tiếp được, trừ chạm trần budget', () => {
    for (const stateReason of ['agent_quota', 'agent_auth', 'agent_model_unavailable', 'interrupted', 'internal_error', 'step_failed'] as const) {
      expect(needsResume({ state: 'failed', stateReason, resumable: true }), stateReason).toBe(true);
    }
    expect(needsResume({ state: 'failed', stateReason: 'budget_exceeded', resumable: true })).toBe(false);
    expect(needsResume({ state: 'failed', stateReason: 'agent_quota', resumable: false })).toBe(false);
    expect(needsResume({ state: 'waiting', stateReason: null, resumable: false })).toBe(false);
  });

  it('AC-04-13: hết hạn mức → bấm Tiếp tục chat gọi session.resume không kèm budget, hộp mất, focus vào ô nhập, gửi được tin', async () => {
    const user = userEvent.setup();
    const { engine } = setup();
    const send = () => screen.getByRole('button', { name: 'Gửi' }) as HTMLButtonElement;
    const button = within(await box()).getByRole('button', { name: 'Tiếp tục chat' });
    const input = screen.getByRole('textbox', { name: 'Tin nhắn' });
    await user.type(input, 'tóm tắt');
    expect(send().disabled).toBe(true);
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Chat đã dừng vì lỗi' })).toBeNull());
    expect(engine.calls.filter((c) => c.name === 'session.resume').map((c) => Object.keys(c.input as object))).toEqual([['sessionId']]);
    expect(document.activeElement).toBe(input);
    // Chữ đã gõ trước khi tiếp tục vẫn còn.
    expect(send().disabled).toBe(false);
    await user.click(send());
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'input.submit')?.input).toMatchObject({ text: 'tóm tắt' }));
  });

  it('AC-04-13: resume bị từ chối → báo lỗi, nút bấm lại được', async () => {
    const user = userEvent.setup();
    setup(QUOTA, true);
    const b = within(await box());
    await user.click(b.getByRole('button', { name: 'Tiếp tục chat' }));
    expect((await b.findByRole('alert')).textContent).toContain('Không tiếp tục được chat');
    expect((b.getByRole('button', { name: 'Tiếp tục chat' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('AC-04-13: app tắt giữa lượt → hộp báo tin vừa rồi sẽ chạy lại; lỗi khác → báo không chạy lại', async () => {
    setup({ ...QUOTA, stateReason: 'interrupted' });
    expect((await box()).textContent).toContain('chạy lại tin đó');
    cleanup();
    setup();
    expect((await box()).textContent).toContain('Lượt vừa rồi không chạy lại');
  });

  it('chạm trần budget → chỉ hỏi budget, không có nút Tiếp tục chat', async () => {
    setup({ ...QUOTA, stateReason: 'budget_exceeded' });
    await screen.findByRole('region', { name: 'Chat đã chạm trần budget' });
    expect(screen.queryByRole('button', { name: 'Tiếp tục chat' })).toBeNull();
  });
});
