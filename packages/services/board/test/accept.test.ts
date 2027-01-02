// T-17-27: nhận việc và khi nào phải nhận lại (F17 R10, R10b, R11, R23b; AC-17-05, AC-17-06 phần nhận; INV-22).
import type { ApiOutput, Card, Sprint } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { WorkflowVersion } from '../src/index.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, madeSession, reason, station } from './setup.ts';

const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút xuất', criteria: ['Có nút'], size: 'S' };
const OPEN: Sprint = { id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' };
const V1: WorkflowVersion = { version: { source: 'project', hash: '1'.repeat(64) }, blocked: null, params: {}, agentReady: true };
const V2: WorkflowVersion = { version: { source: 'project', hash: '2'.repeat(64) }, blocked: null, params: {}, agentReady: true };
type Item = ApiOutput<'board.acceptPreview'>['items'][number];
const picked = ({ cardId, contentHash, workflow, fromBase, pr }: Item) => ({ pr: pr && { target: 'new_pr' as const, headSha: null }, cardId, contentHash, fromBase, workflow: workflow ?? { source: 'project' as const, hash: '0'.repeat(64) } });

async function setup(cards = [card(1, READY)], sprints = [OPEN]) {
  const s = await station();
  s.board = board(cards, { sprints });
  const flows: Record<string, WorkflowVersion> = { implement: V1 };
  const lookups: string[] = [];
  const sources: (string | null)[] = [];
  const lost = new Set<string>();
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true }, (_, id, forkFrom) => {
    lookups.push(id);
    sources.push(forkFrom);
    if (forkFrom !== null && lost.has(forkFrom)) return Promise.resolve('fork_lost');
    return Promise.resolve(flows[id] ?? { version: null, blocked: 'workflow_missing', params: {}, agentReady: false });
  });
  env.db.exec('DELETE FROM board_accept');
  await e.until('online');
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  let seq = 5;
  const push = async (n: number, next: Partial<Card>) => {
    s.push({ seq: ++seq, change: { type: 'card', card: card(n, { ...READY, ...next }).card, claim: null } });
    await vi.waitFor(async () => expect((await env.call('board.get', { projectId: LOCAL })).board?.seq).toBe(seq), { timeout: 10_000 });
  };
  const items = async () => (await env.call('board.acceptPreview', { projectId: LOCAL })).items;
  const accept = (list: Item[]) => env.call('board.card.accept', { projectId: LOCAL, items: list.map(picked) });
  const states = async () => (await env.call('board.get', { projectId: LOCAL })).local.map((l) => l.accept);
  const rows = () => env.db.prepare('SELECT count(*) AS n FROM board_accept').get<{ n: number }>()?.n;
  const only = async (): Promise<Item> => (await items())[0] as Item;
  return { s, e, env, flows, lookups, sources, lost, push, items, only, accept, states, rows };
}

it('R10: hiện đúng chữ agent sẽ nhận; nhận xong thì ghi mã băm, bản workflow, audit và không hỏi lại; trạm không biết', async () => {
  const t = await setup();
  const it1 = await t.only();
  expect(it1).toMatchObject({ cardId: card(1).card.id, agentRequest: 'Thêm nút xuất\n\nDone when:\n- Có nút', workflow: V1.version, fromBase: false, blocked: null, size: 'S', workflowId: 'implement' });
  expect(await t.states()).toEqual(['none']);
  expect(await t.accept([it1])).toEqual({ accepted: [it1.cardId], changed: [] });
  expect(t.env.db.prepare('SELECT * FROM board_accept').all()).toMatchObject([
    { card_id: it1.cardId, project_id: LOCAL, content_hash: it1.contentHash, workflow_source: 'project', workflow_hash: '1'.repeat(64), mode: 'normal' },
  ]);
  expect(t.env.events.map((x) => [x.type, x.actor, x.payload])).toEqual([
    ['board_card_accepted', 'user', { projectId: LOCAL, cardId: it1.cardId, contentHash: it1.contentHash, workflowHash: '1'.repeat(64) }],
  ]);
  expect(await t.states()).toEqual(['accepted']);
  expect(await t.items()).toEqual([]);
  expect((await t.env.call('board.card', { projectId: LOCAL, cardId: it1.cardId })).local.accept).toBe('accepted');
  expect(t.s.seen.filter((r) => r.path === '/v1/commands')).toEqual([]);
});

