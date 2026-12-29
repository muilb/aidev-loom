// T-17-26: hàng chờ gửi tiến độ và kết quả (F17 R18, R25, R27; AC-17-10 phần engine).
import { ApiFailure, apiError } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { boardFail, type OutgoingCommand } from '@aidev/service-station-link';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLinks } from '../src/links.ts';
import { createOutbox, type Outbox } from '../src/outbox.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, engine, station } from './setup.ts';

const A = { cardId: ID, claimToken: ID };
const B = { cardId: EPOCH, claimToken: EPOCH };
const at = (step: string) => ({ step, waitingApproval: false, branch: null, commit: null, checks: null, blocked: null });
const submit = { prUrl: 'https://github.com/a/b/pull/1', branch: 'x', commit: null, checks: null };
const open: Outbox[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  open.splice(0).forEach((o) => o.close());
  vi.useRealTimers();
});

/** Trạm giả nhớ `commandId` như trạm thật; `fail` = lỗi của lần gửi kế tiếp, `lost` = trạm đã nhận nhưng trả lời bị mất. */
function setup() {
  const env = kernelEnv();
  engine({}, null, env);
  const db = env.db;
  const services = { db, events: env.router.services.events, now: () => Date.now() };
  const links = createLinks(services);
  const s = { applied: new Map<string, string>(), sent: 0, fail: null as unknown, lost: false, expired: [] as string[], broken: [] as string[][], gate: Promise.resolve() };
  const say = ({ name, input }: OutgoingCommand) => `${name} ${(input as { step?: string }).step ?? ''}`.trim();
  const start = (): Outbox => {
    const o = createOutbox(services, links, {
      async send(id, command) {
        s.sent++;
        await s.gate;
        if (s.fail) throw s.fail;
        s.applied.set(id, say(command));
        if (s.lost) throw boardFail('conflict', 'station_offline');
      },
      onChange: () => undefined, lostBy: () => 'claim_expired', onExpired: (_p, cardId) => void s.expired.push(cardId), onBroken: (cardId, why) => void s.broken.push([cardId, why]),
    });
    open.push(o);
    return o;
  };
  const rows = () => db.prepare('SELECT count(*) AS n FROM board_outbox').get<{ n: number }>()?.n;
  return { env, db, links, s, start, box: start(), rows, got: () => [...s.applied.values()], run: (ms = 0) => vi.advanceTimersByTimeAsync(ms) };
}

it('R18: mỗi thẻ báo tiến độ tối đa một lần mỗi 5 giây, giữ bản mới nhất; thẻ khác không phải đợi', async () => {
  const t = setup();
  t.box.enqueue('card.progress', { ...A, ...at('a1'), blocked: `lỗi ${KEY}` });
  // INV-23: che trước khi ghi xuống đĩa, không đợi tới lúc gửi.
  expect(t.db.prepare('SELECT body_json AS b FROM board_outbox').get<{ b: string }>()?.b).toContain('lỗi [REDACTED]');
  await t.run();
  for (const step of ['a2', 'a3', 'a4']) t.box.enqueue('card.progress', { ...A, ...at(step) });
  t.box.enqueue('card.progress', { ...B, ...at('b1') });
  await t.run(4900);
  expect(t.got()).toEqual(['card.progress a1', 'card.progress b1']);
  await t.run(200);
  expect([t.got().at(-1), t.rows()]).toEqual(['card.progress a4', 0]);
});

it('AC-17-10: mất nối giữa chừng, tắt rồi mở lại app, nối lại → đủ tin, đúng thứ tự, không tin nào ghi hai lần', async () => {
  const t = setup();
  t.s.lost = true;
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  await t.run();
  t.box.enqueue('card.progress', { ...A, ...at('a2') });
  t.box.enqueue('card.submit', { ...A, ...submit });
  t.box.close();
  t.s.lost = false;
  const again = t.start();
  await t.run(60_000);
  expect(t.rows()).toBe(3);
  again.wake();
  await t.run(6000);
  expect(t.got()).toEqual(['card.progress a1', 'card.progress a2', 'card.submit']);
  expect([t.s.sent, t.rows()]).toEqual([4, 0]);
});

it('ghi cùng transaction: thay đổi bị huỷ thì tin cũng không gửi; đang gửi thì tiến độ mới không sửa tin đang đi', async () => {
  const t = setup();
  expect(() => t.db.tx(() => {
    t.box.enqueue('card.progress', { ...A, ...at('huỷ') });
    throw new Error('huỷ');
  })).toThrow('huỷ');
  await t.run();
  expect(t.s.sent).toBe(0);
  let release = (): void => undefined;
  t.s.gate = new Promise((ok) => (release = ok));
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  await t.run();
  t.box.enqueue('card.progress', { ...A, ...at('a2') });
  release();
  await t.run(5000);
  expect(t.got()).toEqual(['card.progress a1', 'card.progress a2']);
});

