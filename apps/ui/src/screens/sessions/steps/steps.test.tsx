// @vitest-environment jsdom
// T-03-16: dải bước (F03 R2) trên engine giả.
import { STEP_VIEW_STATES, type Id, type StepView, type TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeImplementSteps, fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { STEP_SYMBOL } from './model.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });
const CHAT = fakeSession({ n: 2, chat: true, state: 'waiting', waitingFor: 'input' });
const runOf = (n: number) => fakeId(n, '01R');

function text(stepRunId: Id, n: number, body: string): TranscriptEntry {
  return { id: `${S.id}:${String(n).padStart(8, '0')}`, stepRunId, turn: 1, ts: 1_000 + n, item: { type: 'text', text: body } };
}

function setup(steps: StepView[] = fakeImplementSteps(), lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  const store = new Map<Id, StepView[]>([[S.id, steps], [CHAT.id, steps]]);
  engine.handle('session.get', ({ sessionId }) => (sessionId === CHAT.id ? CHAT : S));
  registerFakeSteps(engine, store);
  registerFakeTranscript(engine, new Map([[S.id, [text(runOf(1), 1, 'Kế hoạch xong'), text(runOf(2), 2, 'Đã sửa code')]], [CHAT.id, []]]));
  const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine, lng });
  return { ...r, engine, store, user: userEvent.setup() };
}

const strip = () => screen.getByRole('navigation', { name: 'Dải bước' });
function step(id: string): HTMLButtonElement {
  const b = strip().querySelector<HTMLButtonElement>(`[data-step="${id}"]`);
  if (!b) throw new Error(`không có bước ${id}`);
  return b;
}

