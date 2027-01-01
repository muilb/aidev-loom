// T-17-29: "Bắt đầu" thẻ dùng agent (F17 R6, R7, R15, R16; AC-17-03, AC-17-04, AC-17-06, AC-17-22; INV-21, INV-22, INV-24).
import { ApiFailure, type Card, type ClaimView, apiError } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { describe, expect, it, vi } from 'vitest';
import type { NewSession, WorkflowVersion } from '../src/index.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, madeSession, station } from './setup.ts';

const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút xuất', criteria: ['Có nút'], size: 'S', rev: 3 };
const V1 = { source: 'project' as const, hash: '1'.repeat(64) };
const SESSION = '01J0000000000000000000000S';
const T0 = '01J00000000000000000000T00';
const C = { projectId: LOCAL, cardId: card(1).card.id };
const JOB = '01J0000000000000000000000J';
const T_NOW = 1_700_000_000_000;
const REWORK = [{ reason: 'Thiếu test', prUrl: 'https://github.com/a/b/pull/1' }];
const held = (deviceId: string): ClaimView => ({ memberId: ID, deviceId, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null });

async function setup(over: Partial<Card> = {}, { accept = true, auto = false, cap = 2_000_000, plan = true, env = kernelEnv(), before = (): void => undefined } = {}) {
  const s = await station();
  s.board = board([card(1, { ...READY, ...over })], { sprints: [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' }] });
  const flow: { now: WorkflowVersion; lost: number } = { now: { version: V1, blocked: null, params: {}, agentReady: true }, lost: 0 };
  const made: NewSession[] = [];
  /** Các session nguồn mà bản workflow được tra theo. */
  const sources = new Set<string | null>();
  const sessions = {
    tokenCap: () => cap, fixes: { ids: () => [], stopStarting: () => undefined },
    cancel: () => Promise.resolve(),
    create: vi.fn((input: NewSession, _forkFrom: string | null) => (made.push(input), Promise.resolve(SESSION))),
  };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true, linked: () => (auto ? [LOCAL] : []) }, (_, _id, forkFrom, size) => (sources.add(forkFrom), Promise.resolve(forkFrom !== null && flow.lost-- > 0 ? 'fork_lost' : { ...flow.now, params: plan && size === 'M' ? { approvePlan: true } : ({} as WorkflowVersion['params']) })), [], sessions);
  before();
  await e.until('online');
  const { items } = await env.call('board.acceptPreview', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  if (accept) await env.call('board.card.accept', { projectId: LOCAL, items: items.map(({ cardId, contentHash, fromBase, pr }) => ({ cardId, contentHash, fromBase, workflow: V1, pr: pr && { target: 'new_pr' as const, headSha: null } })) });
  const sent = () => s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { name: string; input: unknown }).map((c) => [c.name, c.input]);
  const links = () => env.db.prepare('SELECT claim_token AS token, session_id AS session, closed_at IS NULL AS open FROM board_link').all();
  const asking = () => env.db.prepare('SELECT claim_token AS id, asking_mark AS mark FROM board_link WHERE asking_mark IS NOT NULL').all<{ id: string; mark: string }>();
  const audit = () => env.events.map((x) => [x.type, x.actor, x.payload]).filter(([type]) => type !== 'board_card_accepted');
  const start = (expectedRev = 3) => env.call('board.card.start', { ...C, expectedRev });
  const refused = () => env.callError('board.card.start', { ...C, expectedRev: 3 });
  return { s, env, stop: e.stop, flow, sources, sessions, made, sent, links, asking, audit, start, refused };
}

it('AC-17-03: đã nhận thì chưa chạy; bấm "Bắt đầu" → giữ thẻ, rồi tạo session đúng bản đã nhận', async () => {
  const t = await setup();
  expect([t.sent(), t.made]).toEqual([[], []]);
  await expect(t.start()).resolves.toEqual({ sessionId: SESSION });
  expect(t.sent()).toEqual([['card.claim', { cardId: C.cardId, expectedRev: 3 }]]);
  expect(t.made).toEqual([{
    projectId: LOCAL, workflowId: 'implement', title: 'Việc 1', request: 'Thêm nút xuất\n\nDone when:\n- Có nút', params: {}, budget: { tokens: 500_000 }, expectedWorkflow: V1,
  }]);
  expect(t.links()).toEqual([{ token: T0, session: SESSION, open: 1 }]);
  expect(t.audit()).toEqual([['board_card_claimed', 'user', { ...C, sessionId: SESSION }]]);
  expect((await t.env.call('board.get', { projectId: LOCAL })).local[0]).toMatchObject({ sessionId: SESSION, needsPrLink: false });
});

it('AC-17-63: thẻ có bình luận → yêu cầu của session làm thẻ không có chữ nào của bình luận, kể cả lần sửa', async () => {
  for (const rework of [[], REWORK]) {
    const t = await setup({ rework });
    t.s.comments = [{ id: ID, cardId: C.cardId, memberId: ID, at: 1, text: 'BINH-LUAN-RIENG', fromStaleClaim: false }];
    expect((await t.env.call('board.card', C)).log?.comments).toHaveLength(1);
    await t.start();
    expect(t.made).toHaveLength(1);
    expect(JSON.stringify(t.made)).toContain('Thêm nút xuất');
    expect(JSON.stringify(t.made)).not.toContain('BINH-LUAN-RIENG');
  }
});

it.each([
  ['S', 2_000_000, true, 500_000, {}], ['S', 300_000, true, 300_000, {}], ['M', 2_000_000, true, 2_000_000, { approvePlan: true }],
  ['M', 1_000_000, true, 1_000_000, { approvePlan: true }], ['M', 5_000_000, false, 2_000_000, {}],
] as const)('AC-17-22: cỡ %s, trần app %i, workflow có duyệt plan: %s → %i token', async (size, cap, plan, tokens, params) => {
  const t = await setup({ size }, { cap, plan });
  await t.start();
  expect(t.made[0]).toMatchObject({ budget: { tokens } });
  expect(t.made[0]?.params).toEqual(params);
});

it('AC-17-02: máy tự lấy thẻ đã nhận → cùng đường với nút "Bắt đầu", audit ghi là máy làm', async () => {
  const env = kernelEnv();
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  const t = await setup({}, { auto: true, env });
  await vi.waitFor(() => expect(t.audit()).toEqual([['board_card_claimed', 'system', { ...C, sessionId: SESSION }]]), { timeout: 10_000 });
  // Có session rồi thì máy còn báo tiến độ (T-17-30), tới lúc nào cũng được.
  expect([t.sent().filter(([name]) => name !== 'card.progress'), t.links()]).toEqual([[['card.claim', { cardId: C.cardId, expectedRev: 3 }]], [{ token: T0, session: SESSION, open: 1 }]]);
});

it('AC-17-04: máy khác đang giữ thẻ → báo đã có người giữ, không tạo session', async () => {
  const t = await setup();
  Object.assign(t.s, { refuse: 'move_refused', refusal: 'claimed' });
  expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'card_claimed' });
  expect([t.made, t.links(), t.audit()]).toEqual([[], [], []]);
});

