// @vitest-environment jsdom
// T-04-36 (F03 R4d): rời tab / session, tải lại màn hay mở cửa sổ thứ hai khi session còn chạy → thấy ngay chữ đang viết và
// tin đang xếp hàng (engine trả kèm trang đầu của `session.transcript`, `live`), chữ mới nối tiếp, mỗi thứ đúng một lần.
import type { Id, SessionDetail, SessionLive, SessionTopicEvent, TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { ChatPane } from '../chat/ChatView.tsx';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const RUN = fakeId(1, '01S');
const NO_LIVE: SessionLive = { partial: null, queuedInput: null };
const patch = (seq: number, from: number, text: string): SessionTopicEvent => ({ type: 'text_partial', stepRunId: RUN, turn: 1, block: 0, seq, from, text });
const partialNow = (seq: number, text: string): SessionLive => ({ partial: { stepRunId: RUN, turn: 1, block: 0, seq, text }, queuedInput: null });
const openText = (root: ParentNode = document) => root.querySelector('.tr-partial-open')?.textContent;
const ready = () => waitFor(() => expect(document.querySelector('.tr-empty, [role="log"]')).not.toBeNull());
/** Số lần `text` có trong trang (mỗi dòng tin một lần). */
const count = (text: string, root: ParentNode = document.body) => (root.textContent ?? '').split(text).length - 1;

/** Engine giả có kho transcript và `live` theo session, đổi được giữa chừng như engine thật. */
function setup(store = new Map<Id, TranscriptEntry[]>()) {
  const engine = createFakeEngine();
  const live = new Map<Id, SessionLive>();
  registerFakeTranscript(engine, store, (id) => live.get(id) ?? NO_LIVE);
  return { engine, live, store };
}

describe('T-04-36 — chữ đang viết khi quay lại (F03 R4d)', () => {
  it('AC-03-22: rời tab Hội thoại lúc đang viết rồi quay lại → thấy ngay phần đã hiện; bản vá cũ tới sau bị bỏ, bản mới nối tiếp', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, live } = setup();
    const first = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Đang viết dở')]));
    await waitFor(() => expect(openText()).toBe('Đang viết dở'));
    first.unmount();
    live.set(chat.id, partialNow(2, 'Đang viết dở tiếp'));
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(openText()).toBe('Đang viết dở tiếp'));
    // Bản vá số 1, 2 đẩy trước lúc đọc mà tới sau câu trả lời: đã nằm trong bản hiện tại, bỏ (không co chữ lại rồi mất khối).
    await act(async () => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Đang viết dở')]));
    expect(openText()).toBe('Đang viết dở tiếp');
    act(() => engine.emit(`session:${chat.id}`, [patch(2, 12, ' tiếp')]));
    act(() => engine.emit(`session:${chat.id}`, [patch(3, 17, ' nữa')]));
    await waitFor(() => expect(openText()).toBe('Đang viết dở tiếp nữa'));
  });

  it('AC-03-22: quay lại đúng lúc khối vừa xong → chỉ có bản đầy đủ, không có dòng chữ dở', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const entry: TranscriptEntry = { id: `${RUN}-00001-000002`, stepRunId: RUN, turn: 1, ts: 1, item: { type: 'text', text: 'Câu trả lời đầy đủ' } };
    const { engine } = setup(new Map([[chat.id, [entry]]]));
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await screen.findByText('Câu trả lời đầy đủ');
    expect(document.querySelector('.tr-partial')).toBeNull();
    expect(count('Câu trả lời đầy đủ')).toBe(1);
  });

  it('T-04-37: khối xong trong lúc chờ trang đầu (câu trả lời mang bản cũ, tới sau push) → chỉ có bản đầy đủ', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const entry: TranscriptEntry = { id: `${RUN}-00001-000002`, stepRunId: RUN, turn: 1, ts: 1, item: { type: 'text', text: 'Đang viết dở, giờ đã xong' } };
    const { engine } = setup();
    // Engine đọc lúc khối còn đang viết; câu trả lời tới màn sau các push đẩy sau đó.
    let answer = (): void => {};
    engine.handle('session.transcript', () => new Promise((r) => (answer = () => r({ items: [], nextCursor: null, live: partialNow(2, 'Đang viết dở') }))));
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.transcript')).toBe(true));
    await act(async () => engine.emit(`session:${chat.id}`, [
      { type: 'text_partial_end', stepRunId: RUN, turn: 1, block: 0, reason: 'final' }, { type: 'transcript', entries: [entry] },
    ]));
    await act(async () => answer());
    await screen.findByText('Đang viết dở, giờ đã xong');
    expect(document.querySelector('.tr-partial')).toBeNull();
    expect(count('Đang viết dở')).toBe(1);
  });

  it('AC-03-22: hai session cùng viết → đổi qua lại, mỗi session chỉ thấy chữ của chính nó', async () => {
    const [a, b] = [fakeSession({ chat: true, state: 'running', n: 1 }), fakeSession({ chat: true, state: 'running', n: 2 })];
    const { engine, live } = setup();
    live.set(a.id, partialNow(1, 'Chữ của A'));
    live.set(b.id, partialNow(3, 'Chữ của B'));
    const view = renderWithEngine(<ConversationTab sessionId={a.id} session={a} />, { engine });
    await waitFor(() => expect(openText()).toBe('Chữ của A'));
    view.rerender(<ConversationTab sessionId={b.id} session={b} />);
    await waitFor(() => expect(openText()).toBe('Chữ của B'));
    // Session A viết tiếp lúc đang xem B: bản vá không tới màn này; quay lại A thì engine trả bản mới.
    act(() => engine.emit(`session:${a.id}`, [patch(2, 9, ' viết tiếp')]));
    act(() => engine.emit(`session:${b.id}`, [patch(4, 9, ' nữa')]));
    await waitFor(() => expect(openText()).toBe('Chữ của B nữa'));
    live.set(a.id, partialNow(2, 'Chữ của A viết tiếp'));
    view.rerender(<ConversationTab sessionId={a.id} session={a} />);
    await waitFor(() => expect(openText()).toBe('Chữ của A viết tiếp'));
  });

  it('AC-03-22: mở cùng session ở hai cửa sổ → hai cửa sổ cùng chữ, chữ mới nối tiếp ở cả hai, không lặp', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine, live } = setup();
    live.set(chat.id, partialNow(1, 'Một'));
    const w1 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(openText(w1.container)).toBe('Một'));
    act(() => engine.emit(`session:${chat.id}`, [patch(2, 3, ' hai')]));
    live.set(chat.id, partialNow(2, 'Một hai'));
    const w2 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(openText(w2.container)).toBe('Một hai'));
    act(() => engine.emit(`session:${chat.id}`, [patch(3, 7, ' ba')]));
    await waitFor(() => expect([openText(w1.container), openText(w2.container)]).toEqual(['Một hai ba', 'Một hai ba']));
  });

  it('AC-03-19: khối bị ngắt rồi tải lại → không còn phần đó (engine không trả khối đã đóng)', async () => {
    const chat = fakeSession({ chat: true, state: 'running' });
    const { engine } = setup();
    const first = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    act(() => engine.emit(`session:${chat.id}`, [patch(1, 0, 'Bị ngắt dở'), { type: 'text_partial_end', stepRunId: RUN, turn: 1, block: 0, reason: 'stopped' }]));
    await waitFor(() => expect(document.querySelector('.tr-partial-cut')).not.toBeNull());
    first.unmount();
    renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await ready();
    expect(count('Bị ngắt dở')).toBe(0);
  });
});

