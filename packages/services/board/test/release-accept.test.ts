// T-17-63, T-17-66: thẻ bị trả lại phải nhận lại, ở máy này hay máy khác (F17 R11, R15, R26; AC-17-40), ở mức 1 và không tạm dừng, trên lõi thật và trạm giả.
import { ApiFailure, type Card, type CardLog, type ClaimView, STATION_LIMITS, apiError } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { BoardDeps } from '../src/index.ts';
import { LOG_PAGES_MAX } from '../src/returned.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const FLOW = { source: 'project' as const, hash: '1'.repeat(64) };
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S', rev: 3 };
const C = { projectId: LOCAL, cardId: card(1).card.id };
const CLAIM: ClaimView = { memberId: ID, deviceId: ID, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null };
const sprints = [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' as const }];
/** Máy gộp thay đổi 200 ms rồi mới xét: chờ đủ vài lượt để chắc là nó không lấy. */
const TURNS_MS = 800;

/** Bảng của trạm có thẻ 1 giao cho người này; mức 0 thì máy chưa tự lấy. */
async function setup(level: 0 | 1 = 1) {
  const s = await station();
  s.board = board([card(1, READY)], { sprints });
  const env = kernelEnv();
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  let made = 0;
  const create = vi.fn(() => Promise.resolve(`01J000000000000000000000S${++made}`));
  const sessions: BoardDeps['sessions'] = { fixes: { ids: () => [], stopStarting: () => undefined }, tokenCap: () => 2_000_000, hasPlanApproval: () => Promise.resolve(true), cancel: () => Promise.resolve(), create };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true, linked: () => [LOCAL] },
    () => Promise.resolve({ version: FLOW, blocked: null, agentReady: true }), [], sessions);
  await e.until('online');
  const claims = () => s.seen.filter((r) => r.path === '/v1/commands' && (r.body as { name: string }).name === 'card.claim').length;
  const local = async () => (await env.call('board.get', { projectId: LOCAL })).local[0]?.accept;
  const offered = async () => (await env.call('board.acceptPreview', { projectId: LOCAL })).items;
  const accept = async () => env.call('board.card.accept', { projectId: LOCAL, items: (await offered()).map(({ cardId, contentHash, fromBase }) => ({ cardId, contentHash, fromBase, workflow: FLOW })) });
  const taken = (n: number) => vi.waitFor(() => expect([claims(), create.mock.calls.length]).toEqual([n, n]), { timeout: 5000 });
  const seen = (seq: number) => vi.waitFor(async () => expect((await env.call('board.get', { projectId: LOCAL })).board?.seq).toBe(seq), { timeout: 8000 });
  const push = async (seq: number, over: Partial<Card>, claim: ClaimView | null) => {
    s.push({ seq, change: { type: 'card', card: card(1, { ...READY, ...over }).card, claim } });
    await seen(seq);
  };
  const changed = () => env.published.flatMap((p) => p.events as { type: string; cardId?: string }[]).filter((x) => x.type === 'changed' && x.cardId === C.cardId).length;
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  return { s, e, env, create, claims, local, offered, accept, taken, seen, push, changed };
}
type Env = Awaited<ReturnType<typeof setup>>;

/** Máy không tự lấy lại, thẻ hiện nút nhận; bấm nhận thì máy chạy tiếp. */
async function mustAcceptAgain(t: Env): Promise<void> {
  await new Promise((r) => setTimeout(r, TURNS_MS));
  expect([t.claims(), await t.local(), (await t.offered()).map((i) => i.cardId)]).toEqual([1, 'none', [C.cardId]]);
  await t.accept();
  await t.taken(2);
}

it('AC-17-40: bấm "Trả lại" thẻ máy này đang giữ → máy không tự chạy lại, phải nhận lại', async () => {
  const t = await setup();
  await t.accept();
  await t.taken(1);
  await t.push(6, { state: 'doing', rev: 4 }, CLAIM);
  const before = t.changed();
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Bận' });
  // Tin của trạm có thể tới trước khi lần nhận bị xoá, nên máy tự báo màn hình thêm một lần.
  expect(t.changed()).toBeGreaterThan(before);
  await t.push(7, { rev: 5 }, null);
  await mustAcceptAgain(t);
}, 20_000);