describe('Dải bước (F03 R2, T-03-16)', () => {
  it('bước theo thứ tự snapshot, ký hiệu + tên trạng thái, số lần thử, thời lượng, ↺ n/max, "tự động" cho policy', async () => {
    setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    const items = within(strip()).getAllByRole('button').map((b) => b.dataset.step);
    expect(items).toEqual(['plan', 'code', 'test', 'review', 'policy', 'pr', 'docs']);
    expect(step('plan').textContent).toBe('✓qua: plan agent1:35');
    expect(step('code').textContent).toContain('lần thử 2');
    expect(step('code').textContent).toContain('↺ 2/3vòng 2/3');
    expect(step('test').textContent).toContain('✕lỗi: test');
    expect(step('review').textContent).toContain('▶đang chạy: review');
    // AC-03-28: step type và "tự động" chỉ ở title và chữ cho trình đọc màn hình; bước bỏ qua ở cuối, sau nhãn.
    const hidden = (id: string) => [...step(id).querySelectorAll('.visually-hidden')].map((e) => e.textContent);
    expect(hidden('policy')).toContain(' policy · tự động');
    expect(step('policy').title).toBe('policy · tự động');
    expect(step('plan').title).toMatch(/^agent\n/);
    expect(within(strip()).getAllByRole('listitem').slice(-1).map((li) => li.textContent)).toEqual(['bỏ qua: –bỏ qua: docs agent']);
    expect(step('pr').textContent).toContain('·chưa chạy: pr');
    // Bước bỏ qua: gạch ngang + không bấm được (chưa có step run).
    expect(step('docs').classList.contains('step-skipped')).toBe(true);
    expect(step('docs').disabled).toBe(true);
  });

  it('T-03-36: tiêu đề có số bước đã xong, không tính bước bỏ qua; mũi tên chỉ nằm giữa các bước và ẩn với trình đọc màn hình', async () => {
    setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    expect(strip().querySelector('.ss-head-line')?.textContent).toBe('Các bước2/6 xong');
    const arrows = within(strip()).getAllByRole('listitem').map((li) => li.querySelector('.ss-arrow')?.getAttribute('aria-hidden') ?? null);
    expect(arrows).toEqual(['true', 'true', 'true', 'true', 'true', null, null]);
  });

  it('T-03-36: bước đang chạy có chữ và đồng hồ; session chờ duyệt → "chờ bạn duyệt", không đồng hồ, trình đọc màn hình nghe đúng một lần', async () => {
    const { engine } = setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    const read = () => [...step('review').childNodes].filter((n) => (n as Element).getAttribute('aria-hidden') !== 'true').map((n) => n.textContent).join('');
    expect(step('review').querySelector('.ss-now')?.textContent).toBe('đang chạy');
    expect(step('review').querySelector('.lv-time')).not.toBeNull();
    expect(read()).toMatch(/^đang chạy: review agentĐã được /);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'session', session: { ...S, state: 'waiting', waitingFor: 'approval', currentStepId: 'review' } }]));
    await waitFor(() => expect(step('review').querySelector('.ss-now')?.textContent).toBe('chờ bạn duyệt'));
    expect(read()).toBe('chờ bạn duyệt: review agent');
    expect(step('review').querySelector('.ss-symbol')?.textContent).toBe('●');
    expect(step('review').classList.contains('step-approval')).toBe(true);
    expect([...strip().querySelectorAll('.ss-now')].map((e) => e.textContent)).toEqual(['lỗi', 'chờ bạn duyệt']);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'session', session: { ...S, state: 'waiting', waitingFor: 'children', currentStepId: 'review' } }]));
    await waitFor(() => expect(step('review').querySelector('.ss-now')?.textContent).toBe('đang chạy'));
  });

  it('AC-03-15: thang xám — mọi trạng thái bước có ký hiệu riêng + tên trạng thái cho trình đọc màn hình', async () => {
    const steps = STEP_VIEW_STATES.map((state, i) => fakeStep(`s${i}`, state === 'not_started' || state === 'skipped' ? { state } : { state, run: i + 1, attempts: 1 }));
    setup(steps);
    await screen.findByRole('navigation', { name: 'Dải bước' });
    const symbols = [...strip().querySelectorAll('.ss-symbol')].map((e) => e.textContent);
    expect(new Set(symbols).size).toBe(STEP_VIEW_STATES.length);
    expect(new Set(Object.values(STEP_SYMBOL)).size).toBe(STEP_VIEW_STATES.length);
    for (const b of within(strip()).getAllByRole('button')) expect(b.querySelector('.visually-hidden')?.textContent).toMatch(/: $/);
  });

  it('bấm bước → tab Hội thoại chỉ còn mục của step run đó; bấm lại / Bỏ lọc → hiện lại tất cả', async () => {
    const { engine, user } = setup();
    await screen.findByText('Kế hoạch xong');
    expect(screen.getByText('Đã sửa code')).toBeTruthy();
    await user.click(step('code'));
    expect(step('code').getAttribute('aria-pressed')).toBe('true');
    await screen.findByText('Đang lọc theo bước code.');
    await waitFor(() => expect(screen.queryByText('Kế hoạch xong')).toBeNull());
    expect(screen.getByText('Đã sửa code')).toBeTruthy();
    expect(engine.calls.some((c) => c.name === 'session.transcript' && (c.input as { stepRunId?: string }).stepRunId === runOf(2))).toBe(true);
    // Mục push của step run khác không lọt vào khi đang lọc.
    act(() => engine.emit(`session:${S.id}`, [{ type: 'transcript', entries: [text(runOf(1), 3, 'Mục của plan')] }]));
    expect(screen.queryByText('Mục của plan')).toBeNull();
    await user.click(step('code'));
    expect(await screen.findByText('Kế hoạch xong')).toBeTruthy();
    await user.click(step('plan'));
    await user.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    expect(await screen.findByText('Đã sửa code')).toBeTruthy();
    expect(step('plan').getAttribute('aria-pressed')).toBe('false');
  });

  it('làm mới theo event step_started / step_finished, không poll', async () => {
    const { engine, store } = setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    const calls = () => engine.calls.filter((c) => c.name === 'session.steps').length;
    expect(calls()).toBe(1);
    store.set(S.id, fakeImplementSteps().map((s) => (s.stepId === 'review' ? { ...s, state: 'passed', durationMs: 60_000 } : s)));
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 9, ts: 2_000, sessionId: S.id, type: 'agent_turn', actor: 'agent:reviewer', payload: {} } }]));
    expect(calls()).toBe(1);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 10, ts: 2_001, sessionId: S.id, type: 'step_finished', actor: 'system', payload: {} } }]));
    await waitFor(() => expect(step('review').textContent).toContain('✓qua: review'));
    expect(calls()).toBe(2);
  });

  it('bước đang chọn chạy lần thử mới (goto) → bộ lọc chuyển sang step run mới, vẫn đang chọn bước đó', async () => {
    const { engine, store, user } = setup();
    await screen.findByText('Đã sửa code');
    await user.click(step('code'));
    await screen.findByText('Đang lọc theo bước code.');
    store.set(S.id, fakeImplementSteps().map((s) => (s.stepId === 'code' ? fakeStep('code', { run: 5, state: 'running', attempts: 3 }) : s)));
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 11, ts: 2_002, sessionId: S.id, type: 'step_started', actor: 'system', payload: {} } }]));
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.transcript' && (c.input as { stepRunId?: string }).stepRunId === runOf(5))).toBe(true));
    expect(step('code').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Đang lọc theo bước code.')).toBeTruthy();
  });

  it('quay lại session đã xem → tải lại dải bước (event lúc vắng mặt không đến)', async () => {
    const { store, rerender } = setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    rerender(<SessionView sessionId={CHAT.id} />);
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Dải bước' })).toBeNull());
    store.set(S.id, fakeImplementSteps().map((s) => (s.stepId === 'review' ? { ...s, state: 'passed', durationMs: 60_000 } : s)));
    rerender(<SessionView sessionId={S.id} />);
    await waitFor(() => expect(step('review').textContent).toContain('✓qua: review'));
  });

  it('R10: chat không có dải bước; engine chưa có `session.steps` → không hiện dải, không báo lỗi', async () => {
    const { rerender } = setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    rerender(<SessionView sessionId={CHAT.id} />);
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Dải bước' })).toBeNull());
    cleanup();
    const engine = createFakeEngine();
    engine.handle('session.get', () => S);
    registerFakeTranscript(engine, new Map());
    renderWithEngine(<SessionView sessionId={S.id} />, { engine });
    await screen.findByRole('heading', { name: 'Thêm validate email' });
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.steps')).toBe(true));
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('AC-12-24 (UI): session running chờ lượt agent → nhãn "Chờ lượt <provider>" chỉ trên bước đang chạy; được lượt → hết nhãn; 429 → giờ thử lại', async () => {
    const { engine } = setup();
    await screen.findByRole('navigation', { name: 'Dải bước' });
    const push = (patch: Partial<typeof S>) => act(() => engine.emit(`session:${S.id}`, [{ type: 'session', session: { ...S, currentStepId: 'review', ...patch } }]));
    expect(strip().querySelector('.ss-wait')).toBeNull();
    push({ queueReason: { kind: 'provider', provider: 'claude', running: 2, max: 2 } });
    await waitFor(() => expect(step('review').textContent).toContain('Chờ lượt claude (2/2 đang chạy)'));
    expect(strip().querySelectorAll('.ss-wait')).toHaveLength(1);
    push({ queueReason: null });
    await waitFor(() => expect(strip().querySelector('.ss-wait')).toBeNull());
    push({ queueReason: { kind: 'rate_limited', provider: 'claude', retryAt: 1_000 } });
    await waitFor(() => expect(step('review').textContent).toMatch(/claude giới hạn tốc độ, thử lại lúc \d{2}:\d{2}/));
    // F08 R2b (T-08-17): bước check chờ khoá `exclusive` của session khác, hoặc của lần Self-test.
    push({ queueReason: { kind: 'exclusive_check', check: 'e2e', sessionSeq: 12 } });
    await waitFor(() => expect(step('review').textContent).toContain('Chờ check e2e của session #12'));
    push({ queueReason: { kind: 'exclusive_check', check: 'e2e', sessionSeq: null } });
    await waitFor(() => expect(step('review').textContent).toContain('Chờ check e2e của lần Self-test'));
    // Chờ slot là lý do của cả session (chip ở header), không phải của bước.
    push({ state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } });
    await waitFor(() => expect(strip().querySelector('.ss-wait')).toBeNull());
  });

  it('tiếng Nhật: nhãn theo bảng thuật ngữ', async () => {
    setup(fakeImplementSteps(), 'ja');
    const nav = await screen.findByRole('navigation', { name: 'ステップバー' });
    expect(nav.querySelector('[data-step="policy"]')?.textContent).toContain('自動');
    expect(nav.querySelector('[data-step="code"]')?.textContent).toContain('試行 2 回目');
  });
});
