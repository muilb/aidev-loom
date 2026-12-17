// @vitest-environment jsdom
// T-03-20: tab Sự kiện của màn session (F03 R7) trên engine giả.
import { ApiFailure, apiError, type DomainEventView, type Id } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeEvent, fakeImplementEvents, registerFakeEvents } from '../fake/events.ts';
import { appendLive } from './useSessionEvents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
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
const cells = (row: HTMLElement | undefined) => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.querySelector('summary')?.textContent ?? c.textContent);
/** Phát event qua topic của session và chờ engine giả giao xong (giao trong `queueMicrotask`). */
const live = (engine: ReturnType<typeof createFakeEngine>, events: DomainEventView[]) =>
  act(async () => {
    engine.emit(`session:${S.id}`, events.map((event) => ({ type: 'event' as const, event })));
    await new Promise((r) => setTimeout(r, 0));
  });

describe('Tab Sự kiện (F03 R7, T-03-20)', () => {
  it('chỉ tải khi mở tab; bảng: thời điểm, loại, actor, tóm tắt payload (bung ra JSON)', async () => {
    const { engine, user } = setup();
    const tab = await screen.findByRole('tab', { name: 'Sự kiện' });
    expect(eventCalls(engine)).toHaveLength(0);
    await user.click(tab);
    const table = await screen.findByRole('table', { name: 'Sự kiện của session' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Thời điểm', 'Loại', 'Actor', 'Tóm tắt']);
    const rows = bodyRows();
    expect(rows.map((r) => cells(r).slice(1))).toEqual([
      ['session_created', 'người dùng', 'workflowId=implement · title=Thêm validate email'],
      ['workspace_created', 'hệ thống', 'branch=aidev/s-1-validate-email · baseSha=c0ffee1'],
      ['step_started', 'hệ thống', 'stepId=code · attempt=1'],
      ['agent_turn', 'agent:coder', 'turn=1 · tokens=12400 · tools=[2]'],
      ['check_result', 'check', 'stepId=test · status=failed · failed=[1]'],
      ['approval_decided', 'người dùng', 'kind=pr · decision=approve · comment=Ổn, gộp được'],
    ]);
    expect(rows[0]?.querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-01T09:00:01.000Z');
    const details = rows[3]?.querySelector('details');
    expect(details?.open).toBe(false);
    await user.click(within(rows[3] as HTMLElement).getByText('turn=1 · tokens=12400 · tools=[2]'));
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
    const [empty, long, evil] = bodyRows();
    expect(cells(empty)[3]).toBe('—');
    expect(cells(long)[3]).toBe(`reason=${'x'.repeat(47)}…`);
    expect(evil?.querySelector('summary')?.textContent).toBe('file=a⟨U+202E⟩b⟨U+200B⟩⟨U+E0041⟩');
    expect(evil?.querySelector('pre')?.textContent).toContain('"a⟨U+202E⟩b⟨U+200B⟩⟨U+E0041⟩"');
  });

  it('phân trang 200 event mỗi trang, cũ trước; "Tải thêm" lấy trang sau theo cursor', async () => {
    const events = Array.from({ length: 250 }, (_, i) => fakeEvent(S.id, i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }));
    const { engine, user } = setup({ events });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    expect(bodyRows()).toHaveLength(200);
    expect(cells(bodyRows()[0])[3]).toBe('turn=1');
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(250));
    expect(cells(bodyRows()[249])[3]).toBe('turn=250');
    expect(eventCalls(engine).map((c) => (c.input as { cursor?: string }).cursor)).toEqual([undefined, '200']);
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('event mới của session nối vào cuối ngay (không gọi lại engine), bỏ trùng; chưa tới trang cuối thì không nối', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    const n = eventCalls(engine).length;
    const e7 = fakeEvent(S.id, 7, 'pushed', 'system', { branch: 'aidev/s-1' });
    await live(engine, [e7, fakeEvent(S.id, 6, 'approval_decided', 'user', {})]);
    await waitFor(() => expect(bodyRows()).toHaveLength(7));
    expect(cells(bodyRows()[6]).slice(1)).toEqual(['pushed', 'hệ thống', 'branch=aidev/s-1']);
    await live(engine, [e7]);
    expect(bodyRows()).toHaveLength(7);
    expect(eventCalls(engine)).toHaveLength(n);
    cleanup();
    const many = Array.from({ length: 201 }, (_, i) => fakeEvent(S.id, i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }));
    const r = setup({ events: many });
    await r.user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    await live(r.engine, [fakeEvent(S.id, 500, 'pushed', 'system', {})]);
    // Tín hiệu dương: "Tải thêm" lấy hết trang sau, rồi event live mới nối vào → event 500 đã bị bỏ, không nằm chờ.
    await r.user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(201));
    await live(r.engine, [fakeEvent(S.id, 501, 'pushed', 'system', {})]);
    await waitFor(() => expect(bodyRows()).toHaveLength(202));
  });

  it('appendLive: chỉ nối khi trang cuối là cuối danh sách; bỏ trùng; giữ thứ tự id; bỏ event thuộc trang trước', () => {
    const ev = (id: number) => fakeEvent(S.id, id, 'agent_turn', 'agent:coder', {});
    const data = (nextCursor: string | null) => ({ pages: [{ items: [ev(1), ev(2)], nextCursor: '2' }, { items: [ev(3), ev(5)], nextCursor }], pageParams: [null, '2'] });
    const notAtEnd = data('5');
    expect(appendLive(notAtEnd, [ev(6)])).toBe(notAtEnd);
    const ids = (d: ReturnType<typeof appendLive>) => d?.pages.flatMap((p) => p.items.map((e) => e.id));
    expect(ids(appendLive(data(null), [ev(7), ev(5), ev(4), ev(2), ev(6), ev(7)]))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(appendLive(undefined, [ev(1)])).toBeUndefined();
  });

  it('event đến lúc bảng đang tải không bị kết quả tải đè mất (gộp sau khi tải xong, bỏ trùng)', async () => {
    const { engine, store, user } = setup();
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      open = r;
    });
    engine.handle('session.events', async () => {
      const snapshot = { items: [...(store.get(S.id) ?? [])], nextCursor: null };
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
    await waitFor(() => expect(bodyRows()).toHaveLength(7));
    expect(cells(bodyRows()[6]).slice(1)).toEqual(['pushed', 'hệ thống', 'branch=aidev/s-1']);
  });

  it('event đến ngược thứ tự (9 rồi 8) → cả hai vào bảng, xếp theo id', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table');
    await live(engine, [fakeEvent(S.id, 9, 'pushed', 'system', { n: 9 })]);
    await live(engine, [fakeEvent(S.id, 8, 'pushed', 'system', { n: 8 })]);
    await waitFor(() => expect(bodyRows().slice(6).map((r) => cells(r)[3])).toEqual(['n=8', 'n=9']));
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
    await waitFor(() =>
      expect(bodyRows().map((row) => cells(row)[1])).toEqual([...fakeImplementEvents(S.id).map((e) => e.type), 'agent_turn', 'agent_turn', 'agent_turn', 'pushed']),
    );
  });

  it('"Tải thêm" lỗi → dòng lỗi cạnh nút, bảng giữ nguyên', async () => {
    const many = Array.from({ length: 250 }, (_, i) => fakeEvent(S.id, i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }));
    const { engine, user } = setup({ events: many });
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
    expect(cells(bodyRows()[0])[2]).toBe('ユーザー');
    expect(cells(bodyRows()[1])[2]).toBe('システム');
  });
});