it('AC-17-40: thành viên khác trả lại thẻ của máy mất liên lạc, máy nối lại → cũng phải nhận lại', async () => {
  const t = await setup();
  await t.accept();
  await t.taken(1);
  await t.push(6, { state: 'doing', rev: 4 }, CLAIM);
  await t.s.close();
  await vi.waitFor(async () => expect((await t.env.call('board.status', {})).connection).toBe('offline'), { timeout: 8000 });

  // Mỗi thẻ báo trạm tối đa 5 giây một lần: cho đồng hồ giả qua mốc đó.
  t.env.setNow(t.env.services.now() + 10_000);
  const back = await station(t.s.cert, t.s.port);
  back.board = board([card(1, { ...READY, rev: 5 })], { sprints, seq: 7 });
  back.refuseCommand = 'claim_expired';
  await vi.waitFor(() => expect(back.streams).toHaveLength(1), { timeout: 8000 });
  back.push({ seq: 7, change: { type: 'card', card: card(1, { ...READY, rev: 5 }).card, claim: null } });
  await t.seen(7);
  const claims = () => back.seen.filter((r) => r.path === '/v1/commands' && (r.body as { name: string }).name === 'card.claim').length;
  await vi.waitFor(() => expect(t.env.events.at(-1)).toMatchObject({ type: 'board_card_released', payload: { cause: 'claim_expired' } }), { timeout: 8000 });
  back.refuseCommand = null;
  await new Promise((r) => setTimeout(r, TURNS_MS));
  expect([claims(), await t.local(), (await t.offered()).map((i) => i.cardId)]).toEqual([0, 'none', [C.cardId]]);
  back.claims = 1;
  await t.accept();
  await vi.waitFor(() => expect([claims(), t.create.mock.calls.length]).toEqual([1, 2]), { timeout: 5000 });
}, 30_000);

it('AC-17-40: thẻ đã bị trả lại mà trạm chưa trả lời máy vừa nối lại → máy không lấy, bấm "Bắt đầu" thì báo chưa nhận; nhận lại rồi trạm mới trả lời → lần nhận mới còn nguyên, máy chạy', async () => {
  const t = await setup();
  await t.accept();
  await t.taken(1);
  await t.push(6, { state: 'doing', rev: 4 }, CLAIM);
  // Trạm không trả lời lần báo nào, nên máy vẫn nhớ lần giữ cũ.
  const later = t.env.services.now() + 10_000;
  t.env.setNow(later);
  t.s.refuseCommand = 'internal';
  t.s.history = RETURNED;
  await t.push(7, { rev: 5 }, null);
  await new Promise((r) => setTimeout(r, TURNS_MS));
  expect([t.claims(), await t.local()]).toEqual([1, 'accepted']);
  expect(await t.env.callError('board.card.start', { ...C, expectedRev: 5 })).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
  expect([t.claims(), await t.local()]).toEqual([1, 'none']);

  await t.accept();
  expect(await t.local()).toBe('accepted');
  t.s.refuseCommand = 'claim_expired';
  t.env.setNow(later + 60 * 60_000);
  await t.push(8, { rev: 6 }, null);
  await vi.waitFor(() => expect(t.env.events.at(-1)).toMatchObject({ type: 'board_card_released', payload: { cause: 'claim_expired' } }), { timeout: 8000 });
  t.s.refuseCommand = null;
  expect(await t.local()).toBe('accepted');
  await t.push(9, { rev: 7 }, null);
  await vi.waitFor(() => expect(t.create).toHaveBeenCalledTimes(2), { timeout: 8000 });
}, 30_000);

it('R15: app tự trả thẻ vì không tạo được session → lần nhận vẫn còn, máy thử lại được', async () => {
  const t = await setup();
  t.create.mockRejectedValueOnce(new ApiFailure(apiError('conflict', 'x', { reason: 'project_busy' })));
  await t.accept();
  await vi.waitFor(() => expect(t.env.events.at(-1)).toMatchObject({ payload: { cause: 'session_not_created' } }), { timeout: 5000 });
  expect(await t.local()).toBe('accepted');
}, 20_000);

it('trả lại thẻ do máy khác giữ → lần nhận cũ của thẻ đó trên máy này cũng mất', async () => {
  const t = await setup(0);
  await t.push(6, {}, null);
  t.env.db.prepare("INSERT INTO board_accept VALUES (?, ?, 'x', 'project', 'x', 'normal', 1, NULL, NULL, NULL, NULL)").run(C.cardId, LOCAL);
  expect(await t.local()).toBe('stale');
  const before = t.changed();
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Máy kia mất liên lạc' });
  expect([await t.local(), t.changed()]).toEqual(['none', before + 1]);
});

const OTHER = '01J0000000000000000000000Z';
const entry = (seq: number, action: string, deviceId = OTHER): CardLog['history'][number] => ({ seq, at: 1, memberId: ID, deviceId, action, fields: ['state'], moved: null, reason: null });
/** Máy kia lấy thẻ ở số 6, trả lại ở số 7. */
const RETURNED = [entry(4, 'card.release'), entry(6, 'card.claim'), entry(7, 'card.release')];

