// T-17-37 phần 2: máy tự lấy thẻ đã nhận (F17 R12, R13, R14; AC-17-02, AC-17-05, AC-17-07). Chạy `service-board-take` trên bản nhận thật của `service-board`; luật từng điều kiện: `take-rules.test.ts` ở gói đó.
import { ApiFailure, apiError, type BoardCard, type BoardSettings, type BoardSnapshot, DEFAULT_BOARD_SETTINGS, type Card } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccept } from '../src/accept.ts';
import { createTaker } from '@aidev/service-board-take';
import type { Connection } from '@aidev/service-station-link';
import type { Mirror } from '../src/mirror.ts';
import type { BoardDeps, WorkflowVersion } from '../src/index.ts';
import { takePorts } from '../src/take-ports.ts';
import { ID, JOINED, LOCAL, board, card } from './setup.ts';

const OTHER = '01J0000000000000000000000C';
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S' };
const FLOW: WorkflowVersion = { version: { source: 'project', hash: '1'.repeat(64) }, blocked: null, params: {}, agentReady: true };
const NOON = new Date(2026, 0, 5, 12).getTime();
const HOUR = 3_600_000;
const cleanups: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
afterEach(() => {
  for (const c of cleanups.splice(0).reverse()) c();
  vi.useRealTimers();
});

/** `boards`: thẻ theo project trên máy. Mã trên trạm của `OTHER` đứng trước mã của `LOCAL`. */
async function setup(boards: Record<string, BoardCard[]>, saved: Partial<BoardSettings> = {}) {
  const env = kernelEnv();
  cleanups.push(() => env.close());
  env.setNow(NOON);
  env.db.exec(`CREATE TABLE board_link (claim_token TEXT PRIMARY KEY, session_id TEXT, project_id TEXT, card_id TEXT, attempt INTEGER, created_at INTEGER, closed_at INTEGER);
    CREATE TABLE board_accept (card_id TEXT PRIMARY KEY, project_id TEXT, content_hash TEXT, workflow_source TEXT, workflow_hash TEXT, mode TEXT, accepted_at INTEGER, station_epoch TEXT, station_seq INTEGER, pr_target TEXT, pr_head TEXT);
    CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 0)`);
  let settings: BoardSettings = { ...DEFAULT_BOARD_SETTINGS, joined: JOINED, ...saved };
  const view = { connection: 'online' } as ReturnType<Connection['view']>;
  /** `lacks`: cỡ thẻ mà máy thiếu agent cho một bước. */
  const flow: { now: WorkflowVersion; lacks?: Card['size'] } = { now: FLOW };
  const stationId: Record<string, string> = { [LOCAL]: '01J00000000000000000000S02', [OTHER]: '01J00000000000000000000S01' };
  const errors: unknown[] = [];
  const deps = {
    settings: { get: () => settings }, workflow: (_p: string, _w: string, _f: string | null, size: Card['size']) => Promise.resolve({ ...flow.now, ...(flow.lacks === size && { agentReady: false }) }), onError: (e: unknown) => errors.push(e),
    projects: { linked: () => Object.keys(boards), get: (id: string) => ({ remote: null, linkedId: stationId[id] ?? null }) },
  } as unknown as BoardDeps;
  const sprints = [{ id: ID, projectId: ID, name: 'S', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' as const }];
  const read = vi.fn((id: string, _by?: 'user' | 'app'): Promise<BoardSnapshot | null> => Promise.resolve(board(boards[id] ?? [], { sprints })));
  const last = vi.fn((id: string): BoardSnapshot | null => board(boards[id] ?? [], { sprints }));
  const mirror = { board: read, last } as unknown as Mirror;
  const accept = createAccept(env.services, deps, mirror);
  for (const projectId of Object.keys(boards)) {
    const items = (await accept.preview(projectId)).items.map(({ cardId, contentHash, fromBase, workflow }) => ({ cardId, contentHash, fromBase, workflow: workflow ?? { source: 'project' as const, hash: '' } }));
    if (items.length > 0) await accept.accept({ projectId, items });
  }
  let seq = 0;
  /** Một session từ thẻ, ở trạng thái đã cho. */
  const session = (state: string, cardId = `cũ ${seq}`, projectId: string = LOCAL): string => {
    const id = `s${++seq}`;
    env.db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, 'h', '', '{}', ?, 0, 0)").run(id, seq, state);
    env.db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES (?, ?, ?, ?, 1, 0)').run(id, id, projectId, cardId);
    return id;
  };
  const emit = (type: string, sessionId: string | null, payload: object) => env.services.events.transact((e) => e({ type, actor: 'system', ...(sessionId && { sessionId }), payload } as never));
  const start = vi.fn((input: { projectId: string; cardId: string; expectedRev: number }): Promise<unknown> => Promise.resolve(session('running', input.cardId, input.projectId)));
  const onChange = vi.fn();
  const onCard = vi.fn();
  const taker = createTaker({ services: env.services, deps, connection: { view: () => view } as Connection, ...takePorts(mirror, accept), start, onChange, onCard });
  cleanups.push(taker.close);
  const settle = async (ms = 250): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));
  await settle();
  const again = async () => (taker.kick(), await settle(), taker.waiting());
  return { env, taker, start, read, last, onChange, onCard, view, flow, errors, boards, sprints, session, emit, settle, again, set: (p: Partial<BoardSettings>) => void (settings = { ...settings, ...p }), started: () => start.mock.calls.map(([c]) => c.cardId) };
}
const id = (n: number): string => card(n).card.id;
const finish = (t: Awaited<ReturnType<typeof setup>>, session: string, to: string, reason?: string) => {
  t.env.db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run(to, session);
  t.emit('session_state', session, { from: 'running', to, ...(reason && { reason }) });
};

