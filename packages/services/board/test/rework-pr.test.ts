// T-10-41: nơi phần sửa được đẩy lên, lúc nhận và lúc bắt đầu (F17 R23, R23c, F10 R8b; AC-17-13, AC-17-42, AC-17-44 phần engine).
import type { ApiInput, ApiOutput, Card, ReworkChoice } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { describe, expect, it, vi } from 'vitest';
import type { NewSession, PlacedPr } from '../src/index.ts';
import { previousSession } from '../src/rework.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, madeSession, station } from './setup.ts';

const PR = 'https://github.com/a/b/pull/1';
const [HEAD, NEWER] = ['a'.repeat(40), 'c'.repeat(40)];
const BRANCH = 'aidev/an/1-viec';
const V1 = { source: 'project' as const, hash: '1'.repeat(64) };
const SESSION = '01J0000000000000000000000S';
const CARD = card(1).card.id;
const FOREIGN = { count: 1, authors: [{ name: 'binh', bot: false }], files: [{ path: 'src/a.ts', flagged: false }], moreFiles: 0 };
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S', rev: 3, rework: [{ reason: 'Thiếu test', prUrl: PR }] };
type Item = ApiOutput<'board.acceptPreview'>['items'][number];
type Sent = ApiInput<'board.card.accept'>['items'][number];

async function setup({ pr: over = {}, reads = true }: { pr?: Partial<PlacedPr>; reads?: boolean } = {}) {
  const s = await station();
  s.board = board([card(1, READY)], { sprints: [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' }] });
  const env = kernelEnv();
  const placed: PlacedPr = { prUrl: PR, headSha: HEAD, newPrReason: null, foreign: null, block: null, branch: BRANCH, ...over };
  /** Điều sẽ thấy ở lần đọc GitHub kế tiếp. */
  const remote: { next: Partial<PlacedPr> } = { next: {} };
  const refresh = vi.fn(() => (Object.assign(placed, remote.next), Promise.resolve()));
  const create = vi.fn((_input: NewSession, ..._where: unknown[]) => Promise.resolve(SESSION));
  const sessions = { tokenCap: () => 2_000_000, fixes: { ids: () => [], stopStarting: () => undefined }, hasPlanApproval: () => Promise.resolve(false), cancel: () => Promise.resolve(), create };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true }, () => Promise.resolve({ version: V1, blocked: null, agentReady: true }), [], sessions,
    reads ? { look: () => Promise.resolve({ ...placed }), refresh } : undefined);
  madeSession(env.db, { id: EPOCH, projectId: LOCAL, cardId: CARD, pr: PR });
  await e.until('online');
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  const item = async () => (await env.call('board.acceptPreview', { projectId: LOCAL })).items[0] as Item;
  const accept = async (pr: ReworkChoice | null) => {
    const { cardId, contentHash, fromBase } = await item();
    return (await env.call('board.card.accept', { projectId: LOCAL, items: [{ cardId, contentHash, fromBase, workflow: V1, pr } satisfies Sent] })).accepted.length === 1;
  };
  return {
    db: env.db, placed, remote, refresh, create, item, accept, s,
    local: async () => (await env.call('board.get', { projectId: LOCAL })).local[0],
    start: () => env.call('board.card.start', { projectId: LOCAL, cardId: CARD, expectedRev: 3 }),
    refused: () => env.callError('board.card.start', { projectId: LOCAL, cardId: CARD, expectedRev: 3 }),
    commands: () => s.seen.filter((r) => r.path === '/v1/commands').length,
  };
}
const CONTINUE = { target: 'continue', headSha: HEAD } as const;
const NEW_PR = { target: 'new_pr', headSha: null } as const;

it('AC-17-13: nhận "sửa tiếp trong PR này" → session tách từ commit cuối của PR và đẩy tiếp vào đó', async () => {
  const t = await setup();
  expect((await t.item()).pr).toEqual({ prUrl: PR, headSha: HEAD, newPrReason: null, foreign: null, block: null });
  expect(await t.accept(CONTINUE)).toBe(true);
  await t.start();
  expect(t.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), EPOCH, { prUrl: PR, branch: BRANCH, sha: HEAD });
});

it('AC-17-13: không đủ điều kiện → chỉ nhận được "mở PR mới", session không đẩy vào PR cũ', async () => {
  const t = await setup({ pr: { newPrReason: 'pr_not_open' } });
  expect(await t.accept(CONTINUE)).toBe(false);
  expect(await t.accept(NEW_PR)).toBe(true);
  await t.start();
  expect(t.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), EPOCH, null);
});