/** Đã nhận ở số 5 nhưng chưa lấy; rồi thẻ đổi tới số 7 và máy được tự lấy. */
async function heard(history: CardLog['history'] | null): Promise<Env> {
  const t = await setup(0);
  await t.accept();
  t.s.history = history;
  await t.push(6, { state: 'doing', rev: 4 }, { ...CLAIM, deviceId: OTHER });
  await t.push(7, { rev: 5 }, null);
  t.e.edit({ level: 1 });
  return t;
}

it('T-17-66: máy khác của cùng người đã làm rồi trả lại thẻ → máy này không tự chạy; nhận lại thì chạy ngay', async () => {
  const t = await heard(RETURNED);
  await vi.waitFor(async () => expect(await t.local()).toBe('none'), { timeout: 5000 });
  expect([t.claims(), (await t.offered()).map((i) => i.cardId)]).toEqual([0, [C.cardId]]);
  await t.accept();
  await t.taken(1);
}, 20_000);

it('T-17-66: bấm "Bắt đầu" thẻ đã bị trả lại ở máy khác → báo chưa nhận, không giữ thẻ', async () => {
  const t = await setup(0);
  await t.accept();
  t.s.history = RETURNED;
  const before = t.changed();
  expect(await t.env.callError('board.card.start', { ...C, expectedRev: 3 })).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
  expect([t.claims(), await t.local(), t.changed()]).toEqual([0, 'none', before + 1]);
});

it('T-17-66: người dùng nhận lại đúng lúc app đang tra lịch sử → lần nhận mới còn nguyên, máy chạy theo nó', async () => {
  const t = await setup(0);
  const items = (await t.offered()).map(({ cardId, contentHash, fromBase }) => ({ cardId, contentHash, fromBase, workflow: FLOW }));
  await t.accept();
  t.s.history = RETURNED;
  let answer = (): void => undefined;
  t.s.logHeld = new Promise((r) => (answer = r));
  const refused = t.env.callError('board.card.start', { ...C, expectedRev: 3 });
  await vi.waitFor(() => expect(t.s.seen.some((r) => r.path.includes('/log'))).toBe(true), { timeout: 10_000 });
  await t.push(7, { rev: 5 }, null);
  expect((await t.env.call('board.card.accept', { projectId: LOCAL, items })).accepted).toEqual([C.cardId]);
  answer();
  expect(await refused).toMatchObject({ reason: 'not_accepted' });
  expect([t.claims(), await t.local()]).toEqual([0, 'accepted']);
  t.e.edit({ level: 1 });
  await t.taken(1);
}, 20_000);

it.each([
  ['lịch sử chỉ có lần trả lại từ trước khi nhận', [entry(4, 'card.release'), entry(6, 'card.update')]],
  ['chính máy này tự trả vì không tạo được session', [entry(6, 'card.claim', ID), entry(7, 'card.release', ID)]],
])('T-17-66: %s → vẫn chạy', async (_, history) => {
  await (await heard(history)).taken(1);
}, 20_000);

/** `n` dòng báo tiến độ từ số 6. */
const progress = (n: number) => Array.from({ length: n }, (_, i) => entry(6 + i, 'card.progress'));
const asked = (t: Env) => t.s.seen.flatMap((r) => (r.path.includes('/log') ? [Number(r.path.split('historyAfter=')[1])] : []));

it('T-17-68: lịch sử dài hơn một trang → đọc tiếp từ số lúc nhận tới hết; không ai trả lại thì vẫn chạy', async () => {
  const t = await heard(progress(2 * STATION_LIMITS.cardLog + 1));
  await t.taken(1);
  expect(asked(t).slice(0, 3)).toEqual([5, 505, 1005]);
}, 20_000);

it('T-17-68: lần trả lại nằm ở trang sau, có hơn 500 dòng mới hơn → vẫn thấy, phải nhận lại', async () => {
  const history = progress(3 * STATION_LIMITS.cardLog);
  history[700] = entry(706, 'card.release');
  const t = await heard(history);
  await vi.waitFor(async () => expect(await t.local()).toBe('none'), { timeout: 5000 });
  expect([t.claims(), asked(t).slice(0, 2)]).toEqual([0, [5, 505]]);
}, 20_000);

it.each([
  ['không thấy hết từ lúc nhận → dừng ở lần đọc lặp, phải nhận lại', progress(STATION_LIMITS.cardLog + 200), 0, [5, 705]],
  ['thấy cả dòng trước lúc nhận → biết đủ, vẫn chạy', [...Array.from({ length: 5 }, (_, i) => entry(i + 1, 'card.update')), ...progress(STATION_LIMITS.cardLog - 5)], 1, [5]],
])('T-17-68: trạm bản cũ bỏ qua `historyAfter`, %s', async (_, history, claims, pages) => {
  const t = await setup(0);
  t.s.ignoresAfter = true;
  await t.accept();
  t.s.history = history;
  expect(await t.env.call('board.card.start', { ...C, expectedRev: 3 }).then(() => 1, () => 0)).toBe(claims);
  expect([t.claims(), asked(t)]).toEqual([claims, pages]);
}, 20_000);