it('AC-17-02: ba thẻ đã nhận → chạy lần lượt theo thứ tự trên bảng, xong thẻ này mới lấy thẻ sau, không cần ai bấm', async () => {
  const t = await setup({ [LOCAL]: [card(1, { ...READY, position: 30 }), card(2, { ...READY, position: 10, rev: 7 }), card(3, { ...READY, position: 20 })] });
  expect(t.start.mock.calls).toEqual([[{ projectId: LOCAL, cardId: id(2), expectedRev: 7 }]]);
  expect(t.taker.waiting()).toEqual([{ reason: 'sessions_full', value: 1 }]);
  for (const [n, next] of [[1, 3], [2, 1]] as const) {
    finish(t, `s${n}`, 'succeeded');
    await t.settle();
    expect(t.started().at(-1)).toBe(id(next));
  }
  finish(t, 's3', 'succeeded');
  await t.settle();
  expect(t.started()).toHaveLength(3);
  expect(t.taker.waiting()).toEqual([]);
  expect(t.errors).toEqual([]);
});

it('AC-17-45, R13: session sửa theo góp ý đang chạy không chiếm chỗ; máy vẫn lấy thẻ và chỉ đếm một việc', async () => {
  const t = await setup({ [LOCAL]: [card(1, { ...READY, position: 1 }), card(2, { ...READY, position: 2 })] }, { level: 0 });
  // Session sửa tách từ session của thẻ nhưng không giữ thẻ nào: không có dòng ở `board_link` (F17 R23c).
  t.env.db.exec("INSERT INTO sessions (id, seq, parent_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('sửa', 100, NULL, 'h', '', '{}', 'running', 0, 0)");
  t.set({ level: 1 });
  expect(await t.again()).toEqual([{ reason: 'sessions_full', value: 1 }]);
  expect(t.started()).toEqual([id(1)]);
});

it('cho chạy hai việc cùng lúc → lấy hai thẻ trong một lượt; project xếp theo mã trên trạm, không theo máy', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)], [OTHER]: [card(2, READY), card(3, READY)] }, { maxSessions: 2 });
  expect(t.started()).toEqual([id(2), id(3)]);
});

it('mức 0 hoặc chưa nối trạm → không lấy và không mở bảng nào; bật mức 1 thì lấy', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.read.mockClear();
  expect(await t.again()).toEqual([]);
  t.set({ level: 1, joined: null });
  expect(await t.again()).toEqual([]);
  expect([t.read.mock.calls.length, t.started()]).toEqual([0, []]);
  t.set({ joined: JOINED });
  await t.again();
  expect(t.started()).toEqual([id(1)]);
});

