// Bản kế hoạch sprint, hàm thuần (F17 R36, R38, R39, R40; T-17-79).
import { CARD_TOKENS, PLAN_MAX, readyGaps, type Card, type SprintPlan } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { addCards, assignItems, backlogLeft, cardSaved, moveItem, planRows, removeItems, soleAssignee, workloads } from '../src/screens/board/plan/plan-model.ts';
import { canSendPlan, planBlocks } from '../src/screens/board/plan/plan-ready.ts';

const { an, binh } = FAKE_MEMBERS;
const id = (n: number) => fakeId('C', n);
const card = (n: number, over: Partial<Card> = {}) => fakeCard(n, over).card;
const EMPTY: SprintPlan = { sprint: { name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' }, items: [] };
const planOf = (...cards: Card[]) => addCards(EMPTY, cards);
const order = (p: SprintPlan) => p.items.map((i) => Number(i.cardId.slice(-5)));

describe('F17 R36: sửa kế hoạch', () => {
  it('thêm thẻ giữ người, cỡ và số bản đang có; thẻ đã có thì không thêm lần nữa; thêm vào trước một thẻ', () => {
    const plan = planOf(card(1, { assigneeId: an, size: 'M', rev: 7 }), card(2));
    expect(plan.items[0]).toEqual({ cardId: id(1), rev: 7, assigneeId: an, size: 'M' });
    expect(addCards(plan, [card(1)])).toBe(plan);
    expect(order(addCards(plan, [card(3)], id(2)))).toEqual([1, 3, 2]);
  });

  it('quá 100 thẻ thì không thêm thẻ nào', () => {
    const full = planOf(...Array.from({ length: PLAN_MAX - 1 }, (_, i) => card(i + 1)));
    expect(addCards(full, [card(500), card(501)])).toBe(full);
    expect(addCards(full, [card(500)]).items).toHaveLength(PLAN_MAX);
  });

  it('đổi thứ tự: lên đầu, sau một thẻ, đứng yên thì trả đúng bản cũ', () => {
    const plan = planOf(card(1), card(2), card(3));
    expect(order(moveItem(plan, id(3), null))).toEqual([3, 1, 2]);
    expect(order(moveItem(plan, id(1), id(2)))).toEqual([2, 1, 3]);
    expect(moveItem(plan, id(2), id(1))).toBe(plan);
    expect(moveItem(plan, id(2), id(99))).toBe(plan);
  });

  it('gán chỉ đổi mục được nêu của các thẻ được chọn; bỏ thẻ ra thì thẻ về lại Backlog', () => {
    const plan = assignItems(planOf(card(1, { assigneeId: an }), card(2), card(3)), new Set([id(1), id(2)]), { size: 'M' });
    expect(plan.items.map((i) => [i.assigneeId, i.size])).toEqual([[an, 'M'], [null, 'M'], [null, 'S']]);
    const cards = [fakeCard(2), fakeCard(1), fakeCard(4, { state: 'ready' })];
    expect(backlogLeft(cards, plan.items)).toEqual([]);
    expect(backlogLeft(cards, removeItems(plan, new Set([id(1)])).items).map((c) => c.number)).toEqual([1]);
  });

  it('F17 R38: tự lưu thẻ ngay ở màn này không làm thẻ "vừa đổi"; người khác sửa trước đó thì vẫn là "vừa đổi"', () => {
    const before = card(1, { rev: 3 });
    const plan = assignItems(planOf(before), new Set([id(1)]), { assigneeId: an });
    const sent = { ...before, request: 'Mới' };
    expect(cardSaved(plan, before, sent).items[0]).toEqual({ cardId: id(1), rev: 4, assigneeId: an, size: 'S' });
    expect(cardSaved(plan, before, { ...sent, assigneeId: binh }).items[0]).toMatchObject({ assigneeId: binh });
    expect(cardSaved(plan, { ...before, rev: 5 }, sent).items[0]?.rev).toBe(3);
  });
});

describe('F17 R39: mục còn thiếu và khối lượng', () => {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(20, { mode: 'agent', assigneeId: an, size: 'M' }), fakeCard(21, { mode: 'agent', assigneeId: binh, size: 'M' }), fakeCard(22, { assigneeId: an, size: 'S' }), fakeCard(23, { mode: 'agent', size: null }));
  const planned = planOf(...board.cards.slice(-4).map((c) => c.card));

  it('AC-17-48: ghi đúng từng mục như khi chuyển lẻ thẻ đó, trên người và cỡ của kế hoạch', () => {
    const cards = [fakeCard(1), fakeCard(2, { assigneeId: an, criteria: [] }), fakeCard(3, { assigneeId: an, size: 'L' })];
    const rows = planRows(planOf(...cards.map((c) => c.card)).items, cards);
    expect(rows.map((r) => r.state)).toEqual(cards.map((c) => ({ state: 'current', gaps: readyGaps(c.card, true) })));
    expect(rows.map((r) => r.state)).toMatchObject([{ gaps: ['assignee'] }, { gaps: ['criteria'] }, { gaps: ['size_too_large'] }]);
  });

  it('theo thứ tự thành viên, không xếp hạng; trần token chỉ tính thẻ giao cho agent, trần của máy này thấp hơn thì lấy trần đó', () => {
    const load = workloads(planRows(planned.items, board.cards), board, an, 700_000);
    expect(load).toEqual([
      { memberId: an, sizes: { S: 1, M: 1, L: 0, none: 0 }, doing: 1, tokens: 700_000 },
      { memberId: binh, sizes: { S: 0, M: 1, L: 0, none: 0 }, doing: 0, tokens: CARD_TOKENS.M },
      { memberId: null, sizes: { S: 0, M: 0, L: 0, none: 1 }, doing: 0, tokens: 0 },
    ]);
  });

  it('một người phụ trách cả sprint; còn thẻ chưa có người thì chưa kết luận', () => {
    const cards = [fakeCard(1, { assigneeId: an }), fakeCard(2, { assigneeId: an }), fakeCard(3)];
    const sole = (n: number) => soleAssignee(planRows(planOf(...cards.slice(0, n).map((c) => c.card)).items, cards));
    expect([sole(0), sole(2), sole(3)]).toEqual([null, an, null]);
  });
});

describe('F17 R40, AC-17-48: điều kiện bật nút đưa đi', () => {
  const cards = [fakeCard(1, { assigneeId: an }), fakeCard(2, { assigneeId: binh })];
  const plan = planOf(...cards.map((c) => c.card));
  const check = (p: SprintPlan, now = cards) => planBlocks(p, planRows(p.items, now));

  it('đủ mọi mục thì bật', () => {
    expect(check(plan)).toEqual([]);
    expect(canSendPlan(plan, planRows(plan.items, cards))).toBe(true);
  });

  it('chưa có thẻ, tên trống, ngày trống hay ngày ngược thì tắt', () => {
    expect(check(EMPTY)).toEqual([{ kind: 'empty' }]);
    for (const sprint of [{ name: ' ' }, { startsOn: null }, { endsOn: '2027-01-01' }]) expect(check({ ...plan, sprint: { ...plan.sprint, ...sprint } })).toEqual([{ kind: 'sprint' }]);
  });

  it('thẻ thiếu mục, vừa đổi, đã rời Backlog hay mất khỏi bảng thì tắt, mỗi loại có số thẻ', () => {
    expect(check(assignItems(plan, new Set([id(1)]), { size: 'L' }))).toEqual([{ kind: 'gaps', count: 1 }]);
    expect(check(plan, [fakeCard(1, { assigneeId: an, rev: 2 }), fakeCard(2, { state: 'ready' })])).toEqual([{ kind: 'changed', count: 1 }, { kind: 'gone', count: 1 }]);
    expect(check(plan, [])).toEqual([{ kind: 'gone', count: 2 }]);
  });
});