it('máy không đọc được PR nào → chỉ mở PR mới, và nói vì sao', async () => {
  const t = await setup({ reads: false });
  expect((await t.item()).pr).toMatchObject({ prUrl: PR, newPrReason: 'gh_missing', block: null });
  expect(await t.accept(NEW_PR)).toBe(true);
  await t.start();
  expect(t.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), EPOCH, null);
});

it('INV-22: không nói nơi sửa, hoặc commit cuối khác cái đang có → không nhận', async () => {
  const t = await setup();
  expect([await t.accept(null), await t.accept({ target: 'continue', headSha: NEWER }), await t.accept({ target: 'continue', headSha: null })]).toEqual([false, false, false]);
});

describe('AC-17-42: PR đổi giữa lúc nhận và lúc bắt đầu', () => {
  it.each<[string, Partial<PlacedPr>]>([
    ['có người đẩy commit', { headSha: NEWER, foreign: FOREIGN }], ['lịch sử bị viết lại', { headSha: NEWER, newPrReason: 'pr_history_rewritten' }], ['PR đã đóng', { newPrReason: 'pr_not_open' }],
  ])('%s → không tạo session, không giữ thẻ, phải nhận lại và thẻ ghi lý do', async (_, next) => {
    const t = await setup();
    await t.accept(CONTINUE);
    t.remote.next = next;
    expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'not_accepted' });
    expect([t.create.mock.calls.length, t.commands()]).toEqual([0, 0]);
    expect(await t.local()).toMatchObject({ accept: 'stale', prChanged: true });
    expect((await t.item()).pr).toMatchObject({ foreign: next.foreign ?? null, newPrReason: next.newPrReason ?? null });
  });

  it('nhận từ bản app trước, chưa ghi nơi sửa → phải nhận lại, không nói là PR đã đổi', async () => {
    const t = await setup();
    await t.accept(CONTINUE);
    t.db.exec('UPDATE board_accept SET pr_target = NULL, pr_head = NULL');
    const local = await t.local();
    expect(local).toMatchObject({ accept: 'stale', placeMissing: true });
    expect(local).not.toHaveProperty('prChanged');
  });

  it('commit mới đều do app đẩy (lần sửa theo góp ý vừa xong) → vẫn chạy, tách từ commit mới nhất', async () => {
    const t = await setup();
    await t.accept(CONTINUE);
    t.remote.next = { headSha: NEWER };
    await t.start();
    expect(t.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), EPOCH, { prUrl: PR, branch: BRANCH, sha: NEWER });
  });

  it('mất mạng tới GitHub → chưa bắt đầu, lần nhận còn; đọc lại được thì chạy', async () => {
    const t = await setup();
    await t.accept(CONTINUE);
    t.remote.next = { block: 'pr_unreadable' };
    expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'pr_unreadable' });
    expect([t.create.mock.calls.length, t.commands(), (await t.local())?.accept]).toEqual([0, 0, 'accepted']);
    t.remote.next = { block: null };
    await t.start();
    expect(t.create).toHaveBeenCalledOnce();
  });

  it('không đọc được PR lúc nhận → vẫn chọn được "mở PR mới", lúc bắt đầu không đọc PR cũ', async () => {
    const t = await setup({ pr: { block: 'pr_unreadable', headSha: null, branch: null } });
    expect(await t.accept({ target: 'continue', headSha: null })).toBe(false);
    expect(await t.accept(NEW_PR)).toBe(true);
    t.refresh.mockClear();
    await t.start();
    expect(t.refresh).not.toHaveBeenCalled();
    expect(t.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), EPOCH, null);
  });
});

it.each([CONTINUE, NEW_PR])('AC-17-44: PR đang được sửa theo góp ý → thẻ đợi, lần nhận còn (%j)', async (choice) => {
  const t = await setup();
  await t.accept(choice);
  Object.assign(t.placed, { block: 'fix_running' });
  expect(await t.refused()).toMatchObject({ code: 'conflict', reason: 'fix_running' });
  expect([t.commands(), (await t.local())?.accept]).toEqual([0, 'accepted']);
});

it('R23: PR đã được sửa theo góp ý → tách từ session sửa đó, dù nó không gắn với thẻ; session không cùng chuỗi thì không', () => {
  const env = kernelEnv();
  engine({}, null, env);
  const [FIX, STRANGER] = ['01J0000000000000000000000F', '01J0000000000000000000000G'];
  madeSession(env.db, { id: EPOCH, projectId: LOCAL, cardId: CARD, pr: PR });
  for (const id of [FIX, STRANGER]) madeSession(env.db, { id, projectId: LOCAL, cardId: 'khác', pr: PR });
  env.db.prepare('UPDATE sessions SET parent_id = ? WHERE id = ?').run(EPOCH, FIX);
  expect(previousSession(env.db, LOCAL, card(1, READY).card)).toBe(FIX);
});
