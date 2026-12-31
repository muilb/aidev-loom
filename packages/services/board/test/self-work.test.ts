// T-17-53: việc tự làm (F17 R9, R19, R26, R27; AC-17-26 phần engine).
import type { Card, ClaimView } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { BoardDeps, BoardServices } from '../src/ports.ts';
import { createSelfWork } from '../src/self-work.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const C = { projectId: LOCAL, cardId: card(1).card.id };
const T0 = '01J00000000000000000000T00';
const claim = (deviceId: string): ClaimView => ({
  memberId: ID, deviceId, claimedAt: 1, lastSeenAt: 1, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null,
});

async function setup(over: Partial<Card> = {}, env = kernelEnv()) {
  const s = await station();
  s.board = board([card(1, { state: 'ready', rev: 3, ...over })]);
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true });
  await e.until('online');
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  let seq = 5;
  /** Trạm báo thẻ đổi; đợi tới khi app thấy. */
  const push = async (next: Partial<Card>, deviceId: string | null) => {
    s.push({ seq: ++seq, change: { type: 'card', card: { ...card(1, over).card, ...next }, claim: deviceId === null ? null : claim(deviceId) } });
    await vi.waitFor(async () => expect((await env.call('board.get', { projectId: LOCAL })).board?.seq).toBe(seq), { timeout: 10_000 });
  };
  const local = async () => (await env.call('board.get', { projectId: LOCAL })).local[0];
  const sent = () => s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { name: string; input: unknown }).map((c) => [c.name, c.input]);
  const links = () => env.db.prepare('SELECT claim_token AS token, session_id AS session, project_id AS project, attempt, closed_at IS NULL AS open FROM board_link ORDER BY attempt').all();
  const audit = () => env.events.map((x) => [x.type, x.actor, x.payload]);
  const start = () => env.call('board.card.start', { ...C, expectedRev: 3 });
  return { s, env, push, local, sent, links, audit, start };
}

it('AC-17-26: Bắt đầu → giữ thẻ, không có session, nhắc dán link; dán link → gửi "Chờ review", thôi nhắc', async () => {
  const t = await setup();
  await expect(t.start()).resolves.toEqual({ sessionId: null });
  expect(t.links()).toEqual([{ token: T0, session: null, project: LOCAL, attempt: 1, open: 1 }]);
  expect(t.audit()).toEqual([['board_card_claimed', 'user', { ...C, sessionId: null }]]);
  await t.push({ state: 'doing', rev: 4 }, ID);
  expect(await t.local()).toMatchObject({ sessionId: null, needsPrLink: true });
  await t.env.call('board.card.setPrLink', { ...C, prUrl: 'https://github.com/a/b/pull/1' });
  expect(t.sent()).toEqual([
    ['card.claim', { cardId: C.cardId, expectedRev: 3 }],
    ['card.submit', { cardId: C.cardId, claimToken: T0, prUrl: 'https://github.com/a/b/pull/1', branch: null, commit: null, checks: null }],
  ]);
  expect((await t.local())?.needsPrLink).toBe(false);
  expect(await t.env.callError('board.card.setPrLink', { ...C, prUrl: 'https://github.com/a/b/pull/2' })).toMatchObject({ code: 'conflict', reason: 'claim_expired' });
});

it('R4: trạng thái nói máy này đang giữ mấy thẻ, đổi thì màn hình được báo', async () => {
  const t = await setup();
  const held = async () => (await t.env.call('board.status', {})).held;
  const told = () => t.env.published.flatMap((p) => p.events as { type: string; status?: { held: number } }[]).filter((e) => e.type === 'status').at(-1)?.status?.held;
  expect(await held()).toBe(0);
  await t.start();
  await t.push({ state: 'doing', rev: 4 }, ID);
  expect([await held(), told()]).toEqual([1, 1]);
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Bận' });
  await t.push({ state: 'ready', rev: 5 }, null);
  expect([await held(), told()]).toEqual([0, 0]);
});

