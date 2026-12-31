// AC-17-51 (F17 R41; T-17-81): mất mạng ở từng lệnh của một lần đưa kế hoạch đi, tắt mở app rồi "Đưa tiếp". Hai app thật, một trạm thật.
import { planItemState } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { allGone, NEW, planOffice } from './plan-office.ts';

// Lệnh 1 mở sprint; thẻ thứ k: lệnh 2k ghi người và cỡ, lệnh 2k + 1 chuyển.
const everywhere = [1, 2, 3, 4, 5, 6, 7].flatMap((nth) => (['cut', 'lost'] as const).map((how) => [nth, how] as const));

it.each(everywhere)('AC-17-51: mạng đứt ở lệnh %i (%s) → dừng; tắt mở app rồi "Đưa tiếp" → đủ thẻ, một sprint, không làm gì hai lần', async (nth, how) => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  t.net.breakAt = { nth, how };
  await t.a.press();
  const stopped = await t.a.settled('stopped');
  expect(stopped).toMatchObject({ reason: 'station_offline' });
  expect(stopped.items.filter((i) => i.step === 'ready')).toHaveLength(Math.max(0, Math.floor(nth / 2) - 1));
  await t.a.app.untilConnection('offline');
  t.net.heal();
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  const sent = t.net.commands;
  expect((await t.a.plan())?.send?.state).toBe('stopped');
  await t.a.resume();
  await t.a.settled('finished');
  expect(t.net.commands).toBeGreaterThan(sent);
  await allGone(t);
}, 60_000);

it.each(['cut', 'lost'] as const)('AC-17-51: chín thẻ, mạng đứt sau thẻ thứ 5 (%s) → "5/9"; app tự nối lại nhưng không tự gửi; "Đưa tiếp" → đủ 9 thẻ', async (how) => {
  const t = await planOffice();
  await t.a.save(t.items);
  t.net.breakAt = { nth: 12, how };
  await t.a.press();
  const stopped = await t.a.settled('stopped');
  expect(stopped.items.map((i) => i.step)).toEqual([...Array(5).fill('ready'), ...Array(4).fill('waiting')]);
  const sent = t.net.commands;
  t.net.heal();
  await expect.poll(async () => (await t.a.app.query<{ connection: string }>('board.status')).connection, { timeout: 30_000 }).toBe('online');
  expect([(await t.a.plan())?.send?.state, t.net.commands]).toEqual(['stopped', sent]);
  await t.a.resume();
  await t.a.settled('finished');
  await allGone(t);
}, 90_000);

it('AC-17-51: tắt app lúc một lệnh đang ở trạm → mở lại thì đang dừng, không tự gửi lệnh mới; "Đưa tiếp" → đủ thẻ', async () => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  const before = t.applied();
  t.net.before = (nth) => nth === 4 && t.a.app.close();
  await t.a.press();
  await expect.poll(() => t.applied() - before, { timeout: 10_000 }).toBe(4);
  t.net.before = () => undefined;
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  expect((await t.a.plan())?.send).toMatchObject({ state: 'stopped', items: [{ step: 'ready' }, { step: 'waiting' }, { step: 'waiting' }] });
  // Đếm theo mã lệnh: lúc đóng, app có thể gửi lại lệnh đang dở bằng chính mã cũ, và trạm không làm lại.
  expect(t.applied() - before).toBe(4);
  await t.a.resume();
  await t.a.settled('finished');
  expect(t.applied() - before).toBe(7);
  await allGone(t);
}, 60_000);

it('AC-17-51: trạm tắt giữa lúc đưa rồi chạy lại → "Đưa tiếp" đi nốt', async () => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  t.net.before = (nth) => nth === 5 && t.station.stop();
  await t.a.press();
  await t.a.settled('stopped');
  await t.station.start();
  t.net.before = () => undefined;
  for (const who of [t.a, t.b]) await expect.poll(async () => (await who.app.query<{ connection: string }>('board.status')).connection, { timeout: 40_000 }).toBe('online');
  await t.a.resume();
  await t.a.settled('finished');
  await allGone(t);
}, 90_000);

