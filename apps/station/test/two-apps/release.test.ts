// T-17-65: thẻ bị trả lại thì phải nhận lại, máy ở mức 1 không tự lấy lại (F17 R11, R26; AC-17-40), trạm thật và agent giả.
import { expect } from 'vitest';
import { NEWS, type Seat, SLOW, team, withAgent } from './agents.ts';

const MINUTE = 60_000;
/** Máy xét lại vài lần một giây khi bảng đổi: chờ đủ lâu để chắc là nó không tự lấy. */
const TURNS_MS = 3_000;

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

/** Không tự lấy lại, thẻ nằm lại ở màn nhận; bấm nhận thì máy tự chạy tiếp một session mới. */
async function mustAcceptAgain(b: Seat, a: Seat, id: string): Promise<void> {
  await b.sees(id, { state: 'ready' });
  await new Promise((later) => setTimeout(later, TURNS_MS));
  expect([await b.accepted(id), b.sessions(), (await a.card(id))?.card.state]).toEqual(['none', 1, 'ready']);
  expect((await b.accept()).map((i) => i.cardId)).toEqual([id]);
  await a.sees(id, { state: 'doing' });
  await expect.poll(() => b.sessions(), NEWS).toBe(2);
}

withAgent('AC-17-40: mức 1, Bình bấm "Trả lại" thẻ máy mình đang giữ → thẻ về "Sẵn sàng", máy không tự lấy lại; bấm nhận thì máy chạy', async () => {
  const { station, a, b, id } = await working();
  await b.run('card.release', { cardId: id, expectedRev: await b.rev(id), reason: 'Bận việc khác' });
  await mustAcceptAgain(b, a, id);
  expect([...station.errors, ...b.app.errors]).toEqual([]);
}, 2 * SLOW);

withAgent('AC-17-40: mức 1, máy của Bình mất liên lạc, An trả lại thẻ, máy đó nối lại → cũng không tự lấy lại; bấm nhận thì máy chạy', async () => {
  const { station, a, b, id } = await working();
  b.app.close();
  station.clock.skewMs = 31 * MINUTE;
  await a.run('card.release', { cardId: id, expectedRev: await a.rev(id), reason: 'Máy tắt từ hôm qua' });
  await a.sees(id, { state: 'ready' });
  b.app.restart();
  await b.app.untilConnection('online');
  await mustAcceptAgain(b, a, id);
}, 2 * SLOW);
