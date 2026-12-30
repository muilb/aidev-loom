// T-17-38: "Tạm dừng nhận việc", "Nhận tiếp", "Dừng hết" (F17 R13, R17; AC-17-08, AC-17-09). Với engine và DB thật: `engine-host/test/board.test.ts`.
import { ApiFailure, apiError, type Card, type WaitingFor } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { NewSession, WorkflowVersion } from '../src/index.ts';
import { ID, JOINED, KEY, LOCAL, board, card, engine, reason, station } from './setup.ts';

const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S' };
const V1 = { source: 'project' as const, hash: '1'.repeat(64) };
const FLOW: WorkflowVersion = { version: V1, blocked: null, agentReady: true };
const cardId = card(1).card.id;

async function setup() {
  const s = await station();
  s.board = board([card(1, READY)], { sprints: [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' }] });
  const env = kernelEnv();
  env.db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 0);
    CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)`);
  let seq = 0;
  const session = (state: string, linked = true): string => {
    const id = `01J0000000000000000000000${++seq}`;
    env.db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, 'h', '', '{}', ?, 0, 0)").run(id, seq, state);
    if (linked) env.db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES (?, ?, ?, ?, 1, 0)').run(`t${seq}`, id, LOCAL, id);
    return id;
  };
  const end = (id: string, state: string): void => void env.db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run(state, id);
  const sessions = {
    tokenCap: () => 1, hasPlanApproval: () => Promise.resolve(false),
    create: vi.fn((_: NewSession) => Promise.resolve(session('queued', false))),
    fixes: { ids: vi.fn((): string[] => []), stopStarting: vi.fn() },
    cancel: vi.fn((id: string) => Promise.resolve(end(id, 'cancelled'))),
  };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level: 0 }, KEY, env, { linked: () => [LOCAL], get: () => ({ remote: null, linkedId: ID }) }, () => Promise.resolve(FLOW), [], sessions);
  await e.until('online');
  const { items } = await env.call('board.acceptPreview', { projectId: LOCAL });
  await env.call('board.card.accept', { projectId: LOCAL, items: items.map((i) => ({ cardId: i.cardId, contentHash: i.contentHash, fromBase: i.fromBase, workflow: V1 })) });
  const stopAll = () => env.call('board.stopAll', { confirmed: true });
  const cancelled = () => sessions.cancel.mock.calls.map(([id]) => id);
  const status = () => env.call('board.status', {});
  return { s, e, env, session, end, sessions, stopAll, cancelled, status };
}

it('AC-17-08: tạm dừng có tác dụng ngay và bảng nói rõ; "Nhận tiếp" thì máy tự lấy thẻ lại ngay', async () => {
  const t = await setup();
  await t.env.call('board.pause', {});
  t.e.edit({ level: 1 });
  await vi.waitFor(async () => expect((await t.status()).waiting).toEqual([{ reason: 'paused' }]), { timeout: 10_000 });
  expect(t.sessions.create).not.toHaveBeenCalled();
  t.env.setNow(1_800_000_000_000);
  await t.env.call('board.resume', {});
  expect(t.e.settings()).toMatchObject({ paused: false, resumedAt: 1_800_000_000_000 });
  await vi.waitFor(() => expect(t.sessions.create).toHaveBeenCalledOnce(), { timeout: 10_000 });
});

it('AC-17-09: "Dừng hết" → tạm dừng và huỷ đúng session từ thẻ đang chạy, đang xếp hàng; chờ duyệt, đã dừng và session khác giữ nguyên', async () => {
  const t = await setup();
  const mine = [t.session('running'), t.session('queued')];
  for (const state of ['waiting', 'paused', 'succeeded']) t.session(state);
  t.session('running', false);
  await expect(t.stopAll()).resolves.toEqual({ cancelled: 2 });
  expect(t.cancelled()).toEqual(mine);
  expect(t.e.settings().paused).toBe(true);
  expect((await t.env.callError('board.stopAll', {})).code).toBe('invalid_input');
});

it('AC-17-38: một đang chạy, ba đang chờ duyệt, chờ nhập, chờ session con → bảng nói ba session được giữ; "Dừng hết" chỉ huỷ session đang chạy', async () => {
  const t = await setup();
  const running = t.session('running');
  for (const waitingFor of ['approval', 'input', 'children'] satisfies WaitingFor[]) t.env.db.prepare('UPDATE sessions SET waiting_for = ? WHERE id = ?').run(waitingFor, t.session('waiting'));
  t.session('waiting', false);
  expect((await t.status()).waitingSessions).toBe(3);
  await expect(t.stopAll()).resolves.toEqual({ cancelled: 1 });
  expect([t.cancelled(), (await t.status()).waitingSessions]).toEqual([[running], 3]);
});

it('AC-17-45: session sửa theo góp ý trên PR cũng được đếm và bị huỷ; đang chờ duyệt thì được giữ', async () => {
  const t = await setup();
  const mine = [t.session('running'), t.session('running', false)];
  const fixes = [mine[1] ?? '', t.session('waiting', false), t.session('succeeded', false)];
  t.sessions.fixes.ids.mockReturnValue(fixes);
  t.session('running', false);
  expect(await t.status()).toMatchObject({ runningSessions: 2, waitingSessions: 1 });
  await expect(t.stopAll()).resolves.toEqual({ cancelled: 2 });
  expect(t.cancelled()).toEqual(mine);
  // Báo cho phần giao sửa đang chạy dở trước khi huỷ, để không có session nào sinh ra sau lần huỷ.
  expect(t.sessions.fixes.stopStarting.mock.invocationCallOrder[0]).toBeLessThan(t.sessions.cancel.mock.invocationCallOrder[0] ?? 0);
  expect(await t.status()).toMatchObject({ runningSessions: 0, waitingSessions: 1 });
});

it('số session đang chờ hoặc đang chạy đổi → màn hình được báo ngay, không đổi thì không báo thêm', async () => {
  const t = await setup();
  const one = t.session('running');
  const move = (to: string): void => {
    t.end(one, to);
    t.env.services.events.transact((emit) => emit({ type: 'session_state', actor: 'system', sessionId: one, payload: { from: 'running', to } } as never));
  };
  const told = () => t.env.published.flatMap((p) => p.events as { type: string; status?: { waitingSessions: number; runningSessions: number } }[]).filter((e) => e.type === 'status').map((e) => [e.status?.runningSessions, e.status?.waitingSessions]);
  const before = told().length;
  for (const to of ['queued', 'waiting', 'waiting', 'running']) move(to);
  // Từ lúc bảng mở (0, 0): xếp hàng cũng tính là đang chạy, chờ hai lần chỉ báo một.
  expect(told().slice(before)).toEqual([[1, 0], [0, 1], [1, 0]]);
});

it('thẻ đang bắt đầu dở lúc bấm "Dừng hết" → việc đang chạy dừng ngay, session vừa sinh ra cũng bị huỷ', async () => {
  const t = await setup();
  const running = t.session('running');
  let made = (_: string): void => undefined;
  t.sessions.create.mockImplementation(() => new Promise((resolve) => (made = resolve)));
  const start = t.env.call('board.card.start', { projectId: LOCAL, cardId, expectedRev: 1 });
  await vi.waitFor(() => expect(t.sessions.create).toHaveBeenCalled(), { timeout: 10_000 });
  const stop = t.stopAll();
  await vi.waitFor(() => expect(t.cancelled()).toEqual([running]), { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 20));
  const late = t.session('queued', false);
  made(late);
  await expect(start).resolves.toEqual({ sessionId: late });
  await expect(stop).resolves.toEqual({ cancelled: 2 });
  expect(t.cancelled()).toEqual([running, late]);
});

it('AC-17-09: máy đang tự bắt đầu dở một thẻ lúc bấm "Dừng hết" → session sinh ra ngay sau đó cũng bị huỷ', async () => {
  const t = await setup();
  let made = (_: string): void => undefined;
  t.sessions.create.mockImplementation(() => new Promise((resolve) => (made = resolve)));
  t.e.edit({ level: 1 });
  await vi.waitFor(() => expect(t.sessions.create).toHaveBeenCalled(), { timeout: 10_000 });
  const stop = t.stopAll();
  await new Promise((r) => setTimeout(r, 20));
  const late = t.session('queued', false);
  made(late);
  await expect(stop).resolves.toEqual({ cancelled: 1 });
  expect(t.cancelled()).toEqual([late]);
});

it('một session không huỷ được → vẫn huỷ các session khác, rồi báo lỗi; session tự xong đúng lúc đó thì không phải lỗi', async () => {
  const t = await setup();
  const [gone, stuck, ok] = [t.session('running'), t.session('running'), t.session('running')];
  const refuse = new ApiFailure(apiError('conflict', 'x', { reason: 'invalid_transition' } as never));
  t.sessions.cancel.mockImplementation((id) => (id === ok ? Promise.resolve(t.end(ok, 'cancelled')) : (id === gone && t.end(gone, 'succeeded'), Promise.reject(refuse))));
  expect(await reason(t.e, 'board.stopAll', { confirmed: true })).toBe('invalid_transition');
  expect(t.cancelled()).toEqual([gone, stuck, ok]);
  t.end(stuck, 'failed');
  const last = t.session('running');
  t.sessions.cancel.mockImplementation((id) => (t.end(id, 'succeeded'), Promise.reject(refuse)));
  await expect(t.stopAll()).resolves.toEqual({ cancelled: 0 });
  expect(t.cancelled().at(-1)).toBe(last);
});

it('AC-17-37: trạm từ chối thẻ ba lần → thẻ trên bảng hiện lý do; "Nhận tiếp" → lý do hết và máy xin lại', async () => {
  const t = await setup();
  const local = async () => (await t.env.call('board.get', { projectId: LOCAL })).local[0]?.startRefused;
  const asked = () => t.s.seen.filter((r) => (r.body as { name?: string } | null)?.name === 'card.claim').length;
  t.s.refuseCommand = 'card_changed';
  // Giờ của app chạy nhanh, còn trạm vẫn trả lời qua mạng thật.
  const rest = setTimeout;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    t.e.edit({ level: 1 });
    for (let i = 0; i < 300 && (await local()) === undefined; i++) {
      vi.advanceTimersByTime(1_000);
      await new Promise((done) => rest(done, 10));
    }
    // Nhịp đang hẹn theo giờ giả phải chạy xong trước khi trả lại giờ thật.
    vi.advanceTimersByTime(1_000);
    await new Promise((done) => rest(done, 50));
  } finally {
    vi.useRealTimers();
  }
  expect(await local()).toBe('card_changed');
  expect(asked()).toBe(3);
  expect((await t.status()).waiting).toEqual([{ reason: 'card_refused', value: 1 }]);
  t.s.refuseCommand = null;
  await t.env.call('board.resume', {});
  expect(await local()).toBeUndefined();
  await vi.waitFor(() => expect(t.sessions.create).toHaveBeenCalledOnce(), { timeout: 10_000 });
});
