// @vitest-environment jsdom
// T-03-20, T-03-31: tab Sự kiện của màn session (F03 R7, mới nhất trên cùng) trên engine giả.
import { ApiFailure, apiError, type DomainEventView, type Id } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeEvent, fakeImplementEvents, registerFakeEvents } from '../fake/events.ts';
import { prependLive, useSessionEvents } from './useSessionEvents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { eventRow, installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });

function setup(opts: { events?: DomainEventView[]; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  const store = new Map<Id, DomainEventView[]>([[S.id, opts.events ?? fakeImplementEvents(S.id)]]);
  engine.handle('session.get', () => S);
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeEvents(engine, store);
  const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  return { ...r, engine, store, user: userEvent.setup() };
}

const eventCalls = (engine: ReturnType<typeof createFakeEngine>) => engine.calls.filter((c) => c.name === 'session.events');
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const rowIds = () => bodyRows().map((r) => Number(r.dataset['event']));
/** Id từ `from` lùi về `to`. */
const down = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
const turns = (n: number) => Array.from({ length: n }, (_, i) => fakeEvent(S.id, i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }));
const cells = (row: HTMLElement | undefined) => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.querySelector('summary')?.textContent ?? c.textContent);
/** Phát event qua topic của session và chờ engine giả giao xong (giao trong `queueMicrotask`). */
const live = (engine: ReturnType<typeof createFakeEngine>, events: DomainEventView[]) =>
  act(async () => {
    engine.emit(`session:${S.id}`, events.map((event) => ({ type: 'event' as const, event })));
    await new Promise((r) => setTimeout(r, 0));
  });