it('mất nối, lệch phiên bản, tạm dừng → không lấy, nêu lý do; hết thì tự lấy ở nhịp sau', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { paused: true });
  expect(t.taker.waiting()).toEqual([{ reason: 'paused' }]);
  t.view.connection = 'version_mismatch';
  expect(await t.again()).toEqual([{ reason: 'version_mismatch' }, { reason: 'paused' }]);
  expect(t.onChange).toHaveBeenCalledTimes(2);
  await t.again();
  expect(t.onChange).toHaveBeenCalledTimes(2);
  expect(t.started()).toEqual([]);
  t.view.connection = 'online';
  t.set({ paused: false });
  await t.settle(30_500);
  expect(t.started()).toEqual([id(1)]);
});

it('bấm "Tạm dừng" trong lúc đang tra bảng → không lấy nữa', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.read.mockImplementationOnce(() => (t.set({ paused: true }), Promise.resolve(board(t.boards[LOCAL] ?? [], { sprints: t.sprints }))));
  expect(await t.again()).toEqual([{ reason: 'paused' }]);
  expect(t.started()).toEqual([]);
});

it('AC-17-05: thẻ bị sửa sau khi nhận → không lấy, nói có mấy thẻ cần nhận lại; thẻ chưa nhận hay của người khác thì không tính', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY), card(2, READY)] }, { level: 0 });
  t.boards[LOCAL] = [card(1, { ...READY, request: 'Khác' }), card(2, { ...READY, size: 'M' }), card(3, READY), card(4, { ...READY, assigneeId: LOCAL })];
  t.set({ level: 1 });
  expect(await t.again()).toEqual([{ reason: 'needs_accept', value: 2 }]);
  t.flow.now = { ...FLOW, version: { source: 'project', hash: '2'.repeat(64) } };
  t.boards[LOCAL] = [card(1, READY)];
  expect(await t.again()).toEqual([{ reason: 'needs_accept', value: 1 }]);
  expect(t.started()).toEqual([]);
});

it.each([
  [{ blocked: 'workflow_untrusted' as const }, 'workflow_untrusted'], [{ blocked: 'project_untrusted' as const }, 'project_untrusted'], [{ agentReady: false }, 'agent_not_ready'],
])('AC-17-06: %o → không lấy, nêu %s', async (over, reason) => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.flow.now = { ...FLOW, ...over };
  t.set({ level: 1 });
  expect(await t.again()).toEqual([{ reason }]);
  expect(t.started()).toEqual([]);
});

it('T-06-70: cùng workflow, máy thiếu agent chỉ với thẻ cỡ M → lấy thẻ S; thẻ M thì không, và nói lý do', async () => {
  for (const [size, started, waiting] of [['S', [card(1).card.id], []], ['M', [], [{ reason: 'agent_not_ready' }]]] as const) {
    const t = await setup({ [LOCAL]: [card(1, { ...READY, size })] }, { level: 0 });
    t.flow.lacks = 'M';
    t.set({ level: 1 });
    expect([await t.again(), t.started()]).toEqual([waiting, started]);
  }
});

it('T-06-70: thẻ S đứng trên thẻ M cùng workflow, máy chỉ thiếu agent với cỡ M → mỗi thẻ xét riêng, vẫn lấy thẻ S', async () => {
  const t = await setup({ [LOCAL]: [card(1, { ...READY, position: 1 }), card(2, { ...READY, size: 'M', position: 2 })] }, { level: 0 });
  t.flow.lacks = 'M';
  t.set({ level: 1 });
  await t.again();
  expect(t.started()).toEqual([id(1)]);
});

it('AC-17-07: ba việc đang chờ duyệt → không lấy; một việc được duyệt thì lấy ngay', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  for (let n = 1; n <= 3; n++) t.env.db.prepare("INSERT INTO approvals VALUES (?, ?, NULL, 'plan', 'pending', '{}')").run(`a${n}`, t.session('waiting'));
  t.set({ level: 1 });
  expect(await t.again()).toEqual([{ reason: 'approvals_full', value: 3 }]);
  t.env.db.exec("UPDATE approvals SET state = 'decided' WHERE id = 'a2'");
  t.emit('approval_decided', 's2', {});
  await t.settle();
  expect(t.started()).toEqual([id(1)]);
});