it.each<[string, Partial<Card>, string]>([
  ['yêu cầu', { request: 'Khác' }, 'stale'], ['điều kiện xong', { criteria: ['Khác'] }, 'stale'], ['workflow', { workflow: 'other' }, 'stale'], ['cỡ', { size: 'M' }, 'stale'],
  ['lý do cần sửa', { rework: [{ reason: 'Thiếu test', prUrl: 'https://github.com/a/b/pull/1' }] }, 'stale'],
  ['tiêu đề và thứ tự', { title: 'Tên khác', position: 9 }, 'accepted'], ['người phụ trách', { assigneeId: EPOCH }, 'none'],
])('AC-17-05 (INV-22): sau khi nhận mà đổi %s', async (_, change, want) => {
  const t = await setup();
  t.flows['other'] = V1;
  await t.accept(await t.items());
  await t.push(1, { ...change, rev: 2 });
  expect(await t.states()).toEqual([want]);
  expect(await t.items()).toHaveLength(want === 'stale' ? 1 : 0);
});

it('AC-17-06: bản workflow đổi hoặc không đọc được → phải nhận lại; thẻ đang làm thì không hỏi', async () => {
  const t = await setup();
  await t.accept(await t.items());
  t.flows['implement'] = V2;
  expect(await t.states()).toEqual(['stale']);
  expect(await t.only()).toMatchObject({ workflow: V2.version });
  t.flows['implement'] = { ...V1, version: { source: 'built-in', hash: '1'.repeat(64) } };
  expect(await t.states()).toEqual(['stale']);
  delete t.flows['implement'];
  expect(await t.states()).toEqual(['stale']);
  await t.push(1, { state: 'doing', rev: 2 });
  expect(await t.states()).toEqual(['accepted']);
});

it('nhận bản đã cũ: nội dung, bản workflow hoặc cách làm khác lúc hiện → vào changed, không ghi gì; thẻ còn đúng vẫn nhận', async () => {
  const t = await setup([card(1, READY), card(2, READY)]);
  const [a, b] = (await t.items()) as [Item, Item];
  expect(await t.accept([{ ...a, workflow: V2.version }, { ...b, fromBase: true }])).toEqual({ accepted: [], changed: [a.cardId, b.cardId] });
  await t.push(1, { request: 'Vừa sửa', rev: 2 });
  expect(await t.accept([a, b, b, { ...a, cardId: EPOCH }])).toEqual({ accepted: [b.cardId], changed: [a.cardId, EPOCH] });
  expect([t.rows(), t.env.events.length]).toEqual([1, 1]);
});

it('AC-17-06: thẻ bị chặn vẫn hiện kèm lý do, nhưng không nhận được; mỗi workflow chỉ tra một lần', async () => {
  const t = await setup([card(1, READY), card(2, { ...READY, size: 'L' }), card(3, { ...READY, workflow: 'gone' })]);
  t.lookups.length = 0;
  t.flows['implement'] = { ...V1, blocked: 'workflow_untrusted' };
  const items = await t.items();
  expect(items.map((i) => i.blocked)).toEqual(['workflow_untrusted', 'not_ready', 'workflow_missing']);
  expect(t.lookups).toEqual(['implement', 'gone']);
  expect((await t.accept(items)).accepted).toEqual([]);
  expect(t.rows()).toBe(0);
});

it('chỉ hỏi thẻ agent của tôi đang Sẵn sàng và chưa ai giữ; hết sprint thì chưa nhận được', async () => {
  const held = { memberId: ID, deviceId: EPOCH, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null };
  const t = await setup([
    card(1, { ...READY, mode: 'self' }), card(2, { ...READY, assigneeId: EPOCH }), card(3, { ...READY, state: 'backlog' }), { ...card(4, READY), claim: held }, card(5, READY),
  ], []);
  expect((await t.items()).map((i) => [i.cardId, i.blocked])).toEqual([[card(5).card.id, 'not_ready']]);
});