it('bảng đang hiện thẻ có người giữ → báo ngay, không hỏi trạm', async () => {
  const t = await setup();
  t.s.push({ seq: 6, change: { type: 'card', card: card(1, READY).card, claim: held('01J0000000000000000000000Z') } });
  await vi.waitFor(async () => expect((await t.env.call('board.get', { projectId: LOCAL })).board?.seq).toBe(6), { timeout: 10_000 });
  expect(await t.refused()).toMatchObject({ reason: 'card_claimed' });
  expect(t.sent()).toEqual([]);
});

it('INV-22, AC-17-06: chưa nhận, workflow đổi hoặc chưa tin cậy, thẻ khác bản đang thấy → không giữ thẻ', async () => {
  expect(await (await setup({}, { accept: false })).refused()).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
  const t = await setup();
  t.flow.now = { version: V1, blocked: 'workflow_untrusted', params: {}, agentReady: true };
  expect(await t.refused()).toMatchObject({ reason: 'not_accepted', details: { blocked: 'workflow_untrusted' } });
  t.flow.now = { version: { ...V1, hash: '2'.repeat(64) }, blocked: null, params: {}, agentReady: true };
  expect(await t.refused()).toMatchObject({ reason: 'not_accepted' });
  t.flow.now = { version: V1, blocked: null, params: {}, agentReady: true };
  expect(await t.env.callError('board.card.start', { ...C, expectedRev: 2 })).toMatchObject({ reason: 'card_changed' });
  expect([t.sent(), t.made]).toEqual([[], []]);
});

