// Lập kế hoạch sprint với hai người trên một trạm thật (F17 R36–R41; AC-17-46 tới AC-17-50, AC-17-52; T-17-81). Mất mạng: `plan-cut.test.ts`.
import type { ApiOutput, PlanItem } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { allGone, NEW, planOffice, type PlanOffice, SPRINT } from './plan-office.ts';

/** Bình sửa một thẻ trên bảng, giữ mọi mục khác. */
async function edit({ b }: PlanOffice, cardId: string, over: object): Promise<void> {
  const { title, request, criteria, workflow, size, mode, assigneeId, rev } = await b.card(cardId);
  await b.run('card.save', { cardId, expectedRev: rev, draft: { title, request, criteria, workflow, size, mode, assigneeId, ...over } });
}
const at = (items: readonly PlanItem[], n: number): PlanItem => items[n] ?? expect.fail(`không có thẻ ${n}`);

it('AC-17-46: soạn chín thẻ, đổi thứ tự, tắt mở app → còn nguyên; trạm chưa nhận lệnh nào, máy của Bình không thấy gì', async () => {
  const t = await planOffice();
  const seen = JSON.stringify(await t.b.board());
  const applied = t.applied();
  const half = t.items.map((i, n) => (n < 5 ? i : { ...i, assigneeId: null, size: null }));
  await t.a.save(half);
  await t.a.save(half.toReversed(), { goal: 'Đổi mục tiêu' });
  t.a.app.restart();
  await t.a.app.untilConnection('online');
  expect(await t.a.plan()).toEqual({ rev: 2, plan: { sprint: { ...SPRINT, goal: 'Đổi mục tiêu' }, items: half.toReversed() }, send: null });
  expect([t.net.commands, t.applied() - applied, await t.b.plan(), JSON.stringify(await t.b.board())]).toEqual([0, 0, null, seen]);
}, 60_000);

it('AC-17-47: Bình sửa một thẻ, huỷ một thẻ → gọi thẳng "Đưa đi" cũng bị từ chối; An dùng bản mới và bỏ thẻ đã huỷ thì đi được', async () => {
  const t = await planOffice(3);
  await t.a.save(t.items);
  const [changed, gone, kept] = [at(t.items, 0), at(t.items, 1), at(t.items, 2)];
  await edit(t, changed.cardId, { request: 'Yêu cầu mới' });
  await t.b.run('card.move', { cardId: gone.cardId, expectedRev: 1, to: 'cancelled', confirmed: true });
  const send = async (items: PlanItem[]) => (await t.a.save(items), t.a.refused('plan.send', { planRev: await t.a.rev(), confirmed: true, into: NEW }));
  expect(await send([changed, kept])).toBe('plan_not_ready');
  expect(await send([gone, kept])).toBe('plan_not_ready');
  expect([t.net.commands, (await t.a.plan())?.send]).toEqual([0, null]);
  await t.a.save([{ ...changed, rev: 2 }, kept]);
  await t.a.press();
  await t.a.settled('finished');
  await t.b.sees(changed.cardId, { state: 'ready', request: 'Yêu cầu mới', assigneeId: t.binh, size: 'M' });
  await t.b.sees(gone.cardId, { state: 'cancelled', assigneeId: null, size: 'S' });
}, 60_000);

it('AC-17-48: thiếu người, cỡ L, thiếu điều kiện xong → gọi thẳng lệnh bị từ chối, trạm không nhận gì', async () => {
  const t = await planOffice(2);
  const [one, two] = [at(t.items, 0), at(t.items, 1)];
  const refused = async (first: PlanItem) => (await t.a.save([first, two]), t.a.refused('plan.send', { planRev: await t.a.rev(), confirmed: true, into: NEW }));
  expect(await refused({ ...one, assigneeId: null })).toBe('plan_not_ready');
  expect(await refused({ ...one, size: 'L' })).toBe('plan_not_ready');
  await edit(t, one.cardId, { criteria: [] });
  expect(await refused({ ...one, rev: 2 })).toBe('plan_not_ready');
  expect(t.net.commands).toBe(0);
  expect((await t.b.board()).sprints).toEqual([]);
}, 60_000);

