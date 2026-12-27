// @vitest-environment jsdom
// T-04-35: engine (engine-host) thoát giữa lượt. Ở renderer điều đó hiện ra đúng như dưới đây: không còn push nào, lời gọi mới
// bị từ chối `engine_unavailable`, và main báo qua `window.aidev.engine` (engine giả: `setConnection`). Khối đang viết, dòng
// "đang làm gì" và trang đầu phải được đưa về đúng (F03 R4c: mất kết nối engine → bị ngắt; AC-03-24).
import {
  ApiFailure, ENGINE_UNAVAILABLE, apiError, type Id, type SessionLive, type SessionTopicEvent, type TranscriptEntry,
} from '@aidev/contracts';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const RUN = fakeId(1, '01S');
const patch = (seq: number, from: number, text: string): SessionTopicEvent => ({ type: 'text_partial', stepRunId: RUN, turn: 1, block: 0, seq, from, text });
const ready = () => waitFor(() => expect(document.querySelector('.tr-empty, [role="log"]')).not.toBeNull());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const entry = (n: number, text: string): TranscriptEntry => ({ id: `${RUN}-00001-${String(n).padStart(6, '0')}`, stepRunId: RUN, turn: 1, ts: n, item: { type: 'text', text } });
/** Số lần `text` có trong trang. */
const count = (text: string, root: ParentNode = document.body) => (root.textContent ?? '').split(text).length - 1;

/** Engine chết như ở renderer thật: mọi lệnh sau đó bị từ chối `engine_unavailable`, không push nào tới nữa, main báo `down`. */
function kill(engine: FakeEngine): void {
  const down = () => {
    throw new ApiFailure(apiError('internal', 'Engine không chạy', { reason: ENGINE_UNAVAILABLE }));
  };
  engine.handle('session.transcript', down);
  engine.handle('session.get', down);
  engine.setConnection({ state: 'down', generation: 1, cause: 'exited', restarting: true });
}

function setup() {
  const engine = createFakeEngine();
  const store = new Map<Id, TranscriptEntry[]>();
  const live = new Map<Id, SessionLive>();
  registerFakeTranscript(engine, store, (id) => live.get(id) ?? { partial: null, queuedInput: null });
  return { engine, store, live };
}