describe('Tab Sự kiện (F03 R7, T-03-20)', () => {
  it('chỉ tải khi mở tab; bảng mới nhất trên cùng: thời điểm, loại, actor, tóm tắt payload (bung ra JSON)', async () => {
    const { engine, user } = setup();
    const tab = await screen.findByRole('tab', { name: 'Sự kiện' });
    expect(eventCalls(engine)).toHaveLength(0);
    await user.click(tab);
    const table = await screen.findByRole('table', { name: 'Sự kiện của session' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Thời điểm', 'Loại', 'Actor', 'Tóm tắt']);
    expect(bodyRows().map((r) => cells(r).slice(1))).toEqual([
      ['approval_decided', 'người dùng', 'kind=pr · decision=approve · comment=Ổn, gộp được'],
      ['check_result', 'check', 'stepId=test · status=failed · failed=[1]'],
      ['agent_turn', 'agent:coder', 'turn=1 · tokens=12400 · tools=[2]'],
      ['step_started', 'hệ thống', 'stepId=code · attempt=1'],
      ['workspace_created', 'hệ thống', 'branch=aidev/s-1-validate-email · baseSha=c0ffee1'],
      ['session_created', 'người dùng', 'workflowId=implement · title=Thêm validate email'],
    ]);
    expect(eventRow(1).querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-01T09:00:01.000Z');
    const turn = eventRow(4);
    const details = turn.querySelector('details');
    expect(details?.open).toBe(false);
    await user.click(within(turn).getByText('turn=1 · tokens=12400 · tools=[2]'));
    expect(details?.open).toBe(true);
    expect(JSON.parse(details?.querySelector('pre')?.textContent ?? '')).toEqual({ turn: 1, tokens: 12_400, tools: ['edit', 'bash'] });
  });

  it('payload rỗng → "—"; chuỗi dài bị cắt; ký tự đảo hướng / vô hình / tag trong payload hiện ra', async () => {
    const { user } = setup({
      events: [
        fakeEvent(S.id, 1, 'session_state', 'system', {}),
        fakeEvent(S.id, 2, 'tool_blocked', 'system', { reason: 'x'.repeat(80) }),
        fakeEvent(S.id, 3, 'agent_turn', 'agent:coder', { file: 'a\u202Eb\u200B\u{E0041}' }),
      ],
    });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    const [empty, long, evil] = [eventRow(1), eventRow(2), eventRow(3)];
    expect(cells(empty)[3]).toBe('—');
    expect(cells(long)[3]).toBe(`reason=${'x'.repeat(47)}…`);
    expect(evil?.querySelector('summary')?.textContent).toBe('file=a⟨U+202E⟩b⟨U+200B⟩⟨U+E0041⟩');
    expect(evil?.querySelector('pre')?.textContent).toContain('"a⟨U+202E⟩b⟨U+200B⟩⟨U+E0041⟩"');
  });

  it('phân trang 200 event mỗi trang: trang đầu là các event mới nhất, "Tải thêm" lấy event cũ hơn theo cursor', async () => {
    const { engine, user } = setup({ events: turns(250) });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    expect(rowIds()).toEqual(down(250, 51));
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(rowIds()).toEqual(down(250, 1)));
    expect(eventCalls(engine).map((c) => c.input)).toEqual([
      { sessionId: S.id, order: 'desc', limit: 200 },
      { sessionId: S.id, order: 'desc', limit: 200, cursor: '51' },
    ]);
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('event mới của session chèn lên đầu ngay (không gọi lại engine), bỏ trùng', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    const n = eventCalls(engine).length;
    const e7 = fakeEvent(S.id, 7, 'pushed', 'system', { branch: 'aidev/s-1' });
    await live(engine, [e7, fakeEvent(S.id, 6, 'approval_decided', 'user', {})]);
    await waitFor(() => expect(rowIds()).toEqual(down(7, 1)));
    expect(cells(bodyRows()[0]).slice(1)).toEqual(['pushed', 'hệ thống', 'branch=aidev/s-1']);
    await live(engine, [e7]);
    expect(rowIds()).toEqual(down(7, 1));
    expect(eventCalls(engine)).toHaveLength(n);
  });

  it('event mới tới trước và trong lúc "Tải thêm" → lên đầu ngay, ranh giới trang không trùng, không sót', async () => {
    const { engine, store, user } = setup({ events: turns(250) });
    const add = async (id: number) => {
      const e = fakeEvent(S.id, id, 'pushed', 'system', { n: id });
      store.get(S.id)?.push(e);
      await live(engine, [e]);
    };
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    await add(251);
    await waitFor(() => expect(rowIds()).toEqual(down(251, 51)));

    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      open = r;
    });
    engine.handle('session.events', async ({ cursor }) => {
      const items = turns(250).filter((e) => e.id < Number(cursor)).reverse();
      await gate;
      return { items, nextCursor: null };
    });
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await add(252);
    await waitFor(() => expect(rowIds()).toEqual(down(252, 51)));
    await act(async () => {
      open();
      await gate;
    });
    await waitFor(() => expect(rowIds()).toEqual(down(252, 1)));
    expect(eventCalls(engine).map((c) => (c.input as { cursor?: string }).cursor)).toEqual([undefined, '51']);
  });

  it('đổi tab rồi quay lại sau khi đã "Tải thêm" → tải lại các trang, có event mới, không trùng, không sót', async () => {
    const { store, user } = setup({ events: turns(250) });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(250));
    await user.click(screen.getByRole('tab', { name: 'Hội thoại' }));
    store.set(S.id, turns(450));
    await user.click(screen.getByRole('tab', { name: 'Sự kiện' }));
    await waitFor(() => expect(rowIds()).toEqual(down(450, 51)));
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(rowIds()).toEqual(down(450, 1)));
  });

  it('prependLive: gộp vào trang đầu; bỏ trùng; giữ thứ tự id giảm dần; bỏ event thuộc các trang sau', () => {
    const ev = (id: number) => fakeEvent(S.id, id, 'agent_turn', 'agent:coder', {});
    const page = (ids: number[], nextCursor: string | null) => ({ items: ids.map(ev), nextCursor });
    const ids = (d: ReturnType<typeof prependLive>) => d?.pages.map((p) => p.items.map((e) => e.id));
    const two = { pages: [page([9, 7], '7'), page([5, 3], '3')], pageParams: [null, '7'] };
    // 8 đến muộn thuộc trang đầu; 6 thuộc khoảng của trang sau; 9 và 5 đã có.
    expect(ids(prependLive(two, [ev(11), ev(9), ev(8), ev(6), ev(5), ev(10), ev(11)]))).toEqual([[11, 10, 9, 8, 7], [5, 3]]);
    expect(prependLive(two, [ev(9), ev(6)])).toBe(two);
    const all = { pages: [page([], null)], pageParams: [null] };
    expect(ids(prependLive(all, [ev(1), ev(2)]))).toEqual([[2, 1]]);
    expect(prependLive(undefined, [ev(1)])).toBeUndefined();
  });

  it('event đến lúc bảng đang tải không bị kết quả tải đè mất (gộp sau khi tải xong, bỏ trùng)', async () => {
    const { engine, store, user } = setup();
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      open = r;
    });
    engine.handle('session.events', async () => {
      const snapshot = { items: (store.get(S.id) ?? []).toReversed(), nextCursor: null };
      await gate;
      return snapshot;
    });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await waitFor(() => expect(eventCalls(engine)).toHaveLength(1));
    const e7 = fakeEvent(S.id, 7, 'pushed', 'system', { branch: 'aidev/s-1' });
    store.get(S.id)?.push(e7);
    await live(engine, [e7, fakeEvent(S.id, 6, 'approval_decided', 'user', {})]);
    await act(async () => {
      open();
      await gate;
    });
    await waitFor(() => expect(rowIds()).toEqual(down(7, 1)));
    expect(cells(bodyRows()[0]).slice(1)).toEqual(['pushed', 'hệ thống', 'branch=aidev/s-1']);
  });

  it('F03 R7: event đến ngay khi "Tải thêm" vừa bắt đầu, trước khi effect của lần vẽ trước kịp chạy → không bị kết quả tải đè mất', async () => {
    const engine = createFakeEngine();
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    engine.handle('session.events', async ({ cursor }) => {
      if (cursor === undefined) return { items: [4, 3].map((id) => fakeEvent(S.id, id, 'pushed', 'system', {})), nextCursor: '3' };
      await gate;
      return { items: [2, 1].map((id) => fakeEvent(S.id, id, 'pushed', 'system', {})), nextCursor: null };
    });
    let more: () => void = () => undefined;
    let redraw: () => void = () => undefined;
    function Ids() {
      const [, set] = useState(0);
      const q = useSessionEvents(S.id, true);
      more = () => void q.fetchNextPage();
      redraw = () => set((n) => n + 1);
      return <p>{q.data?.map((e) => e.id).join()}</p>;
    }
    const send = (id: number) => engine.emit(`session:${S.id}`, [{ type: 'event', event: fakeEvent(S.id, id, 'pushed', 'system', {}) }]);
    const { container } = renderWithEngine(<Ids />, { engine });
    await waitFor(() => expect(container.textContent).toBe('4,3'));
    // Ngoài `act`: chỉ như vậy React mới để effect chạy sau khi đã vẽ, như trong app.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await new Promise<void>((done) => {
        const seen = new MutationObserver(() => {
          if (container.textContent !== '5,4,3') return;
          seen.disconnect();
          more();
          send(6);
          done();
        });
        seen.observe(container, { subtree: true, childList: true, characterData: true });
        send(5);
        // Màn vẽ lại vì chuyện khác trước khi React Query kịp báo.
        queueMicrotask(() => queueMicrotask(redraw));
      });
      await vi.waitFor(() => expect(container.textContent).toBe('6,5,4,3'));
      open();
      await vi.waitFor(() => expect(container.textContent).toMatch(/,1$/));
      await new Promise((r) => setTimeout(r, 20));
      expect(container.textContent).toBe('6,5,4,3,2,1');
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
  });

  it('event đến ngược thứ tự (9 rồi 8) → cả hai vào bảng, xếp theo id', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    await live(engine, [fakeEvent(S.id, 9, 'pushed', 'system', { n: 9 })]);
    await live(engine, [fakeEvent(S.id, 8, 'pushed', 'system', { n: 8 })]);
    await waitFor(() => expect(rowIds()).toEqual([9, 8, ...down(6, 1)]));
  });

  it('quay lại session đã xem → mở tab tải lại, không hiện cache cũ thiếu event', async () => {
    const S2 = fakeSession({ n: 2, title: 'Phiên khác', state: 'running' });
    const engine = createFakeEngine();
    const store = new Map<Id, DomainEventView[]>([
      [S.id, fakeImplementEvents(S.id)],
      [S2.id, fakeImplementEvents(S2.id)],
    ]);
    engine.handle('session.get', ({ sessionId }) => (sessionId === S2.id ? S2 : S));
    registerFakeTranscript(engine, new Map([[S.id, []], [S2.id, []]]));
    registerFakeEvents(engine, store);
    const user = userEvent.setup();
    const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(6));
    const e7 = fakeEvent(S.id, 7, 'agent_turn', 'agent:coder', { turn: 7 });
    store.get(S.id)?.push(e7);
    await live(engine, [e7]);
    await waitFor(() => expect(bodyRows()).toHaveLength(7));
    r.rerender(<SessionView sessionId={S2.id} />);
    await screen.findByRole('heading', { name: /Phiên khác/ });
    store.get(S.id)?.push(...[8, 9].map((id) => fakeEvent(S.id, id, 'agent_turn', 'agent:coder', { turn: id })));
    r.rerender(<SessionView sessionId={S.id} />);
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(9));
    await live(engine, [fakeEvent(S.id, 10, 'pushed', 'system', {})]);
    await waitFor(() => expect(rowIds()).toEqual(down(10, 1)));
  });

  it('"Tải thêm" lỗi → dòng lỗi cạnh nút, bảng giữ nguyên', async () => {
    const { engine, user } = setup({ events: turns(250) });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    engine.handle('session.events', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Không tải được sự kiện (internal).');
    expect(alert.nextElementSibling?.textContent).toBe('Tải thêm');
    expect(alert.previousElementSibling?.tagName).toBe('TABLE');
    expect(bodyRows()).toHaveLength(200);
  });

  it('chưa có event → câu báo trống; lỗi engine → dòng lỗi', async () => {
    const { user } = setup({ events: [] });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    expect(await screen.findByText('Chưa có sự kiện nào.')).toBeTruthy();
    cleanup();
    const engine = createFakeEngine();
    engine.handle('session.get', () => S);
    registerFakeTranscript(engine, new Map([[S.id, []]]));
    engine.handle('session.events', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    renderWithEngine(<SessionView sessionId={S.id} />, { engine });
    await userEvent.setup().click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được sự kiện (internal).');
  });

  it('JA: nhãn tab, cột, actor', async () => {
    const { user } = setup({ lng: 'ja' });
    await user.click(await screen.findByRole('tab', { name: 'イベント' }));
    const table = await screen.findByRole('table', { name: 'セッションのイベント' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['日時', '種類', '実行者', '概要']);
    expect(cells(eventRow(1))[2]).toBe('ユーザー');
    expect(cells(eventRow(2))[2]).toBe('システム');
  });
});