it('không đọc được tham số của workflow → không giữ thẻ, không âm thầm bỏ bước duyệt plan', async () => {
  const t = await setup({ size: 'M' });
  t.flow.now = { version: null, blocked: 'workflow_invalid', params: {}, agentReady: false };
  expect(await t.refused()).toMatchObject({ reason: 'not_accepted' });
  expect([t.sent(), t.made]).toEqual([[], []]);
});

it('T-06-70: máy thiếu agent cho bước phải chạy → nói lý do, không giữ thẻ rồi trả lại', async () => {
  const t = await setup({ size: 'M' });
  t.flow.now = { version: V1, blocked: null, params: {}, agentReady: false };
  expect(await t.refused()).toMatchObject({ code: 'validation_failed', reason: 'agent_unavailable' });
  expect([t.sent(), t.made, t.links(), t.audit()]).toEqual([[], [], [], []]);
});

it('R15: tạo session lỗi → trả thẻ kèm mã lỗi, không gửi thông điệp; người bấm thấy lỗi gốc', async () => {
  const t = await setup();
  t.sessions.create.mockRejectedValue(new ApiFailure(apiError('conflict', 'chi tiết ở /home/an', { reason: 'workflow_changed' })));
  expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
  await vi.waitFor(() => expect(t.sent()).toHaveLength(2), { timeout: 10_000 });
  expect(t.sent()[1]).toEqual(['card.release', { cardId: C.cardId, claimToken: T0, reason: 'App không tạo được session (workflow_changed)' }]);
  expect(t.links()).toEqual([{ token: T0, session: null, open: 0 }]);
  expect(t.audit()).toEqual([['board_card_released', 'system', { ...C, sessionId: null, cause: 'session_not_created' }]]);
});

it('mất mạng lúc trả thẻ → tin trả thẻ nằm trong hàng chờ', async () => {
  const t = await setup();
  t.sessions.create.mockImplementation(async () => {
    await t.s.close();
    throw new ApiFailure(apiError('conflict', 'x', { reason: 'project_busy' }));
  });
  await t.refused();
  expect((await t.env.call('board.status', {})).unsent).toBe(1);
});

it('R23b: lần sửa đồng ý làm lại từ base → session mới từ base, kèm link PR trước', async () => {
  const t = await setup({ rework: REWORK });
  await t.start();
  expect(t.made[0]?.request).toContain('Previous pull request, not included in this branch:\nhttps://github.com/a/b/pull/1');
  expect(t.sessions.create).toHaveBeenCalledWith(expect.anything(), null, null);
});