describe('T-04-35 — engine thoát giữa lượt', () => {
  it('AC-03-24: khối đang viết thành "bị ngắt", dòng "đang làm gì" báo engine đã dừng, thôi quay', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine } = setup();
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Đang viết dở')]));
    await waitFor(() => expect(document.querySelector('.tr-partial-open')?.textContent).toBe('Đang viết dở'));
    expect(document.querySelector('.lv')).not.toBeNull();
    kill(engine);
    await act(() => sleep(50));
    // Trước T-04-35: khối vẫn `aria-busy`, con trỏ vẫn nhấp nháy, dòng "đang làm gì" vẫn đếm giờ — mãi mãi.
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(document.querySelector('.tr-partial-cut')?.textContent).toContain('Đang viết dở');
    const lv = document.querySelector('.lv');
    expect(lv?.getAttribute('data-kind')).toBe('engine_down');
    expect(lv?.textContent).toContain('Engine đã dừng');
    expect(lv?.querySelector('.lv-spin, .lv-time')).toBeNull();
  });

  it('AC-03-24: engine chạy lại → tab đọc lại trang đầu (mục ghi trong lúc mất kết nối, session đã `interrupted`)', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, store } = setup();
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    const reads = () => engine.calls.filter((c) => c.name === 'session.transcript').length;
    expect(reads()).toBe(1);
    kill(engine);
    // Engine mới: `recover()` đã ghi lỗi của lượt dở vào transcript; push của engine cũ đã mất.
    store.set(chat.id, [{ id: `${RUN}-00001-000009`, stepRunId: RUN, turn: 1, ts: 2, item: { type: 'error', code: 'internal', message: 'interrupted', retryable: false } }]);
    registerFakeTranscript(engine, store, () => ({ partial: null, queuedInput: null }));
    act(() => engine.setConnection({ state: 'starting', generation: 2 }));
    await act(() => sleep(20));
    expect(reads()).toBe(1);
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(document.querySelector('[role="log"]')?.textContent).toContain('(internal)'));
    expect(reads()).toBe(2);
  });

  it('AC-03-24: engine chạy lại → mục không lặp, lỗi đọc cũ được xoá, khối bị ngắt còn, không có khối đang viết mới', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, store } = setup();
    const e1 = entry(1, 'MỤC-MỘT');
    store.set(chat.id, [e1]);
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Viết dở')]));
    await waitFor(() => expect(document.querySelector('.tr-partial-open')).not.toBeNull());
    kill(engine);
    await waitFor(() => expect(document.querySelector('.tr-partial-cut')).not.toBeNull());
    store.set(chat.id, [e1, entry(9, 'MỤC-SAU')]);
    registerFakeTranscript(engine, store, () => ({ partial: null, queuedInput: null }));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(count('MỤC-SAU')).toBe(1));
    expect(count('MỤC-MỘT')).toBe(1);
    expect(document.querySelector('.tr-partial-cut')?.textContent).toContain('Viết dở');
    expect(document.querySelector('.tr-partial-open')).toBeNull();
  });

  it('T-04-37: engine chạy lại, lượt cũ chạy tiếp và đánh số khối từ đầu → chữ của nó vẫn hiện dần', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, store } = setup();
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [
      patch(1, 0, 'Khối đã xong'), { type: 'text_partial_end', stepRunId: RUN, turn: 1, block: 0, reason: 'final' }, { type: 'transcript', entries: [entry(1, 'Khối đã xong.')] },
    ]));
    await waitFor(() => expect(count('Khối đã xong.')).toBe(1));
    kill(engine);
    registerFakeTranscript(engine, store, () => ({ partial: null, queuedInput: null }));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Viết lại từ đầu')]));
    await waitFor(() => expect(document.querySelector('.tr-partial-open')?.textContent).toBe('Viết lại từ đầu'));
  });

  it('AC-03-24: mở session lúc engine đang dừng → lỗi đọc; engine chạy lại → đọc lại, lỗi mất', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, store } = setup();
    kill(engine);
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(document.querySelector('.tr-error')).not.toBeNull());
    store.set(chat.id, [entry(2, 'SAU-KHI-CHẠY-LẠI')]);
    registerFakeTranscript(engine, store, () => ({ partial: null, queuedInput: null }));
    act(() => engine.setConnection({ state: 'starting', generation: 2 }));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(count('SAU-KHI-CHẠY-LẠI')).toBe(1));
    expect(document.querySelector('.tr-error')).toBeNull();
  });

  it('AC-03-24: tin đang xếp hàng giữ nguyên lúc mất kết nối; chạy lại, session vẫn queued → một dòng; session interrupted → không còn', async () => {
    const chat = fakeSession({ chat: true, state: 'queued' });
    const { engine, live } = setup();
    live.set(chat.id, { partial: null, queuedInput: { stepRunId: RUN, text: 'TIN-CHỜ' } });
    const view = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(count('TIN-CHỜ')).toBe(1));
    kill(engine);
    await act(() => sleep(20));
    expect(count('TIN-CHỜ')).toBe(1);
    registerFakeTranscript(engine, new Map(), () => ({ partial: null, queuedInput: { stepRunId: RUN, text: 'TIN-CHỜ' } }));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect(engine.calls.filter((c) => c.name === 'session.transcript')).toHaveLength(2));
    await act(() => sleep(20));
    expect(count('TIN-CHỜ')).toBe(1);
    view.rerender(<ConversationTab sessionId={chat.id} session={{ ...chat, state: 'failed', stateReason: 'interrupted' }} />);
    expect(count('TIN-CHỜ')).toBe(0);
  });

  it('AC-03-24: hai cửa sổ cùng session → cả hai thành bị ngắt rồi cùng đọc lại khi engine chạy lại', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, store } = setup();
    const w1 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    const w2 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Hai cửa sổ')]));
    await waitFor(() => expect(document.querySelectorAll('.tr-partial-open')).toHaveLength(2));
    kill(engine);
    await waitFor(() => expect([w1, w2].map((w) => w.container.querySelector('.tr-partial-cut') !== null)).toEqual([true, true]));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    store.set(chat.id, [entry(5, 'ĐỌC-LẠI')]);
    registerFakeTranscript(engine, store, () => ({ partial: null, queuedInput: null }));
    act(() => engine.setConnection({ state: 'ready', generation: 2 }));
    await waitFor(() => expect([count('ĐỌC-LẠI', w1.container), count('ĐỌC-LẠI', w2.container)]).toEqual([1, 1]));
  });

  it('AC-03-24: hai session cùng viết, đổi session lúc engine dừng → session kia không có khối đang viết', async () => {
    const [a, b] = [fakeSession({ chat: true, state: 'running', n: 1 }), fakeSession({ chat: true, state: 'running', n: 2 })];
    const { engine, live } = setup();
    live.set(b.id, { partial: { stepRunId: RUN, turn: 1, block: 0, seq: 1, text: 'Chữ của B' }, queuedInput: null });
    const view = renderWithEngine(<ConversationTab sessionId={a.id} session={a} />, { engine });
    await ready();
    act(() => engine.emit(`session:${a.id}`, [patch(1, 0, 'Chữ của A')]));
    await waitFor(() => expect(document.querySelector('.tr-partial-open')?.textContent).toBe('Chữ của A'));
    kill(engine);
    view.rerender(<ConversationTab sessionId={b.id} session={b} />);
    await waitFor(() => expect(document.querySelector('.tr-error')).not.toBeNull());
    act(() => engine.emit(`session:${b.id}`, [patch(2, 9, ' nữa')]));
    await act(() => sleep(20));
    expect(document.querySelector('.tr-partial-open, .tr-partial-cut')).toBeNull();
    expect(count('Chữ của A')).toBe(0);
  });
});
