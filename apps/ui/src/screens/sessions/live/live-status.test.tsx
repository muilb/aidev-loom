// @vitest-environment jsdom
// T-03-30: tin vừa gửi hiện ngay và dòng "đang làm gì" trên màn chat / session thật (engine giả).
import { ApiFailure, apiError, type Id, type SessionDetail, type StepView, type TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeEvent } from '../fake/events.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, fakeTurn, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const line = () => document.querySelector('.lv');
const bubbles = () => [...document.querySelectorAll('.tr-user-text')].map((e) => e.textContent);

function setup(initial: SessionDetail, entries: TranscriptEntry[], steps: StepView[] = [], lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  let current = initial;
  const store = new Map<Id, StepView[]>([[initial.id, steps]]);
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map([[initial.id, entries]]));
  registerFakeSteps(engine, store);
  let settle: { ok(): void; fail(): void } = { ok: () => {}, fail: () => {} };
  engine.handle('input.submit', () => new Promise((resolve, reject) => {
    settle = {
      ok: () => resolve({ session: (current = { ...current, state: 'queued', waitingFor: null, updatedAt: current.updatedAt + 1 }) }),
      fail: () => reject(new ApiFailure(apiError('conflict', 'x'))),
    };
  }));
  const r = renderWithEngine(<SessionView sessionId={initial.id} />, { engine, lng });
  const push = (patch: Partial<SessionDetail>, more: TranscriptEntry[] = []) => {
    current = { ...current, ...patch, updatedAt: current.updatedAt + 1 };
    act(() => engine.emit(`session:${initial.id}`, [{ type: 'session', session: current }, ...(more.length ? [{ type: 'transcript' as const, entries: more }] : [])]));
  };
  const setSteps = (next: StepView[]) => {
    store.set(initial.id, next);
    act(() => engine.emit(`session:${initial.id}`, [{ type: 'event', event: fakeEvent(initial.id, 9, 'step_started', 'system', {}) }]));
  };
  return { ...r, push, setSteps, user: userEvent.setup(), ok: () => act(() => settle.ok()), fail: () => act(() => settle.fail()) };
}

const CHAT = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', request: 'Câu hỏi số 1' });
const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });

describe('chat (F04 R4b, R5b)', () => {
  it('AC-04-14: Enter → tin hiện ngay, ô trống; mục thật tới thì vẫn một dòng; trả lời xong thì hết dòng "đang làm gì"', async () => {
    const s = setup(CHAT, fakeTurn(CHAT.id, 1));
    await screen.findByText('Xong lượt 1.');
    expect(line()).toBeNull();
    await s.user.type(await box(), 'Câu hỏi số 1{Enter}');
    // Engine chưa trả lời gì. Trùng nội dung với tin cũ vẫn là tin mới.
    expect(bubbles()).toEqual(['Câu hỏi số 1', 'Câu hỏi số 1']);
    expect((await box()).value).toBe('');
    expect(line()?.textContent).toContain('Đang gửi tin nhắn');
    await s.ok();
    await waitFor(() => expect(line()?.textContent).toContain('Đang chuẩn bị lượt agent'));

    const [user, turn, , call] = fakeTurn(CHAT.id, 2) as [TranscriptEntry, TranscriptEntry, TranscriptEntry, TranscriptEntry];
    s.push({ state: 'running' }, [{ ...user, item: { type: 'user', text: 'đã che secret' } }, turn]);
    await waitFor(() => expect(bubbles()).toEqual(['Câu hỏi số 1', 'đã che secret']));
    expect(line()?.textContent).toContain('claude · sonnet đang suy nghĩ');
    s.push({}, [call]);
    await waitFor(() => expect(line()?.textContent).toContain('đang chạy công cụRead src/a2.ts'));
    s.push({ state: 'waiting', waitingFor: 'input' });
    await waitFor(() => expect(line()).toBeNull());
  });

  it('AC-04-15: gửi lỗi → tin rời hội thoại, nội dung về lại ô nhập, trước phần vừa gõ thêm', async () => {
    const s = setup(CHAT, fakeTurn(CHAT.id, 1));
    await screen.findByText('Xong lượt 1.');
    await s.user.type(await box(), 'tin A{Enter}');
    await s.user.type(await box(), 'gõ tiếp');
    await s.fail();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((await box()).value).toBe('tin A\ngõ tiếp');
    expect(bubbles()).toEqual(['Câu hỏi số 1']);
    expect(line()).toBeNull();
  });

  it('chat vừa tạo, lượt đầu chưa mở: hiện tin đầu và dòng chờ, không phải "Chưa có nội dung"', async () => {
    setup({ ...CHAT, state: 'running', waitingFor: null }, []);
    await waitFor(() => expect(bubbles()).toEqual(['Câu hỏi số 1']));
    expect(screen.queryByText('Chưa có nội dung.')).toBeNull();
    expect(line()?.textContent).toContain('Đang chuẩn bị lượt agent');
  });

  it('NFR-09: dòng này nằm ngoài vùng log và mọi live region, vòng quay ẩn với trình đọc màn hình', async () => {
    setup({ ...CHAT, state: 'running', waitingFor: null }, []);
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.closest('[role="log"], [role="status"], [aria-live]')).toBeNull();
    expect(line()?.querySelector('.lv-spin')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('session có workflow (F03 R4b)', () => {
  const FLOW = fakeSession({ state: 'running', currentStepId: 'plan' });
  const text = (run: number, item: TranscriptEntry['item']): TranscriptEntry => ({ id: `x${run}`, stepRunId: fakeId(run, '01R'), turn: 1, ts: 1, item });
  const AT_CODE = [fakeStep('plan', { run: 1, state: 'passed', attempts: 1 }), fakeStep('code', { run: 2, state: 'running', attempts: 1 }), fakeStep('test', { uses: 'check' })];
  const AT_TEST = [AT_CODE[0], { ...AT_CODE[1], state: 'passed' }, fakeStep('test', { run: 3, uses: 'check', state: 'running', attempts: 1 })] as StepView[];

  it('AC-03-16: theo bước đang chạy; lọc bước khác hoặc mở tab khác vẫn thấy bước nào đang chạy; chờ duyệt thì nói chờ người', async () => {
    const s = setup(FLOW, [text(1, { type: 'text', text: 'Kế hoạch xong' }), text(2, { type: 'tool_call', id: 't', name: 'Bash', input: { command: 'npm test' } })], AT_CODE);
    await waitFor(() => expect(line()?.textContent).toContain('Bước codeclaude · sonnet đang chạy công cụBash npm test'));
    await s.user.click(document.querySelector('[data-step="plan"]') as HTMLElement);
    await waitFor(() => expect(screen.queryByText(/npm test/)).toBeNull());
    expect(line()?.textContent).toContain('Bước codeĐang chạy');
    await s.user.click(screen.getByRole('tab', { name: 'Sự kiện' }));
    expect(line()?.textContent).toContain('Bước codeĐang chạy');
    s.setSteps(AT_TEST);
    await waitFor(() => expect(line()?.textContent).toContain('Bước testĐang chạy kiểm tra'));
    s.push({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve' });
    await waitFor(() => expect(line()?.textContent).toContain('Bước approveĐang chờ bạn trả lời ở thẻ phía trên'));
    expect(line()?.querySelector('.lv-spin')).toBeNull();
    s.push({ state: 'succeeded', waitingFor: null });
    await waitFor(() => expect(line()).toBeNull());
  });

  it('NFR-10: tiếng Nhật', async () => {
    setup(FLOW, [], AT_TEST, 'ja');
    await waitFor(() => expect(line()?.textContent).toContain('ステップ testチェックを実行しています'));
  });
});
