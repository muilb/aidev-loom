// T-17-63: thẻ bị trả lại phải nhận lại (F17 R11, R15, R26; AC-17-40), ở mức 1 và không tạm dừng, trên lõi thật và trạm giả.
import { ApiFailure, type Card, type ClaimView, apiError } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { BoardDeps } from '../src/index.ts';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const FLOW = { source: 'project' as const, hash: '1'.repeat(64) };
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S', rev: 3 };
const C = { projectId: LOCAL, cardId: card(1).card.id };
const CLAIM: ClaimView = { memberId: ID, deviceId: ID, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null };
const sprints = [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' as const }];
/** Máy gộp thay đổi 200 ms rồi mới xét: chờ đủ vài lượt để chắc là nó không lấy. */
const TURNS_MS = 800;

/** Máy ở mức 1, thẻ 1 đã nhận. */
async function setup() {
  const s = await station();
  s.board = board([card(1, READY)], { sprints });
  const env = kernelEnv();
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  let made = 0;
  const create = vi.fn(() => Promise.resolve(`01J000000000000000000000S${++made}`));
  const sessions: BoardDeps['sessions'] = { tokenCap: () => 2_000_000, hasPlanApproval: () => Promise.resolve(true), cancel: () => Promise.resolve(), create };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level: 1 }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true, linked: () => [LOCAL] },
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
  return { s, env, create, claims, local, offered, accept, taken, seen, push, changed };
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

it('R15: app tự trả thẻ vì không tạo được session → lần nhận vẫn còn, máy thử lại được', async () => {
  const t = await setup();
  t.create.mockRejectedValueOnce(new ApiFailure(apiError('conflict', 'x', { reason: 'project_busy' })));
  await t.accept();
  await vi.waitFor(() => expect(t.env.events.at(-1)).toMatchObject({ payload: { cause: 'session_not_created' } }), { timeout: 5000 });
  expect(await t.local()).toBe('accepted');
}, 20_000);

it('trả lại thẻ do máy khác giữ → lần nhận cũ của thẻ đó trên máy này cũng mất', async () => {
  const t = await setup();
  await t.push(6, {}, null);
  t.env.db.prepare("INSERT INTO board_accept VALUES (?, ?, 'x', 'project', 'x', 'normal', 1)").run(C.cardId, LOCAL);
  expect(await t.local()).toBe('stale');
  const before = t.changed();
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Máy kia mất liên lạc' });
  expect([await t.local(), t.changed()]).toEqual(['none', before + 1]);
});
