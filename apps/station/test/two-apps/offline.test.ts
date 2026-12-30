// T-17-40, phần mất mạng: trạm dừng hoặc máy mất liên lạc giữa lúc agent làm thẻ (F17 R24, R25, R26, R27; INV-24).
import type { ApiOutput, BoardStatus } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { NO_AGENT, PR_URL, SLOW, team } from './agents.ts';
import type { Station } from './office.ts';

/** App thử nối lại sau 1, 3, 10 rồi 30 giây. */
const RECONNECT = { timeout: 60_000 };
const history = (station: Station, cardId: string) =>
  station.db().prepare('SELECT action FROM changes WHERE card_id = ? ORDER BY seq').all<{ action: string }>(cardId).map((r) => r.action);
const times = (list: readonly string[], action: string) => list.filter((x) => x === action).length;

/** Bình đã bắt đầu một thẻ, agent đang làm dở; trạm dừng, rồi việc chạy tiếp tới lúc có PR mà trạm không biết. */
async function doneWhileOffline() {
  let open = false;
  const { station, a, desk, ready } = await team();
  const b = await desk({ agent: ({ step }) => (step === 'code' ? { until: () => open } : {}) });
  const id = await ready([b]);
  await b.accept();
  const sessionId = await b.start(id);
  await a.sees(id, { state: 'doing' });
  await expect.poll(() => b.turns.at(-1)?.step, { timeout: SLOW }).toBe('code');
  await station.stop();
  await b.app.untilConnection('offline');
  open = true;
  expect(await b.approve(sessionId, 'approve')).toBe('succeeded');
  const unsent = async () => (await b.app.query<BoardStatus>('board.status')).unsent;
  expect(await unsent()).toBeGreaterThan(0);
  return { station, a, b, id, unsent };
}

it.skipIf(NO_AGENT)('AC-17-10: trạm dừng giữa lúc chạy, việc xong tới PR, tắt và mở lại app, trạm chạy lại → bảng đúng, mỗi việc được ghi đúng một lần', async () => {
  const { station, a, b, id, unsent } = await doneWhileOffline();
  b.app.restart();
  expect(await unsent()).toBeGreaterThan(0);
  await station.start();
  await expect.poll(async () => (await a.card(id))?.card, RECONNECT).toMatchObject({ state: 'review', prUrl: PR_URL, blocked: null });
  await expect.poll(unsent, RECONNECT).toBe(0);
  const done = history(station, id);
  expect([times(done, 'card.claim'), times(done, 'card.submit')]).toEqual([1, 1]);
  await b.sees(id, { state: 'review', prUrl: PR_URL });

  // Mở lại lần nữa: hàng chờ đã trống nên không gửi lại gì.
  b.app.restart();
  await b.app.untilConnection('online');
  await b.sees(id, { state: 'review' });
  expect(history(station, id)).toEqual(done);
}, 2 * SLOW);

it.skipIf(NO_AGENT)('AC-17-11: An trả lại thẻ của máy mất liên lạc, rồi máy đó quay lại kèm PR → kết quả thành bình luận, thẻ vẫn "Sẵn sàng"', async () => {
  const { station, a, b, id, unsent } = await doneWhileOffline();
  b.app.close();
  station.clock.skewMs = 31 * 60_000;
  await station.start();
  await expect.poll(async () => a.run('card.release', { cardId: id, expectedRev: await a.rev(id), reason: 'Máy tắt' }).then(() => true, () => false), RECONNECT).toBe(true);
  await a.sees(id, { state: 'ready' });

  b.app.restart();
  await b.app.untilConnection('online');
  await expect.poll(unsent, RECONNECT).toBe(0);
  const { log } = await a.app.query<ApiOutput<'board.card'>>('board.card', { projectId: a.projectId, cardId: id });
  expect(log?.comments.filter((c) => c.text.includes(PR_URL))).toHaveLength(1);
  await a.sees(id, { state: 'ready', prUrl: null });
  expect((await a.card(id))?.claim).toBeNull();
}, 2 * SLOW);