it('AC-17-13, R23: máy này có session trước → session mới tách từ session đó, đủ ngân sách và bước duyệt như lần đầu', async () => {
  const env = kernelEnv();
  const t = await setup({ rework: REWORK, size: 'M' }, { env, before: () => madeSession(env.db, { id: EPOCH, projectId: LOCAL, cardId: C.cardId, pr: REWORK[0]?.prUrl ?? '' }) });
  await t.start();
  expect([...t.sources]).toEqual([EPOCH]);
  expect(t.sessions.create).toHaveBeenCalledWith(expect.objectContaining({ budget: { tokens: 2_000_000 }, params: { approvePlan: true }, expectedWorkflow: V1 }), EPOCH, null);
  expect(t.made[0]?.request).not.toContain('not included in this branch');
  expect(t.links()).toContainEqual({ token: T0, session: SESSION, open: 1 });
});

it('T-06-70: lần sửa tách từ session trước mà bản hiện tại thiếu agent → không chặn sớm, `session.fork` tự kiểm bản của nó', async () => {
  const env = kernelEnv();
  const t = await setup({ rework: REWORK }, { env, before: () => madeSession(env.db, { id: EPOCH, projectId: LOCAL, cardId: C.cardId, pr: REWORK[0]?.prUrl ?? '' }) });
  t.flow.now = { version: V1, blocked: null, params: {}, agentReady: false };
  await t.start();
  expect(t.sessions.create).toHaveBeenCalledWith(expect.anything(), EPOCH, null);
});

it.each([1, 9])('R23b: đã nhận để tách từ session trước mà nay không tách được (%i lần tra) → không tự chạy từ base, không xin giữ thẻ', async (times) => {
  const env = kernelEnv();
  const t = await setup({ rework: REWORK }, { env, before: () => madeSession(env.db, { id: EPOCH, projectId: LOCAL, cardId: C.cardId, pr: REWORK[0]?.prUrl ?? '' }) });
  t.flow.lost = times;
  expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
  expect([t.sent(), t.made]).toEqual([[], []]);
});

it('không ghi được audit → không xin giữ thẻ', async () => {
  const t = await setup({}, { accept: false, env: kernelEnv({ keyring: null }) });
  const [item] = (await t.env.call('board.acceptPreview', { projectId: LOCAL })).items;
  t.env.db.prepare("INSERT INTO board_accept VALUES (?, ?, ?, 'project', ?, 'normal', 1, '01J0000000000000000000000E', 5, NULL, NULL)").run(C.cardId, LOCAL, item?.contentHash, V1.hash);
  await expect(t.start()).rejects.toThrow();
  expect([t.sent(), t.made]).toEqual([[], []]);
});

it('đang tạo session: không nhắc dán link; máy thôi giữ trong lúc đó mà tạo lỗi thì không trả thẻ lần nữa', async () => {
  const t = await setup();
  t.sessions.create.mockImplementation(async () => {
    t.s.push({ seq: 6, change: { type: 'card', card: card(1, { ...READY, state: 'doing', rev: 4 }).card, claim: held(ID) } });
    await vi.waitFor(async () => expect((await t.env.call('board.get', { projectId: LOCAL })).board?.seq).toBe(6), { timeout: 10_000 });
    expect((await t.env.call('board.get', { projectId: LOCAL })).local[0]).toMatchObject({ sessionId: null, needsPrLink: false });
    t.env.db.exec('DELETE FROM board_link');
    throw new ApiFailure(apiError('conflict', 'x', { reason: 'project_busy' }));
  });
  expect(await t.refused()).toMatchObject({ reason: 'project_busy' });
  expect([t.sent().length, t.audit(), (await t.env.call('board.status', {})).unsent]).toEqual([1, [], 0]);
});

it('INV-24: trạm đã cấp quyền giữ nhưng mất câu trả lời → xin lại bằng cùng mã lệnh, vẫn chỉ một session', async () => {
  const t = await setup();
  t.s.dropReplies = 1;
  await expect(t.start()).resolves.toEqual({ sessionId: SESSION });
  const ids = t.s.seen.filter((r) => r.path === '/v1/commands').map((r) => (r.body as { commandId: string }).commandId);
  expect([ids.length, new Set(ids).size, t.made.length]).toEqual([2, 1, 1]);
});

