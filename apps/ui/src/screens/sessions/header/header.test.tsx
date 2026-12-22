// @vitest-environment jsdom
import { SESSION_STATES, type SessionDetail, type SessionState } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { renderWithEngine } from '../test-utils.tsx';
import { formatElapsed } from '../common/useNow.ts';
import { SessionHeader, headerActions } from './SessionHeader.tsx';
import { useSessionDetail } from './useSessionDetail.ts';

afterEach(cleanup);

function Connected({ id }: { id: string }) {
  const q = useSessionDetail(id);
  return q.data ? <SessionHeader session={q.data} /> : null;
}

function setup(initial: SessionDetail) {
  const engine = createFakeEngine();
  let current = initial;
  engine.handle('session.get', () => current);
  engine.handle('session.rename', ({ title }) => {
    current = { ...current, title };
    return { session: current };
  });
  engine.handle('session.cancel', () => {
    current = { ...current, state: 'running' };
    return { session: current };
  });
  const r = renderWithEngine(<Connected id={initial.id} />, { engine });
  const push = (patch: Partial<SessionDetail>) => {
    current = { ...current, ...patch };
    act(() => engine.emit(`session:${initial.id}`, [{ type: 'session', session: current }]));
  };
  return { ...r, push };
}

describe('header session (T-03-01)', () => {
  it('AC-03-06: chỉ có nút hợp lệ theo trạng thái (R1; header chat chỉ có Dừng lượt — F04 R5)', () => {
    const expected: Record<SessionState, string[]> = {
      queued: ['stop'],
      running: ['pause', 'stop'],
      waiting: ['stop'],
      paused: ['resume', 'stop'],
      succeeded: ['rerun'],
      failed: ['rerun'],
      cancelled: ['rerun'],
    };
    for (const state of SESSION_STATES) {
      expect(headerActions(fakeSession({ state })), state).toEqual(expected[state]);
      expect(headerActions(fakeSession({ state, chat: true })), `chat ${state}`).toEqual([]);
    }
    expect(headerActions(fakeSession({ state: 'failed', resumable: true }))).toEqual(['resumeFrom', 'rerun']);
    expect(headerActions(fakeSession({ state: 'failed', resumable: true, chat: true }))).toEqual([]);
  });

  it('AC-03-06: session kết thúc không hiện nút Huỷ; đang chạy thì có', async () => {
    const { push } = setup(fakeSession({ state: 'running' }));
    expect(await screen.findByRole('button', { name: 'Huỷ' })).toBeTruthy();
    push({ state: 'succeeded', endedAt: Date.now() });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Huỷ' })).toBeNull());
  });

  it('F03 R8: Huỷ hỏi xác nhận một lần, rồi "Đang huỷ…" tới khi state cuối', async () => {
    const { engine, push } = setup(fakeSession({ state: 'running' }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Huỷ' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(engine.calls.some((c) => c.name === 'session.cancel')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Huỷ session' }));
    expect(dialog.isConnected).toBe(false);
    expect(engine.calls.filter((c) => c.name === 'session.cancel')).toHaveLength(1);
    const stopping = await screen.findByRole('button', { name: 'Đang huỷ…' });
    expect((stopping as HTMLButtonElement).disabled).toBe(true);
    push({ state: 'cancelled', endedAt: Date.now() });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Đang huỷ…' })).toBeNull());
  });

  it('F03 R8: huỷ hộp xác nhận thì không gửi command', async () => {
    const { engine } = setup(fakeSession({ state: 'waiting', waitingFor: 'approval' }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Huỷ' }));
    await user.click(await screen.findByRole('button', { name: 'Không huỷ' }));
    expect(engine.calls.some((c) => c.name === 'session.cancel')).toBe(false);
  });

  it('F03 R1: sửa tiêu đề bằng bàn phím (Enter lưu, Escape huỷ)', async () => {
    const { engine } = setup(fakeSession({ title: 'Cũ' }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Đổi tên' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: 'Cũ' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Đổi tên' }));
    const input = screen.getByRole('textbox', { name: 'Tiêu đề session' });
    await user.clear(input);
    await user.type(input, 'Mới{Enter}');
    expect(await screen.findByRole('heading', { name: 'Mới' })).toBeTruthy();
    expect(engine.calls.filter((c) => c.name === 'session.rename')).toHaveLength(1);
  });

  it('AC-03-15 (chip): mỗi trạng thái có ký hiệu riêng + tên trạng thái cho trình đọc màn hình; queued kèm lý do chờ', async () => {
    const { push, container } = setup(fakeSession({ state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } }));
    expect(await screen.findByText(/Chờ slot \(2\/2 đang chạy\)/)).toBeTruthy();
    const symbols = new Set<string>();
    for (const state of SESSION_STATES) {
      push({ state, queueReason: null, endedAt: null, stateReason: state === 'failed' ? 'step_failed' : null });
      const chip = container.querySelector('.sh-chip');
      await waitFor(() => expect(chip?.className).toContain(`state-${state}`));
      symbols.add(chip?.querySelector('.state-symbol')?.textContent ?? '');
    }
    expect(symbols.size).toBe(SESSION_STATES.length);
  });

  it('AC-12-24 (02 §5): session running đang chờ lượt agent → chip kèm "Chờ lượt <provider>"; được lượt → hết lý do', async () => {
    const { push, container } = setup(fakeSession({ state: 'running', queueReason: { kind: 'provider', provider: 'claude', running: 2, max: 2 } }));
    expect(await screen.findByText(/Chờ lượt claude \(2\/2 đang chạy\)/)).toBeTruthy();
    push({ state: 'running', queueReason: null });
    await waitFor(() => expect(container.querySelector('.sh-chip-reason')).toBeNull());
  });

  it('F04 R2b: chat chờ lượt sau hiện ○ rảnh, không phải cần bạn', async () => {
    setup(fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }));
    expect(await screen.findByText('rảnh')).toBeTruthy();
    expect(screen.queryByText('cần bạn')).toBeNull();
  });

  it('đồng hồ thời gian chạy', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(3_726_000)).toBe('1:02:06');
  });
});