it('AC-17-07: hai việc lỗi liên tiếp → dừng; "Nhận tiếp" thì đếm lại từ 0; tắt app giữa chừng và session không từ thẻ không tính', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { paused: true });
  const fail = (reason?: string) => finish(t, t.session('running'), 'failed', reason);
  const reasons = async () => (await t.again()).filter((w) => w.reason === 'failed_streak');
  fail('check_failed');
  fail('interrupted');
  t.env.db.exec("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('x', 99, 'h', '', '{}', 'failed', 0, 0)");
  t.emit('session_state', 'x', { from: 'running', to: 'failed', reason: 'check_failed' });
  expect(await reasons()).toEqual([]);
  // Tới bước duyệt thay đổi thì đếm lại từ 0; bước duyệt plan thì không.
  const good = t.session('running');
  t.emit('approval_requested', good, { kind: 'changes' });
  fail();
  t.emit('approval_requested', good, { kind: 'plan' });
  expect(await reasons()).toEqual([]);
  fail();
  expect(await reasons()).toEqual([{ reason: 'failed_streak', value: 2 }]);
  finish(t, good, 'succeeded');
  t.env.setNow(NOON + 1);
  t.set({ resumedAt: NOON, paused: false });
  await t.again();
  expect(t.started()).toEqual([id(1)]);
});

it('không tạo được session thì thẻ được trả lại → tính là việc lỗi, nên máy không lấy lại chính thẻ đó mãi', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.start.mockImplementation(({ projectId, cardId }) => {
    t.emit('board_card_released', null, { projectId, cardId, sessionId: null, cause: 'session_not_created' });
    return Promise.reject(new ApiFailure(apiError('conflict', 'x')));
  });
  t.set({ level: 1 });
  await t.again();
  await t.settle(5 * 60_000);
  expect(t.started()).toEqual([id(1), id(1)]);
  expect(t.taker.waiting()).toEqual([{ reason: 'failed_streak', value: 2 }]);
  // Người dùng tự trả lại thẻ thì không phải việc lỗi.
  t.set({ resumedAt: t.env.services.now() });
  t.env.setNow(NOON + 5);
  t.emit('board_card_released', null, { projectId: LOCAL, cardId: id(1), sessionId: null, cause: 'user' });
  t.set({ paused: true });
  expect(await t.again()).toEqual([{ reason: 'paused' }]);
});

it('AC-17-07: trần token trong ngày tính theo 02 §14.2, theo ngày của máy, chỉ session từ thẻ', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0, dailyTokens: 100_000 });
  const turn = (session: string, at: number, [input, output, cached]: number[]) => {
    const run = `r${session}${at}`;
    t.env.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'x', 1, 1, 'succeeded')").run(run, session);
    t.env.db.prepare("INSERT INTO agent_turns (id, step_run_id, provider, input_tokens, output_tokens, cache_read, started_at) VALUES (?, ?, 'p', ?, ?, ?, ?)").run(run, run, input ?? 0, output ?? 0, cached ?? 0, at);
  };
  const s = t.session('succeeded');
  turn(s, NOON - 13 * HOUR, [900_000, 0, 0]);
  turn(s, NOON - 11 * HOUR, [100_000, 9_999, 11_111]);
  t.set({ level: 1, paused: true });
  expect(await t.again()).toEqual([{ reason: 'paused' }]);
  turn(s, NOON, [1, 0, 0]);
  expect(await t.again()).toEqual([{ reason: 'paused' }, { reason: 'daily_tokens', value: 100_000 }]);
});

