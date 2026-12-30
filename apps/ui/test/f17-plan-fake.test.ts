// Engine giả của kế hoạch sprint (F17 §4.7; T-17-79): giữ bản nháp, từ chối đúng lúc, đưa đi và đưa tiếp để T-17-80 dùng.
import type { BoardTopicEvent, Card, SprintPlan } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { addCards, assignItems, removeItems } from '../src/screens/board/plan/plan-model.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

const { webShop: projectId, api } = FAKE_PROJECT_IDS;
const { an, binh } = FAKE_MEMBERS;
const id = (n: number) => fakeId('C', n);
const reason = (r: string) => ({ error: { reason: r } });
const sprint: SprintPlan['sprint'] = { name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' };

function setup(open = false, over: Partial<Card> = {}) {
  const board = defaultFakeBoard();
  if (!open) board.sprints = board.sprints.filter((s) => s.state !== 'open');
  const cards = [31, 32, 33].map((n) => fakeCard(n, over));
  board.cards.push(...cards);
  const events: BoardTopicEvent[] = [];
  const fake = createFakeBoard({ boards: { [projectId]: board }, emit: (e) => events.push(...e) });
  const engine = createFakeEngine({ handlers: fake.handlers });
  const plan = assignItems(addCards({ sprint, items: [] }, cards.map((c) => c.card)), new Set([31, 32, 33].map(id)), { assigneeId: binh });
  const now = async () => (await engine.call('board.plan.get', { projectId })).current;
  const states = () => [31, 32, 33].map((n) => board.cards.find((c) => c.card.id === id(n))?.card.state);
  const done = (state: string) => vi.waitFor(async () => expect((await now())?.send?.state).toBe(state));
  return { board, engine, fake, events, plan, now, states, done };
}
const send = { projectId, confirmed: true, into: { sprint: 'new', close: null } } as const;

describe('engine giả của kế hoạch sprint', () => {
  it('AC-17-46: lưu bản nháp không đổi gì trên bảng; lưu trên bản cũ thì `plan_changed`; bỏ thì mất', async () => {
    const { engine, plan, now, states } = setup();
    expect(await now()).toBeNull();
    expect(await engine.call('board.plan.save', { projectId, planRev: 0, plan })).toEqual({ rev: 1, plan, send: null });
    await expect(engine.call('board.plan.save', { projectId, planRev: 0, plan })).rejects.toMatchObject(reason('plan_changed'));
    await expect(engine.call('board.plan.save', { projectId: api, planRev: 0, plan })).rejects.toMatchObject(reason('project_not_linked'));
    expect((await now())?.plan).toEqual(plan);
    expect(states()).toEqual(['backlog', 'backlog', 'backlog']);
    await engine.call('board.plan.discard', { projectId, planRev: 1, confirmed: true });
    expect(await now()).toBeNull();
  });

  it('AC-17-48: còn thẻ thiếu mục thì gọi thẳng lệnh cũng bị từ chối, bảng không đổi', async () => {
    const { engine, plan, states } = setup(false, { criteria: [] });
    await engine.call('board.plan.save', { projectId, planRev: 0, plan });
    await expect(engine.call('board.plan.send', { ...send, planRev: 1 })).rejects.toMatchObject(reason('plan_not_ready'));
    expect(states()).toEqual(['backlog', 'backlog', 'backlog']);
  });

  it('F17 R40: đưa đi mở một sprint, thẻ sang "Sẵn sàng" đúng thứ tự, đúng người; đang gửi thì không sửa được', async () => {
    const { board, engine, events, plan, now, states, done } = setup();
    const turned = { ...plan, items: plan.items.toReversed() };
    await engine.call('board.plan.save', { projectId, planRev: 0, plan: turned });
    expect((await engine.call('board.plan.send', { ...send, planRev: 1 })).send?.state).toBe('sending');
    await expect(engine.call('board.plan.save', { projectId, planRev: 1, plan })).rejects.toMatchObject(reason('plan_sending'));
    await done('finished');
    expect(states()).toEqual(['ready', 'ready', 'ready']);
    expect((await now())?.plan.items).toEqual([]);
    expect(board.sprints.filter((s) => s.state === 'open').map((s) => s.name)).toEqual(['Sprint 4']);
    const ready = board.cards.map((c) => c.card).filter((c) => c.number > 30).sort((a, b) => a.position - b.position);
    expect(ready.map((c) => [c.number, c.assigneeId])).toEqual([[33, binh], [32, binh], [31, binh]]);
    expect(events.some((e) => e.type === 'plan')).toBe(true);
  });

  it('F17 R41: mất kết nối giữa chừng thì dừng, "đưa tiếp" gửi nốt vào đúng sprint đó', async () => {
    const { board, engine, fake, plan, now, states, done } = setup();
    await engine.call('board.plan.save', { projectId, planRev: 0, plan });
    await engine.call('board.plan.send', { ...send, planRev: 1 });
    await vi.waitFor(() => expect(states()[0]).toBe('ready'), { interval: 1 });
    fake.setStatus({ connection: 'offline' });
    await done('stopped');
    const stopped = await now();
    expect(stopped?.send?.reason).toBe('station_offline');
    fake.setStatus({ connection: 'online' });
    await engine.call('board.plan.resume', { projectId, planRev: stopped?.rev ?? 0, confirmed: true });
    await done('finished');
    expect(states()).toEqual(['ready', 'ready', 'ready']);
    expect(board.sprints.filter((s) => s.name === 'Sprint 4')).toHaveLength(1);
  });

  it('F17 R41: đang dừng mà ngắt rồi nối lại trạm thì lý do thành `not_joined`, tới khi đưa tiếp; đưa tiếp thì chỉ riêng thẻ vừa đổi ở lại', async () => {
    const { engine, fake, plan, now, states, done } = setup();
    await engine.call('board.plan.save', { projectId, planRev: 0, plan });
    await engine.call('board.plan.send', { ...send, planRev: 1 });
    await vi.waitFor(() => expect(states()[0]).toBe('ready'), { interval: 1 });
    fake.setStatus({ connection: 'offline' });
    await done('stopped');
    fake.setStatus({ connection: 'online' });
    expect((await now())?.send?.reason).toBe('station_offline');
    fake.setStatus({ connection: 'not_joined' });
    fake.setStatus({ connection: 'online' });
    const stopped = await now();
    expect(stopped?.send).toMatchObject({ state: 'stopped', reason: 'not_joined' });
    fake.editElsewhere(projectId, id(33), { title: 'Đổi' });
    const sending = await engine.call('board.plan.resume', { projectId, planRev: stopped?.rev ?? 0, confirmed: true });
    expect(sending.send?.reason).toBeUndefined();
    await done('finished');
    expect(states()).toEqual(['ready', 'ready', 'backlog']);
    expect((await now())?.send?.items[2]).toMatchObject({ step: 'refused', reason: 'card_changed' });
    await expect(engine.call('board.plan.resume', { projectId, planRev: (await now())?.rev ?? 0, confirmed: true })).rejects.toMatchObject(reason('plan_changed'));
  });

  it('F17 R41: trạm từ chối riêng một thẻ thì các thẻ khác vẫn đi, thẻ đó ở lại kế hoạch kèm lý do', async () => {
    const { engine, fake, plan, now, states, done } = setup();
    await engine.call('board.plan.save', { projectId, planRev: 0, plan });
    await engine.call('board.plan.send', { ...send, planRev: 1 });
    fake.editElsewhere(projectId, id(32), { title: 'Đổi' });
    await done('finished');
    expect(states()).toEqual(['ready', 'backlog', 'ready']);
    const after = await now();
    expect(after?.plan.items.map((i) => i.cardId)).toEqual([id(32)]);
    expect(after?.send?.items[1]).toEqual({ cardId: id(32), step: 'refused', reason: 'card_changed', before: { assigneeId: null, size: 'S' } });
  });

  it('F17 R40: thêm vào sprint đang mở; sprint khác đang mở thì dừng, chưa thẻ nào đi', async () => {
    const { board, engine, plan, now, states, done } = setup(true, { assigneeId: an });
    const one = removeItems(plan, new Set([id(32), id(33)]));
    await engine.call('board.plan.save', { projectId, planRev: 0, plan: one });
    await engine.call('board.plan.send', { ...send, planRev: 1, into: { sprint: 'open', sprintId: fakeId('S', 99) } });
    await done('stopped');
    expect([(await now())?.send?.reason, states()[0]]).toEqual(['sprint_already_open', 'backlog']);
    await engine.call('board.plan.send', { ...send, planRev: 1, into: { sprint: 'open', sprintId: fakeId('S', 3) } });
    await done('finished');
    expect(board.sprints).toHaveLength(2);
    expect(states()[0]).toBe('ready');
  });
});