it.each([
  ['trạm trả trang đầy tới hết số trang được đọc → dừng, phải nhận lại', 0, 0],
  ['trang cuối được đọc chưa đầy → biết là hết, vẫn chạy', 1, 1],
])('T-17-73: %s', async (_, missing, claims) => {
  const t = await setup(0);
  await t.accept();
  t.s.history = progress(LOG_PAGES_MAX * STATION_LIMITS.cardLog - missing);
  expect(await t.env.call('board.card.start', { ...C, expectedRev: 3 }).then(() => 1, () => 0)).toBe(claims);
  expect([t.claims(), await t.local(), asked(t).length]).toEqual([claims, claims === 1 ? 'accepted' : 'none', LOG_PAGES_MAX]);
}, 20_000);

it('T-17-66: không tải được lịch sử → không chạy, lần nhận còn nguyên; tải được thì chạy', async () => {
  const t = await heard(null);
  await vi.waitFor(() => expect(t.s.seen.some((r) => r.path.includes('/log'))).toBe(true), { timeout: 5000 });
  await new Promise((r) => setTimeout(r, TURNS_MS));
  expect([t.claims(), await t.local()]).toEqual([0, 'accepted']);
  t.s.history = [];
  await t.push(8, { rev: 6 }, null);
  await t.taken(1);
}, 20_000);

it.each([
  ['trả lại lúc máy này mất nối', EPOCH, RETURNED],
  ['trạm khôi phục bản cũ, số thay đổi đếm lại', OTHER, []],
])('T-17-66: %s → nối lại không tự chạy, phải nhận lại', async (_, epoch, history) => {
  const t = await setup(0);
  await t.accept();
  await t.s.close();
  await vi.waitFor(async () => expect((await t.env.call('board.status', {})).connection).toBe('offline'), { timeout: 8000 });
  t.e.edit({ level: 1 });
  const back = await station(t.s.cert, t.s.port);
  Object.assign(back, { board: board([card(1, { ...READY, rev: 5 })], { sprints, epoch, seq: 7 }), history });
  await vi.waitFor(() => expect(back.streams).toHaveLength(1), { timeout: 8000 });
  back.push({ seq: 7, change: { type: 'card', card: card(1, { ...READY, rev: 5 }).card, claim: null } });
  await vi.waitFor(async () => expect(await t.local()).toBe('none'), { timeout: 8000 });
  await new Promise((r) => setTimeout(r, TURNS_MS));
  const claims = () => back.seen.filter((r) => r.path === '/v1/commands' && (r.body as { name: string }).name === 'card.claim').length;
  expect([claims(), (await t.offered()).map((i) => i.cardId)]).toEqual([0, [C.cardId]]);
  await t.accept();
  await vi.waitFor(() => expect([claims(), t.create.mock.calls.length]).toEqual([1, 1]), { timeout: 5000 });
}, 30_000);

/**
 * Lần hỏi thăm trạm và luồng nghe tự nối lại theo hai nhịp riêng. Lần hỏi thăm về trước thì app đã "đang nối" mà chưa biết trạm đổi đợt
 * dữ liệu: `mutesChanges` giữ đúng khoảng đó. Số bản của thẻ không đổi, nên trạm cũng không từ chối giúp.
 */
it.each(['máy tự lấy', 'người dùng bấm "Bắt đầu"'])('T-17-66: trạm vừa khôi phục bản cũ mà luồng nghe chưa nối lại, %s → đọc lại bảng trước, không chạy theo lần nhận cũ', async (who) => {
  const t = await setup(0);
  await t.accept();
  await t.s.close();
  await vi.waitFor(async () => expect((await t.env.call('board.status', {})).connection).toBe('offline'), { timeout: 8000 });
  const back = await station(t.s.cert, t.s.port);
  Object.assign(back, { board: board([card(1, READY)], { sprints, epoch: OTHER, seq: 2 }), mutesChanges: true });
  if (who === 'máy tự lấy') t.e.edit({ level: 1 });
  else expect(await t.env.callError('board.card.start', { ...C, expectedRev: 3 })).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
  await vi.waitFor(async () => expect(await t.local()).toBe('none'), { timeout: 8000 });
  await new Promise((r) => setTimeout(r, TURNS_MS));
  expect([back.seen.filter((r) => r.path === '/v1/commands').length, t.create.mock.calls.length]).toEqual([0, 0]);
}, 30_000);
