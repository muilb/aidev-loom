// T-17-76: kế hoạch sprint (F17 §4.7) và lệnh `board.plan.*`.
import { expect, it } from 'vitest';
import { type Card, ENGINE_COMMANDS, PLAN_MAX, type PlanItem, planItemState, readyGaps, SprintPlanSchema, topicEventSchema } from '../../src/index.ts';

const id = (n: number): string => `01J${String(n).padStart(23, '0')}`;
const card = (over: Partial<Card> = {}): Card => ({
  id: id(1), projectId: id(2), number: 1, title: 'Xuất CSV', request: 'Thêm nút xuất CSV', criteria: ['Có nút'], workflow: 'implement', size: null, mode: 'agent', assigneeId: null,
  state: 'backlog', sprintId: null, position: 1, blocked: null, prUrl: null, rework: [], rev: 3, createdAt: 1, updatedAt: 1, ...over,
});
const item = (over: Partial<PlanItem> = {}): PlanItem => ({ cardId: id(1), rev: 3, assigneeId: id(9), size: 'S', ...over });
const sprint = { name: '', goal: '', startsOn: null, endsOn: null };

it('R39: mục còn thiếu tính trên người và cỡ của kế hoạch, bằng đúng luật R5; sprint chưa mở không tính là thiếu', () => {
  expect(planItemState(item(), card())).toEqual({ state: 'current', gaps: [] });
  expect(planItemState(item({ assigneeId: null, size: 'L' }), card({ assigneeId: id(9), size: 'S', criteria: [] }))).toEqual({ state: 'current', gaps: ['criteria', 'assignee', 'size_too_large'] });
  const long = card({ request: 'x'.repeat(20_000), assigneeId: id(9), size: 'S' });
  expect(planItemState(item(), long)).toEqual({ state: 'current', gaps: readyGaps(long, true) });
});

it('R38: thẻ có bản khác → changed; đã rời Backlog, bị huỷ hoặc không còn → gone', () => {
  expect(planItemState(item({ size: null }), card({ rev: 4 }))).toEqual({ state: 'changed', gaps: ['size'] });
  expect([card({ state: 'ready' }), card({ state: 'cancelled' }), undefined].map((c) => planItemState(item(), c).state)).toEqual(['gone', 'gone', 'gone']);
});

it('R36, R37: kế hoạch đang soạn được để trống; một thẻ chỉ có một dòng; quá trần thì từ chối', () => {
  const ok = (items: PlanItem[], over: object = {}): boolean => SprintPlanSchema.safeParse({ sprint: { ...sprint, ...over }, items }).success;
  const many = (n: number): PlanItem[] => Array.from({ length: n }, (_, i) => item({ cardId: id(100 + i) }));
  expect([ok([]), ok([item()], { startsOn: '2027-01-05' }), ok(many(PLAN_MAX))]).toEqual([true, true, true]);
  expect([ok([item(), item()]), ok(many(PLAN_MAX + 1)), ok([], { startsOn: '05/01' })]).toEqual([false, false, false]);
});

it('R40, R41: đưa đi và đưa tiếp phải có xác nhận và số bản đã xem; chọn rõ sprint nào', () => {
  const ref = { projectId: id(2), planRev: 4 };
  const send = (o: object): boolean => ENGINE_COMMANDS['board.plan.send'].input.safeParse({ ...ref, confirmed: true, into: { sprint: 'new', close: null }, ...o }).success;
  const close = { sprintId: id(5), toBacklog: [id(6)], toNext: [] };
  expect([send({}), send({ into: { sprint: 'new', close } }), send({ into: { sprint: 'open', sprintId: id(5) } })]).toEqual([true, true, true]);
  expect([send({ confirmed: false }), send({ planRev: undefined }), send({ into: undefined }), send({ into: { sprint: 'open' } })]).toEqual([false, false, false, false]);
  const resume = (o: object): boolean => ENGINE_COMMANDS['board.plan.resume'].input.safeParse({ ...ref, ...o }).success;
  expect([resume({ confirmed: true }), resume({})]).toEqual([true, false]);
});

it('tin `plan` ở topic board', () => {
  expect(topicEventSchema('board').safeParse({ type: 'plan', projectId: id(2) }).success).toBe(true);
});