it.each(['cut', 'lost'] as const)('AC-17-51: đứt giữa hai lệnh của một thẻ (%s), Bình sửa thẻ đó trong lúc dừng → chỉ thẻ đó ở lại, hiện "vừa đổi"', async (how) => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  const first = t.items[0]?.cardId ?? '';
  t.net.breakAt = how === 'cut' ? { nth: 3, how } : { nth: 2, how };
  await t.a.press();
  await t.a.settled('stopped');
  await t.b.sees(first, { rev: 2, size: 'M' });
  const { title: _old, request, criteria, workflow, size, mode, assigneeId } = await t.b.card(first);
  await t.b.run('card.save', { cardId: first, expectedRev: 2, draft: { title: 'Bình đã sửa', request, criteria, workflow, size, mode, assigneeId } });
  t.net.heal();
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  await t.a.resume();
  const { items } = await t.a.settled('finished');
  expect(items.map((i) => [i.cardId, i.step, i.reason])).toEqual(expect.arrayContaining([[first, 'refused', 'card_changed'], ...t.items.slice(1).map((i) => [i.cardId, 'ready', undefined])]));
  const [left] = (await t.a.plan())?.plan.items ?? [];
  await t.a.sees(first, { title: 'Bình đã sửa', state: 'backlog', rev: 3 });
  expect(left && planItemState(left, await t.a.card(first)).state).toBe('changed');
}, 60_000);

it('AC-17-52: thẻ dừng giữa hai lệnh → đã có người mới, chưa "Sẵn sàng"; trả lại thì người và cỡ về như cũ, bỏ ra rồi đưa tiếp các thẻ còn lại', async () => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  const [first, ...rest] = t.items;
  const cardId = first?.cardId ?? '';
  t.net.breakAt = { nth: 3, how: 'cut' };
  await t.a.press();
  const stopped = await t.a.settled('stopped');
  expect(stopped.items[0]).toEqual({ cardId, step: 'assigned', before: { assigneeId: null, size: 'S' } });
  expect((await t.a.plan())?.plan.items[0]?.rev).toBe(2);
  await t.b.sees(cardId, { assigneeId: t.binh, size: 'M', state: 'backlog' });
  t.net.heal();
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  await t.a.sees(cardId, { rev: 2 });
  const { title, request, criteria, workflow, mode } = await t.a.card(cardId);
  await t.a.run('card.save', { cardId, expectedRev: 2, draft: { title, request, criteria, workflow, mode, ...stopped.items[0]?.before } });
  await t.a.save(rest);
  await t.a.resume();
  await t.a.settled('finished');
  await t.b.sees(cardId, { assigneeId: null, size: 'S', state: 'backlog' });
  for (const i of rest) await t.b.sees(i.cardId, { state: 'ready', assigneeId: t.binh });
}, 60_000);

it('đang dừng mà một thẻ chưa đi bị thiếu mục → "Đưa tiếp" bị từ chối cả lần, trạm không nhận lệnh nào', async () => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  t.net.breakAt = { nth: 4, how: 'cut' };
  await t.a.press();
  await t.a.settled('stopped');
  t.net.heal();
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  const [, second, third] = t.items;
  if (!second || !third) throw new Error('thiếu thẻ');
  await t.a.save([second, { ...third, assigneeId: null }]);
  const sent = t.net.commands;
  expect(await t.a.refused('plan.resume', { planRev: await t.a.rev(), confirmed: true })).toBe('plan_not_ready');
  expect([t.net.commands, (await t.a.plan())?.send?.state]).toEqual([sent, 'stopped']);
  expect(await t.a.refused('plan.send', { planRev: await t.a.rev(), confirmed: true, into: NEW })).toBe('plan_not_ready');
}, 60_000);