it('mỗi lúc một tin; tắt app khi đang gửi → tin còn nguyên; mất nối → đợi tới khi nối được', async () => {
  const t = setup();
  t.s.gate = new Promise(() => undefined);
  t.box.enqueue('card.release', { ...A, reason: 'x' });
  await t.run();
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  t.box.enqueue('card.release', { ...B, reason: 'x' });
  t.box.enqueue('card.progress', { ...B, ...at('b1') });
  await t.run(9000);
  expect(t.s.sent).toBe(1);
  t.box.close();
  expect(t.rows()).toBe(4);
  Object.assign(t.s, { gate: Promise.resolve(), fail: boardFail('conflict', 'station_offline') });
  const again = t.start();
  again.wake();
  await t.run(60_000);
  expect([t.s.sent, t.rows()]).toEqual([2, 4]);
  t.s.fail = null;
  again.wake();
  await t.run(9000);
  expect(t.got()).toEqual(['card.release', 'card.progress a1', 'card.release', 'card.progress b1']);
});

it('lỗi trong trạm → thử lại thưa dần; trạm từ chối → bỏ tin đó, gửi tin sau', async () => {
  const t = setup();
  t.s.fail = new ApiFailure(apiError('internal', 'x', { reason: 'station_reply' }));
  t.box.enqueue('card.release', { ...A, reason: 'x' });
  await t.run(900);
  expect(t.s.sent).toBe(1);
  await t.run(3500);
  expect(t.s.sent).toBe(3);
  t.s.fail = boardFail('conflict', 'transition_not_allowed');
  await t.run(10_000);
  expect([t.s.sent, t.rows()]).toEqual([4, 0]);
  t.s.fail = null;
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  await t.run(10_000);
  expect(t.got()).toEqual(['card.progress a1']);
});

it('R27: mã giữ hết hiệu lực → vẫn gửi nốt các tin sau, thôi giữ thẻ và báo người dùng một lần; gửi kết quả xong → đóng lần giữ', async () => {
  const t = setup();
  t.links.open({ token: ID, projectId: LOCAL, cardId: ID });
  t.s.fail = boardFail('conflict', 'claim_expired');
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  t.box.enqueue('card.submit', { ...A, ...submit });
  await t.run(6000);
  expect([t.s.sent, t.rows(), t.s.expired, t.links.ofCard(ID)]).toEqual([2, 0, [ID], undefined]);
  expect(t.env.events.map((e) => e.payload)).toEqual([{ projectId: LOCAL, cardId: ID, sessionId: null, cause: 'claim_expired' }]);
  t.s.fail = null;
  t.links.open({ token: EPOCH, projectId: LOCAL, cardId: EPOCH });
  t.box.enqueue('card.progress', { ...B, ...at('b1') });
  await t.run();
  expect(t.links.ofCard(EPOCH)?.token).toBe(EPOCH);
  t.box.enqueue('card.submit', { ...B, ...submit });
  await t.run();
  expect(t.links.ofCard(EPOCH)).toBeUndefined();
});

it('mở lại app với tin còn chờ → nối được trạm thì tự gửi, số tin chờ về 0; tin không đọc được thì bỏ', async () => {
  vi.useRealTimers();
  const s = await station();
  s.board = board([]);
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, kernelEnv(), undefined, undefined, [
    JSON.stringify({ name: 'khac.la', input: {} }), JSON.stringify({ name: 'card.progress', input: { ...A, ...at('a1') } }),
  ]);
  expect((await e.env.call('board.status', {})).unsent).toBe(2);
  await vi.waitFor(async () => expect((await e.env.call('board.status', {})).unsent).toBe(0), { timeout: 10_000 });
  expect(s.seen.filter((r) => r.path === '/v1/commands').map((r) => (r.body as { name: string }).name)).toEqual(['card.progress']);
  expect(e.env.published.at(-1)).toMatchObject({ events: [{ type: 'status', status: { unsent: 0 } }] });
});

it('dòng hỏng trong hàng chờ → bỏ và báo, thẻ khác và tin sau của cùng thẻ vẫn gửi', async () => {
  const t = setup();
  for (const body of ['not json', 'null']) t.db.prepare("INSERT INTO board_outbox (command_id, card_id, body_json, created_at) VALUES ('X', ?, ?, 1)").run(A.cardId, body);
  t.box.enqueue('card.progress', { ...A, ...at('a1') });
  t.box.enqueue('card.progress', { ...B, ...at('b1') });
  await t.run();
  expect([t.got().sort(), t.rows()]).toEqual([['card.progress a1', 'card.progress b1'], 0]);
  expect(t.s.broken).toEqual([[A.cardId, 'unknown_command'], [A.cardId, 'unknown_command']]);
});