describe('app tắt hay mất mạng khi trạm vừa cấp mã giữ', () => {
  const ids = (t: Awaited<ReturnType<typeof setup>>) => t.s.seen.filter((r) => r.path === '/v1/commands').map((r) => (r.body as { commandId: string }).commandId);
  const RELEASE = ['card.release', { cardId: C.cardId, claimToken: T0, reason: 'App tắt trước khi tạo session' }];
  const lost = async () => {
    const t = await setup();
    t.s.dropReplies = 2;
    expect(await t.refused()).toMatchObject({ reason: 'station_offline' });
    expect([t.links(), t.asking()]).toEqual([[{ token: ids(t)[0], session: null, open: 0 }], [{ id: ids(t)[0], mark: expect.stringMatching(/^[0-9a-f]{64}$/) }]]);
    return t;
  };

  /** App mới, còn lại đúng các dòng đã ghi xuống đĩa. */
  const reopen = async (t: Awaited<ReturnType<typeof setup>>, before: (db: KernelEnv['db']) => void = () => undefined) => {
    t.stop();
    const { env, until } = engine({ address: t.s.address, cert: t.s.cert, joined: JOINED }, KEY, kernelEnv(), { get: () => ({ remote: null, linkedId: ID }), link: () => true });
    for (const { id, mark } of t.asking()) env.db.prepare('INSERT INTO board_link VALUES (?, NULL, ?, ?, 1, ?, 1, ?, NULL)').run(id, LOCAL, C.cardId, T_NOW, mark);
    before(env.db);
    await until('online');
    return { links: () => env.db.prepare('SELECT claim_token AS token, session_id AS session, closed_at IS NULL AS open FROM board_link').all(), audit: () => env.events.map((x) => [x.type, x.actor, x.payload]) };
  };

  it('mở lại app → gửi lại đúng mã lệnh, nhận lại mã giữ rồi trả thẻ, không tạo session', async () => {
    const t = await lost();
    const { links, audit } = await reopen(t);
    await vi.waitFor(() => expect(t.sent()).toHaveLength(4), { timeout: 10_000 });
    expect([t.sent()[2]?.[0], t.sent()[3]]).toEqual(['card.claim', RELEASE]);
    expect(new Set(ids(t).slice(0, 3)).size).toBe(1);
    expect([links(), t.made]).toEqual([[], []]);
    expect(audit()).toEqual([['board_card_released', 'system', { ...C, sessionId: null, cause: 'session_not_created' }]]);
  });

  it('bấm lại trước khi kịp gỡ → nhận lại đúng lần giữ đó và chạy bình thường', async () => {
    const t = await lost();
    await expect(t.start()).resolves.toEqual({ sessionId: SESSION });
    expect(new Set(ids(t)).size).toBe(1);
    expect(t.links()).toEqual([{ token: T0, session: SESSION, open: 1 }]);
    expect(t.env.db.prepare('SELECT attempt FROM board_link').all()).toEqual([{ attempt: 1 }]);
  });

  it('app tắt sau khi tạo session → tìm lại đúng session đó, giữ thẻ, không trả', async () => {
    const t = await lost();
    const request = 'Thêm nút xuất\n\nDone when:\n- Có nút';
    const { links, audit } = await reopen(t, (db) => {
      db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('${LOCAL}', 'p', 'p', 1), ('${ID}', 'q', 'q', 1);
        INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{"workflow":{"steps":[]}}', 1)`);
      const add = db.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'h', 't', ?, '{}', 'running', ?, 1)");
      // Tạo từ trước, yêu cầu khác, đã thuộc thẻ khác, hoặc của project khác: không phải session của lần này.
      add.run(ID, 1, LOCAL, request, 1);
      add.run(EPOCH, 2, LOCAL, 'việc khác', T_NOW);
      add.run(JOB, 3, LOCAL, request, T_NOW);
      db.prepare("INSERT INTO board_link VALUES ('khác', ?, ?, 'thẻ khác', 1, 1, 1, NULL, NULL)").run(JOB, LOCAL);
      add.run('01J0000000000000000000000Q', 4, ID, request, T_NOW);
      add.run(SESSION, 5, LOCAL, request, T_NOW);
    });
    await vi.waitFor(() => expect(links()).toContainEqual({ token: T0, session: SESSION, open: 1 }), { timeout: 10_000 });
    expect(audit()).toEqual([['board_card_claimed', 'system', { ...C, sessionId: SESSION }]]);
    expect(t.sent().filter(([name]) => name === 'card.release')).toEqual([]);
    // Session đã nối lại thì thẻ được báo tiến độ ngay, không đợi session đổi lần nữa; và chỉ một tin.
    const progress = () => t.sent().filter(([name]) => name === 'card.progress');
    await vi.waitFor(() => expect(progress()).toHaveLength(1), { timeout: 10_000 });
    await new Promise((ok) => setTimeout(ok, 200));
    expect(progress()).toEqual([['card.progress', expect.objectContaining({ cardId: C.cardId, claimToken: T0 })]]);
  });

  it('nối lại trong lúc đang tạo session → không coi là dở dang', async () => {
    const t = await setup();
    t.sessions.create.mockImplementation(async () => {
      await t.env.call('board.projects', { projectId: LOCAL });
      t.s.streams[0]?.end();
      await vi.waitFor(() => expect(t.s.streams).toHaveLength(2), { timeout: 4000 });
      return SESSION;
    });
    await t.start();
    expect([t.sent().map(([name]) => name), t.links()]).toEqual([['card.claim'], [{ token: T0, session: SESSION, open: 1 }]]);
  });

  it('yêu cầu đã khác lần xin dở dang → xin bằng mã mới; lần xin cũ được gỡ mà không trả nhầm lần giữ mới', async () => {
    const t = await lost();
    t.env.db.exec("UPDATE board_link SET asking_mark = 'khac'");
    await t.start();
    // App nối lại lúc nào cũng được, trước hay sau lần xin mới: hỏi lại lần xin cũ rồi trả thẻ của lần đó.
    const released = () => t.sent().filter(([name]) => name === 'card.release');
    await vi.waitFor(() => expect(released()).toHaveLength(1), { timeout: 10_000 });
    const claims = t.s.seen.map((r) => r.body as { commandId: string; name: string } | null).filter((c) => c?.name === 'card.claim');
    expect(new Set(claims.map((c) => c?.commandId)).size).toBe(2);
    const [link] = t.links() as { token: string }[];
    expect(t.links()).toEqual([{ token: link?.token, session: SESSION, open: 1 }]);
    expect(released()).not.toEqual([['card.release', expect.objectContaining({ claimToken: link?.token })]]);
  });

  it('lần xin dở dang không che session của lần trước', async () => {
    const t = await setup();
    t.env.db.prepare(`INSERT INTO board_link VALUES ('T', '${EPOCH}', ?, ?, 1, 1, 1, NULL, NULL)`).run(LOCAL, C.cardId);
    t.s.dropReplies = 2;
    await t.refused();
    expect((await t.env.call('board.get', { projectId: LOCAL })).local[0]).toMatchObject({ sessionId: EPOCH });
  });

  it('lệnh cũ chưa tới trạm → trạm từ chối, thôi nhớ, không trả thẻ nào', async () => {
    const t = await lost();
    t.s.refuseCommand = 'card_changed';
    const { links, audit } = await reopen(t);
    await vi.waitFor(() => expect(links()).toEqual([]), { timeout: 10_000 });
    expect([t.sent().length, t.sent()[2], audit()]).toEqual([3, ['card.claim', { cardId: C.cardId, expectedRev: Number.MAX_SAFE_INTEGER }], []]);
  });
});