it('trạm đã cho giữ nhưng chưa báo xuống → không xin lại thẻ đó; bắt đầu hỏng vì lỗi lạ thì báo ra ngoài', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY), card(2, READY)] }, { maxSessions: 8, level: 0 });
  t.set({ level: 1 });
  await t.again();
  expect(t.started()).toEqual([id(1), id(2)]);
  t.env.db.exec('DELETE FROM board_link');
  t.start.mockRejectedValue(new Error('hỏng'));
  await t.again();
  expect(t.errors).toMatchObject([{ message: 'hỏng' }]);
});

describe('AC-17-37: trạm từ chối thẻ trên cùng', () => {
  const refuse = (reason: string) => new ApiFailure(apiError('conflict', 'x', { reason }));
  async function refusing(times: number, reason = 'transition_not_allowed') {
    const t = await setup({ [LOCAL]: [card(1, READY), card(2, READY)] }, { level: 0 });
    for (let i = 0; i < times; i++) t.start.mockRejectedValueOnce(refuse(reason));
    t.set({ level: 1 });
    await t.again();
    return t;
  }

  it('một, hai lần rồi được → thẻ đó vẫn chạy trước; mỗi lần cách 30 giây, có thay đổi khác cũng không thử sớm hơn', async () => {
    const t = await refusing(2);
    expect(await t.again()).toEqual([]);
    await t.settle(28_000);
    expect(t.started()).toEqual([id(1)]);
    await t.settle(2_000);
    expect(t.started()).toEqual([id(1), id(1)]);
    await t.settle(30_500);
    expect(t.started()).toEqual([id(1), id(1), id(1)]);
    expect([t.taker.skipped({ cardId: id(1), rev: 1 }), t.onCard.mock.calls]).toEqual([undefined, []]);
  });

  it('ba lần liên tiếp → bỏ qua kèm lý do, chạy thẻ kế tiếp ngay', async () => {
    const t = await refusing(3);
    await t.settle(61_000);
    expect(t.started()).toEqual([id(1), id(1), id(1), id(2)]);
    expect(t.taker.skipped({ cardId: id(1), rev: 1 })).toBe('transition_not_allowed');
    expect(t.onCard.mock.calls).toEqual([[LOCAL, id(1)]]);
    finish(t, 's1', 'succeeded');
    expect(await t.again()).toEqual([{ reason: 'card_refused', value: 1 }]);
    await t.settle(120_000);
    expect(t.started()).toHaveLength(4);
  });

  it('đổi thẻ hoặc bấm "Nhận tiếp" → xét lại, đếm lại từ đầu', async () => {
    const t = await refusing(3, 'ma-la');
    await t.settle(61_000);
    finish(t, 's1', 'succeeded');
    expect([t.taker.skipped({ cardId: id(1), rev: 1 }), t.taker.skipped({ cardId: id(1), rev: 2 })]).toEqual(['other', undefined]);
    t.start.mockRejectedValueOnce(refuse('card_claimed'));
    t.taker.reconsider();
    expect([t.taker.skipped({ cardId: id(1), rev: 1 }), t.onCard.mock.calls.length]).toEqual([undefined, 2]);
    await t.again();
    expect(t.started().slice(4)).toEqual([id(1)]);
    await t.settle(31_000);
    expect(t.started().slice(4)).toEqual([id(1), id(1)]);
  });

  it.each([['station_offline'], ['station_version'], ['too_many_attempts']])('%s là lỗi tạm thời → không tính là từ chối, thử lại như cũ', async (reason) => {
    const t = await refusing(5, reason);
    await t.settle(200_000);
    expect(t.started()).toEqual([1, 1, 1, 1, 1, 1].map(id));
    expect(t.onCard).not.toHaveBeenCalled();
  });
});

it('AC-17-39: máy tự đọc bảng thì không tính là người dùng mở bảng', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)], [OTHER]: [] }, { level: 0 });
  t.read.mockClear();
  t.set({ level: 1 });
  await t.again();
  expect([...new Set(t.read.mock.calls.map(([, by]) => by))]).toEqual(['app']);
});

