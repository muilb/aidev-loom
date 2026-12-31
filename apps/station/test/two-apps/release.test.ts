// T-17-65: thẻ bị trả lại thì phải nhận lại, máy ở mức 1 không tự lấy lại (F17 R11, R26; AC-17-40), trạm thật và agent giả.
import { expect, it } from 'vitest';
import { NEWS, NO_AGENT, SLOW, team } from './agents.ts';

const MINUTE = 60_000;

/** Máy của Bình tự lấy một thẻ rồi dừng ở bước duyệt, tức là không còn việc đang chạy và lấy được thẻ khác. */
async function working() {
  const t = await team();
  const b = await t.desk({ board: { level: 1, maxSessions: 1 } });
  const id = await t.ready([b]);
  await b.accept();
  await t.a.sees(id, { state: 'doing' });
  // Trạm báo thẻ sang "Đang làm" trước khi máy tạo xong session.
  await expect.poll(() => b.sessions(), NEWS).toBe(1);
  const session = b.app.engine().services.db.prepare('SELECT id FROM sessions').get<{ id: string }>()?.id ?? '';
  expect(await b.stopsAt(session)).toBe('approve');
  return { ...t, b, id };
}

/**
 * Không tự lấy lại, thẻ nằm lại ở màn nhận; bấm nhận thì máy tự chạy tiếp một session mới. Thẻ thứ hai nằm dưới thẻ vừa trả lại: máy lấy
 * nó nghĩa là đã xét xong một lượt và bỏ qua thẻ trên.
 */
async function mustAcceptAgain({ a, b, id, ready }: Awaited<ReturnType<typeof working>>): Promise<void> {
  await b.sees(id, { state: 'ready' });
  // Máy vừa nối lại còn nhớ lần giữ cũ tới khi trạm trả lời tin đầu tiên. Trong lúc đó nó bỏ qua thẻ này mà chưa xét.
  await expect.poll(() => b.accepted(id), NEWS).toBe('none');
  const below = await ready([b], { title: 'Thẻ ở dưới' });
  const position = async (cardId: string): Promise<number> => (await a.card(cardId))?.card.position ?? NaN;
  expect(await position(id)).toBeLessThan(await position(below));
  await b.accept([below]);
  await a.sees(below, { state: 'doing' });
  await expect.poll(() => b.sessions(), NEWS).toBe(2);
  expect([await b.accepted(id), (await a.card(id))?.card.state]).toEqual(['none', 'ready']);

  expect((await b.accept()).map((i) => i.cardId)).toEqual([id]);
  await a.sees(id, { state: 'doing' });
  await expect.poll(() => b.sessions(), NEWS).toBe(3);
}

it.skipIf(NO_AGENT)('AC-17-40: mức 1, Bình bấm "Trả lại" thẻ máy mình đang giữ → thẻ về "Sẵn sàng", máy không tự lấy lại; bấm nhận thì máy chạy', async () => {
  const t = await working();
  const { station, b, id } = t;
  await b.run('card.release', { cardId: id, expectedRev: await b.rev(id), reason: 'Bận việc khác' });
  await mustAcceptAgain(t);
  expect([...station.errors, ...b.app.errors]).toEqual([]);
}, 2 * SLOW);

it.skipIf(NO_AGENT)('AC-17-40: mức 1, máy của Bình mất liên lạc, An trả lại thẻ, máy đó nối lại → cũng không tự lấy lại; bấm nhận thì máy chạy', async () => {
  const t = await working();
  const { station, a, b, id } = t;
  b.app.close();
  station.clock.skewMs = 31 * MINUTE;
  await a.run('card.release', { cardId: id, expectedRev: await a.rev(id), reason: 'Máy tắt từ hôm qua' });
  await a.sees(id, { state: 'ready' });
  b.app.restart();
  await b.app.untilConnection('online');
  await mustAcceptAgain(t);
}, 2 * SLOW);