it('AC-17-49, INV-22: chưa có sprint mở, đưa chín thẻ → một sprint, đúng thứ tự, người, cỡ; máy của Bình chờ Bình nhận, chưa chạy gì', async () => {
  const t = await planOffice();
  await t.a.save(t.items);
  await t.a.press();
  expect(await t.a.refused('plan.save', { planRev: 1, plan: { sprint: SPRINT, items: [] } })).toBe('plan_sending');
  expect((await t.a.settled('finished')).items.map((i) => i.step)).toEqual(Array(9).fill('ready'));
  await allGone(t);
  expect((await t.b.board()).sprints).toMatchObject([{ ...SPRINT, state: 'open' }]);
  const { items } = await t.b.app.query<ApiOutput<'board.acceptPreview'>>('board.acceptPreview', { projectId: t.b.projectId });
  expect(items.map((i) => i.cardId).toSorted()).toEqual(t.ids.toSorted());
  expect((await t.b.board()).cards.map((c) => c.claim)).toEqual(Array(9).fill(null));
  for (const { app } of [t.a, t.b]) expect(app.engine().services.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
}, 60_000);

it('AC-17-50: sprint mở còn ba thẻ → đóng và mở mới: một về Backlog, hai sang sprint sau; lần sau thêm vào sprint đang mở thì không đóng, không mở', async () => {
  const t = await planOffice(7);
  const [old, first, last] = [t.items.slice(0, 3), t.items.slice(3, 5), t.items.slice(5)];
  await t.a.save(old);
  await t.a.press();
  const { sprintId } = await t.a.settled('finished');
  await t.a.save(first, { name: 'Sprint 2' });
  expect(await t.a.refused('plan.send', { planRev: await t.a.rev(), confirmed: true, into: NEW })).toBe('sprint_already_open');
  const [back, ...stay] = old.map((i) => i.cardId);
  await t.a.press({ sprint: 'new', close: { sprintId: sprintId ?? '', toBacklog: [back ?? ''], toNext: stay } });
  const next = (await t.a.settled('finished')).sprintId;
  await t.b.sees(back ?? '', { state: 'backlog', sprintId: null });
  for (const id of [...stay, ...first.map((i) => i.cardId)]) await t.b.sees(id, { state: 'ready', sprintId: next });
  await t.a.save(last, { name: 'Tên không dùng tới' });
  await t.a.press({ sprint: 'open', sprintId: next ?? '' });
  await t.a.settled('finished');
  for (const { cardId } of last) await t.b.sees(cardId, { state: 'ready', sprintId: next });
  expect((await t.b.board()).sprints.map((s) => [s.name, s.state]).toSorted()).toEqual([['Sprint 1', 'closed'], ['Sprint 2', 'open']]);
}, 60_000);

it('AC-17-52: Bình sửa thẻ thứ 3 ngay trước lượt của nó → tám thẻ kia đi, thẻ 3 ở lại kèm lý do; dùng bản mới rồi thêm vào sprint đó', async () => {
  const t = await planOffice();
  await t.a.save(t.items);
  const third = at(t.items, 2);
  t.net.before = (nth) => (nth === 6 ? edit(t, third.cardId, { title: 'Bình vừa sửa' }) : undefined);
  await t.a.press();
  const send = await t.a.settled('finished');
  expect(send.items.map((i) => i.reason ?? i.step)).toEqual(t.items.map((_, n) => (n === 2 ? 'card_changed' : 'ready')));
  expect((await t.a.plan())?.plan.items).toEqual([third]);
  await t.b.sees(third.cardId, { state: 'backlog', title: 'Bình vừa sửa', assigneeId: null, size: 'S' });
  await t.a.save([{ ...third, rev: 2 }]);
  await t.a.press({ sprint: 'open', sprintId: send.sprintId ?? '' });
  await t.a.settled('finished');
  await t.b.sees(third.cardId, { state: 'ready', assigneeId: t.binh, size: 'M', sprintId: send.sprintId });
}, 60_000);

it('hai người cùng lập: hai bản nháp riêng, trùng một thẻ, cùng bấm đưa đi → một sprint, thẻ trùng chỉ đi một lần theo người tới trước; người sau thêm vào sprint đang mở', async () => {
  const t = await planOffice(5);
  const [mine, shared, theirs] = [t.items.slice(0, 2), at(t.items, 2), t.items.slice(3)];
  const forAn = (i: PlanItem): PlanItem => ({ ...i, assigneeId: t.an });
  await t.a.save([...mine, shared]);
  await t.b.save([forAn(shared), ...theirs.map(forAn)], { name: 'Sprint của Bình' });
  expect((await t.a.plan())?.plan.items).toHaveLength(3);
  // Bình mở sprint trước khi lệnh mở sprint của An tới trạm.
  t.net.before = (nth) => (nth === 1 ? t.b.press().then(() => t.b.settled('finished')) : undefined);
  await t.a.press();
  expect(await t.a.settled('stopped')).toMatchObject({ reason: 'sprint_already_open', sprintId: null });
  await t.a.sees(shared.cardId, { state: 'ready', assigneeId: t.an });
  const open = (await t.a.board()).sprints[0]?.id ?? '';
  // Màn của An tắt nút tới khi bỏ thẻ trùng ra; gọi thẳng lệnh thì chính trạm từ chối riêng thẻ đó, không ghi đè việc của Bình.
  await t.a.press({ sprint: 'open', sprintId: open });
  expect((await t.a.settled('finished')).items.map((i) => i.reason ?? i.step)).toEqual(['ready', 'ready', 'card_changed']);
  for (const { cardId } of mine) await t.b.sees(cardId, { state: 'ready', sprintId: open, assigneeId: t.binh });
  await t.b.sees(shared.cardId, { assigneeId: t.an, rev: 3 });
  expect((await t.b.board()).sprints).toMatchObject([{ name: 'Sprint của Bình', state: 'open' }]);
  expect([...t.station.errors, ...t.a.app.errors, ...t.b.app.errors]).toEqual([]);
}, 60_000);