it('R23b: lần sửa mà máy này không có session trước → báo làm lại từ base; có session trước thì nhận bình thường', async () => {
  const t = await setup([card(1, { ...READY, rework: [{ reason: 'Thiếu test', prUrl: 'https://github.com/a/b/pull/1' }] })]);
  const first = await t.only();
  expect(first).toMatchObject({ fromBase: true, fromBaseReason: 'no_session' });
  expect(first.agentRequest).toContain('https://github.com/a/b/pull/1');
  await t.accept([first]);
  expect(await t.states()).toEqual(['accepted']);
  t.env.db.prepare("INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at, closed_at) VALUES ('t1', NULL, ?, ?, 1, 1, 1)").run(LOCAL, first.cardId);
  expect(await t.states()).toEqual(['accepted']);
  madeSession(t.env.db, { id: EPOCH, projectId: LOCAL, cardId: first.cardId, pr: 'https://github.com/a/b/pull/1' });
  expect(await t.states()).toEqual(['stale']);
  // Bản workflow cũng tra ở commit mà session mới sẽ tách ra.
  t.sources.length = 0;
  const again = await t.only();
  expect([again.fromBase, 'fromBaseReason' in again]).toEqual([false, false]);
  expect(new Set(t.sources)).toEqual(new Set([EPOCH]));
});

it('R23b: đã nhận rồi mà session trước không tách được nữa → phải nhận lại, lần này là làm lại từ base', async () => {
  const PR = 'https://github.com/a/b/pull/1';
  const t = await setup([card(1, { ...READY, rework: [{ reason: 'Thiếu test', prUrl: PR }] })]);
  madeSession(t.env.db, { id: EPOCH, projectId: LOCAL, cardId: card(1).card.id, pr: PR });
  const first = await t.only();
  await t.accept([first]);
  expect(await t.states()).toEqual(['accepted']);
  t.lost.add(EPOCH);
  expect(await t.states()).toEqual(['stale']);
  expect(await t.accept([first])).toEqual({ accepted: [], changed: [first.cardId] });
  const again = await t.only();
  expect(again).toMatchObject({ fromBase: true, fromBaseReason: 'commit_lost', blocked: null, workflow: V1.version });
  expect(again.agentRequest).toContain(PR);
  await t.accept([again]);
  expect(await t.states()).toEqual(['accepted']);
});

it('thẻ mới và lần sửa dùng cùng workflow → mỗi thẻ tra bản workflow ở đúng commit của nó', async () => {
  const PR = 'https://github.com/a/b/pull/1';
  const t = await setup([card(1, READY), card(2, { ...READY, rework: [{ reason: 'Thiếu test', prUrl: PR }] })]);
  expect((await t.items()).map((i) => i.fromBase)).toEqual([false, true]);
  madeSession(t.env.db, { id: EPOCH, projectId: LOCAL, cardId: card(2).card.id, pr: PR });
  t.sources.length = 0;
  await t.items();
  expect(new Set(t.sources)).toEqual(new Set([null, EPOCH]));
});

it('T-17-61: số lần đọc cài đặt không tăng theo số thẻ, cả khi xem bảng, xem thẻ chờ nhận và nhận thẻ', async () => {
  const many = Array.from({ length: 600 }, (_, i) => card(1, { ...READY, id: `01J0000000000000000001${String(i).padStart(4, '0')}` }));
  const t = await setup(many);
  const cost = async (run: () => Promise<unknown>): Promise<number> => {
    const before = t.e.reads();
    await run();
    return t.e.reads() - before;
  };
  let shown: Item[] = [];
  const costs = [await cost(() => t.states()), await cost(async () => (shown = await t.items())), await cost(() => t.accept(shown))];
  expect(shown).toHaveLength(100);
  expect(Math.max(...costs)).toBeLessThan(20);
});

it('T-17-61: đổi người đăng nhập trạm giữa hai lần gọi → lần sau tính theo người mới, không nhớ người cũ', async () => {
  const OTHER = '01J0000000000000000000000Z';
  const t = await setup([card(1, READY), card(2, { ...READY, assigneeId: OTHER })]);
  const mine = async () => (await t.items()).map((i) => i.cardId);
  await t.accept(await t.items());
  expect([await t.states(), await mine()]).toEqual([['accepted', 'none'], []]);
  t.e.edit({ joined: { ...JOINED, memberId: OTHER } });
  expect([await t.states(), await mine()]).toEqual([['none', 'none'], [card(2).card.id]]);
  expect((await t.accept(await t.items())).accepted).toEqual([card(2).card.id]);
  expect(await t.states()).toEqual(['none', 'accepted']);
});

it('project chưa ghép → báo rõ', async () => {
  const e = engine();
  expect(await reason(e, 'board.acceptPreview', { projectId: LOCAL })).toBe('project_not_linked');
});