it('AC-17-39: bảng không có bản đủ mới, hoặc tải lại hỏng → không lấy việc theo bản cũ, project khác vẫn chạy', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)], [OTHER]: [card(2, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.read.mockResolvedValue(null);
  expect(await t.again()).toEqual([]);
  t.read.mockRejectedValue(new ApiFailure(apiError('internal', 'x')));
  expect(await t.again()).toEqual([{ reason: 'board_unavailable' }]);
  expect(t.started()).toEqual([]);
  t.read.mockImplementation((id) => Promise.resolve(id === LOCAL ? null : board(t.boards[id] ?? [], { sprints: t.sprints })));
  await t.again();
  expect(t.started()).toEqual([id(2)]);
});

it.each(['offline', 'version_mismatch'] as const)('AC-17-36, AC-17-39: %s quá 60 giây, bảng không đọc được nữa → vẫn nói vì sao chờ, có nối lại thì chỉ lấy theo bảng mới', async (connection) => {
  const t = await setup({ [LOCAL]: [card(1, READY), card(2, READY)] }, { level: 0 });
  t.set({ level: 1, paused: true });
  await t.again();
  t.set({ paused: false });
  t.view.connection = connection;
  t.read.mockRejectedValue(new ApiFailure(apiError('conflict', 'x', { reason: 'station_offline' })));
  expect(await t.again()).toEqual([{ reason: connection }]);
  t.view.connection = 'online';
  expect(await t.again()).toEqual([{ reason: 'board_unavailable' }]);
  expect(t.started()).toEqual([]);
  t.read.mockResolvedValue(board([card(2, READY)], { sprints: t.sprints }));
  await t.again();
  expect(t.started()).toEqual([id(2)]);
});

it.each(['offline', 'connecting', 'version_mismatch'] as const)('AC-17-36, T-17-57: vừa mở app mà %s, bản sao đã cũ → nói ngay lý do; đợi bao lâu cũng không hỏi trạm, không lấy việc', async (connection) => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.view.connection = connection;
  t.read.mockClear().mockRejectedValue(new ApiFailure(apiError('conflict', 'x', { reason: 'station_offline' })));
  const reason = connection === 'version_mismatch' ? connection : 'offline';
  expect(await t.again()).toEqual([{ reason }]);
  await t.settle(10 * 60_000);
  expect([t.taker.waiting(), t.read.mock.calls, t.started()]).toEqual([[{ reason }], [], []]);
});

it('T-17-57: đang nối mà mọi bảng đều không tải được → nói lý do; một bảng tải được thì thôi', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)], [OTHER]: [card(2, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.read.mockRejectedValue(new ApiFailure(apiError('internal', 'Trạm trả lời sai dạng', { reason: 'station_reply' })));
  expect(await t.again()).toEqual([{ reason: 'board_unavailable' }]);
  t.read.mockImplementation((id) => (id === LOCAL ? Promise.reject(new Error('hỏng')) : Promise.resolve(board([], { sprints: t.sprints }))));
  expect(await t.again()).toEqual([]);
  expect(t.started()).toEqual([]);
  t.read.mockImplementation((id) => Promise.resolve(board(t.boards[id] ?? [], { sprints: t.sprints })));
  await t.again();
  expect(t.started()).toEqual([id(2)]);
});

it('không có sprint đang mở → không xin trạm thẻ nào', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.read.mockResolvedValue(board([card(1, READY)], { sprints: [] }));
  expect(await t.again()).toEqual([]);
  expect(t.started()).toEqual([]);
});

it('hai project trên máy cùng ghép một project của trạm → chạy ở đúng project đã nhận', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)], [OTHER]: [card(1, READY)] });
  expect(t.start.mock.calls).toEqual([[{ projectId: LOCAL, cardId: id(1), expectedRev: 1 }]]);
});

it('có thay đổi trong lúc đang xét → xét lại sau lượt đó, không đợi nhịp sau', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.read.mockImplementationOnce(() => (t.taker.kick(), Promise.resolve(board([]))));
  t.taker.kick();
  await t.settle(500);
  expect(t.started()).toEqual([id(1)]);
});

it('đóng app → không lấy gì nữa', async () => {
  const t = await setup({ [LOCAL]: [card(1, READY)] }, { level: 0 });
  t.set({ level: 1 });
  t.taker.kick();
  t.taker.close();
  t.taker.kick();
  await t.settle(60_000);
  expect(t.started()).toEqual([]);
});