it('máy tự bắt đầu thẻ thì đọc bảng theo cách của máy, không chiếm chỗ nghe của bảng người dùng đang mở', async () => {
  const read = vi.fn(() => Promise.resolve(null));
  const deps = { projects: { get: () => ({ linkedId: ID }) }, settings: { get: () => ({ joined: JOINED }) } } as unknown as BoardDeps;
  const none = undefined as never;
  const self = createSelfWork({} as BoardServices, deps, { links: none, mirror: { current: read } as never, send: none, claims: none, startAgent: none, track: none, forgetAccept: none, changed: none });
  for (const by of ['system', 'user'] as const) await expect(self.start({ ...C, expectedRev: 3 }, by)).rejects.toMatchObject({ error: { reason: 'card_not_found' } });
  expect(read.mock.calls).toEqual([[LOCAL, 'app'], [LOCAL, 'user']]);
});

it('trả lại bằng mã giữ → ghi audit, bắt đầu lại là lần 2; máy không giữ thì gửi số bản', async () => {
  const t = await setup();
  await t.start();
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Bận' });
  expect(t.audit().at(-1)).toEqual(['board_card_released', 'user', { ...C, sessionId: null, cause: 'user' }]);
  await t.start();
  expect(t.links()).toMatchObject([{ attempt: 1, open: 0 }, { attempt: 2, open: 1 }]);
  t.env.db.exec('DELETE FROM board_link');
  await t.env.call('board.card.release', { ...C, expectedRev: 4, reason: 'Máy kia mất liên lạc' });
  expect(t.sent().filter(([name]) => name === 'card.release')).toEqual([
    ['card.release', { cardId: C.cardId, claimToken: T0, reason: 'Bận' }],
    ['card.release', { cardId: C.cardId, expectedRev: 4, reason: 'Máy kia mất liên lạc' }],
  ]);
  expect(t.audit().filter(([type]) => type === 'board_card_released')).toHaveLength(1);
});

it('R27: người khác đã trả lại thẻ → dán link báo claim_expired, máy này thôi giữ; máy khác giữ thì không nhắc', async () => {
  const t = await setup();
  await t.start();
  await t.push({ state: 'doing', rev: 6 }, EPOCH);
  expect((await t.local())?.needsPrLink).toBe(false);
  t.s.refuse = 'claim_expired';
  expect((await t.env.callError('board.card.setPrLink', { ...C, prUrl: 'https://github.com/a/b/pull/1' })).reason).toBe('claim_expired');
  expect(t.links()).toMatchObject([{ open: 0 }]);
  expect(t.audit().at(-1)).toEqual(['board_card_released', 'system', { ...C, sessionId: null, cause: 'claim_expired' }]);
});

it('chỉ nhắc khi thẻ còn "Đang làm" và là việc tự làm; giữ lại lần nữa → lần cũ đóng', async () => {
  const t = await setup();
  await t.start();
  await t.start();
  expect(t.links()).toMatchObject([{ attempt: 1, open: 0 }, { attempt: 2, open: 1 }]);
  await t.push({ state: 'review', rev: 5 }, ID);
  expect((await t.local())?.needsPrLink).toBe(false);
  await t.push({ state: 'doing', rev: 6 }, ID);
  t.env.db.prepare('UPDATE board_link SET session_id = ? WHERE attempt = 2').run(EPOCH);
  expect(await t.local()).toMatchObject({ sessionId: EPOCH, needsPrLink: false });
});

it('dán link hỏng vì lỗi khác → vẫn giữ thẻ để thử lại', async () => {
  const t = await setup();
  await t.start();
  t.s.refuse = 'internal';
  await t.env.callError('board.card.setPrLink', { ...C, prUrl: 'https://github.com/a/b/pull/1' });
  expect(t.links()).toMatchObject([{ open: 1 }]);
});

it('thẻ vừa đổi, thẻ không có, hoặc không ghi được audit → không xin giữ', async () => {
  const t = await setup();
  expect((await t.env.callError('board.card.start', { ...C, expectedRev: 2 })).reason).toBe('card_changed');
  expect((await t.env.callError('board.card.start', { projectId: LOCAL, cardId: ID, expectedRev: 3 })).reason).toBe('card_not_found');
  const noAudit = await setup({}, kernelEnv({ keyring: null }));
  await expect(noAudit.start()).rejects.toThrow();
  expect([...t.sent(), ...noAudit.sent()]).toEqual([]);
});
