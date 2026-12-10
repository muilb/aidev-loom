// @vitest-environment jsdom
import type { Id, SessionDetail } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeTranscript, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from './SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const A = fakeSession({ n: 1, title: 'Phiên A', state: 'running' });
const B = fakeSession({ n: 2, title: 'Phiên B', state: 'running' });
const CHAT = fakeSession({ n: 3, chat: true, title: 'Chat C', state: 'waiting', waitingFor: 'input' });

/** `session.get` của B chỉ trả khi test gọi `releaseB()` → có khoảng "đang tải" để bắt lỗi hiện A dưới id B. */
function setup() {
  const engine = createFakeEngine();
  const byId = new Map<Id, SessionDetail>([A, B, CHAT].map((s) => [s.id, s]));
  let releaseB = () => {};
  const gateB = new Promise<void>((r) => (releaseB = r));
  engine.handle('session.get', async ({ sessionId }) => {
    if (sessionId === B.id) await gateB;
    const s = byId.get(sessionId);
    if (!s) throw new Error('not found');
    return s;
  });
  registerFakeTranscript(engine, new Map([[A.id, fakeTranscript(A.id, 5)], [B.id, []], [CHAT.id, []]]));
  const r = renderWithEngine(<SessionView sessionId={A.id} />, { engine });
  const show = (id: Id) => r.rerender(<SessionView sessionId={id} />);
  return { ...r, show, releaseB: () => act(releaseB) };
}

const COMMANDS = new Set(['session.cancel', 'session.cancelTurn', 'session.pause', 'session.rename', 'input.submit', 'session.archive']);

describe('Đổi session (F03 R9)', () => {
  it('AC-03-04: A running → B: không lúc nào header A dưới id B; bỏ kênh session:A, mở session:B; không command nào cho A', async () => {
    const { engine, show, releaseB } = setup();
    await screen.findByRole('heading', { name: 'Phiên A' });
    expect(engine.subscriberCount(`session:${A.id}`)).toBeGreaterThan(0);
    const before = engine.calls.length;

    show(B.id);
    // Ngay sau khi đổi (B chưa tải xong): dữ liệu A đã biến mất.
    expect(screen.queryByRole('heading', { name: 'Phiên A' })).toBeNull();
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Đang tải…');
    expect(engine.subscriberCount(`session:${A.id}`)).toBe(0);
    expect(engine.subscriberCount(`session:${B.id}`)).toBeGreaterThan(0);

    // A vẫn chạy và có event mới trong lúc xem B → màn B không bị ảnh hưởng.
    act(() => engine.emit(`session:${A.id}`, [{ type: 'session', session: { ...A, title: 'Phiên A (mới)' } }]));
    releaseB();
    await screen.findByRole('heading', { name: 'Phiên B' });
    expect(screen.queryByText(/Phiên A/)).toBeNull();

    const after = engine.calls.slice(before);
    const toA = after.filter((c) => (c.input as { sessionId?: Id } | undefined)?.sessionId === A.id);
    expect(toA).toEqual([]);
    expect(after.filter((c) => COMMANDS.has(c.name))).toEqual([]);
  });

  it('AC-03-04: state cục bộ của A (đang sửa tiêu đề) bị bỏ khi đổi sang B', async () => {
    const user = userEvent.setup();
    const { show, releaseB } = setup();
    await screen.findByRole('heading', { name: 'Phiên A' });
    await user.click(screen.getByRole('button', { name: 'Đổi tên' }));
    expect(screen.getByRole('textbox', { name: 'Tiêu đề session' })).toBeTruthy();
    show(B.id);
    releaseB();
    await screen.findByRole('heading', { name: 'Phiên B' });
    expect(screen.queryByRole('textbox', { name: 'Tiêu đề session' })).toBeNull();
  });

  it('F03 R10: session chat dùng khung chat (ô nhập), quay lại A thấy lại A', async () => {
    const { show } = setup();
    await screen.findByRole('heading', { name: 'Phiên A' });
    show(CHAT.id);
    await screen.findByRole('heading', { name: 'Chat C' });
    expect(screen.getByRole('textbox', { name: 'Tin nhắn' })).toBeTruthy();
    show(A.id);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Phiên A' })).toBeTruthy());
    expect(screen.queryByRole('textbox', { name: 'Tin nhắn' })).toBeNull();
  });
});