describe('T-04-36 — tin đang xếp hàng khi quay lại (F03 R4d)', () => {
  function chatEngine() {
    let current: SessionDetail = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' });
    const { engine, live, store } = setup();
    engine.handle('session.get', () => current);
    engine.handle('input.submit', () => {
      current = { ...current, state: 'queued', waitingFor: null };
      live.set(current.id, { partial: null, queuedInput: { stepRunId: RUN, text: 'TIN-XEP-HANG' } });
      return { session: current };
    });
    const turnOpens = () => {
      current = { ...current, state: 'running' };
      live.set(current.id, NO_LIVE);
      const entry: TranscriptEntry = { id: `${RUN}-00002-000000`, stepRunId: RUN, turn: 2, ts: 2, item: { type: 'user', text: 'TIN-XEP-HANG' } };
      store.set(current.id, [entry]);
      engine.emit(`session:${current.id}`, [{ type: 'session', session: current }, { type: 'transcript', entries: [entry] }]);
    };
    return { engine, id: () => current.id, turnOpens };
  }

  it('AC-03-23: gửi tin, session xếp hàng, rời màn rồi quay lại → tin hiện đúng một lần; lượt mở → mục tin nhắn thay chỗ, vẫn một dòng', async () => {
    const { engine, id, turnOpens } = chatEngine();
    const first = renderWithEngine(<ChatPane sessionId={id()} />, { engine });
    const box = await screen.findByRole('textbox', { name: 'Tin nhắn' });
    await userEvent.setup().type(box, 'TIN-XEP-HANG{Enter}');
    await waitFor(() => expect(screen.getByRole('log').textContent).toContain('TIN-XEP-HANG'));
    first.unmount();
    renderWithEngine(<ChatPane sessionId={id()} />, { engine });
    await waitFor(() => expect(screen.getByRole('log').textContent).toContain('TIN-XEP-HANG'));
    expect(count('TIN-XEP-HANG')).toBe(1);
    // Dòng "đang làm gì" của #645 vẫn báo đang chờ lượt.
    expect(document.querySelector('.lv')).not.toBeNull();
    act(() => turnOpens());
    // Mục `user` của transcript tới: dòng tin chưa chạy nhường chỗ, không thành hai dòng.
    await waitFor(() => expect(screen.getByRole('log').querySelectorAll('.tr-user')).toHaveLength(1));
    expect(count('TIN-XEP-HANG')).toBe(1);
  });

  it('AC-03-23: mở cùng session ở hai cửa sổ khi tin đang xếp hàng → mỗi cửa sổ một dòng', async () => {
    const chat = fakeSession({ chat: true, state: 'queued' });
    const { engine, live } = setup();
    live.set(chat.id, { partial: null, queuedInput: { stepRunId: RUN, text: 'TIN-HAI-CUA-SO' } });
    const w1 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    const w2 = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect([count('TIN-HAI-CUA-SO', w1.container), count('TIN-HAI-CUA-SO', w2.container)]).toEqual([1, 1]));
  });

  it('AC-03-23: session thôi xếp hàng / chạy (lượt hỏng trước khi mở) → thôi hiện tin', async () => {
    const chat = fakeSession({ chat: true, state: 'queued' });
    const { engine, live } = setup();
    live.set(chat.id, { partial: null, queuedInput: { stepRunId: RUN, text: 'TIN-HONG' } });
    const view = renderWithEngine(<ConversationTab sessionId={chat.id} session={chat} />, { engine });
    await waitFor(() => expect(count('TIN-HONG')).toBe(1));
    view.rerender(<ConversationTab sessionId={chat.id} session={{ ...chat, state: 'failed' }} />);
    expect(count('TIN-HONG')).toBe(0);
  });
});
