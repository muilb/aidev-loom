// Đọc lần đưa đi của kế hoạch sprint, hàm thuần (F17 R38, R40, R41; T-17-80).
import type { Card, PlanItem } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeClaim, fakeId, fakeSprint } from '../src/screens/board/fake-data.ts';
import { planRows } from '../src/screens/board/plan/plan-model.ts';
import { contentChanges, halfSent, sentAhead, settleRows, spokenCount, waitingFor, type PlanSend, type SendItem } from '../src/screens/board/plan/plan-send-model.ts';

const { an, binh } = FAKE_MEMBERS;
const id = (n: number) => fakeId('C', n);
const SPRINT = fakeId('S', 4);
const old = { assigneeId: null, size: 'S' } as const;
const item = (n: number, over: Partial<PlanItem> = {}): PlanItem => ({ cardId: id(n), rev: 1, assigneeId: binh, size: 'M', ...over });
const step = (n: number, s: SendItem['step'], before: SendItem['before'] = old): SendItem => ({ cardId: id(n), step: s, before });
const send = (state: PlanSend['state'], ...items: SendItem[]): PlanSend => ({ state, sprintId: SPRINT, items });
const rowsOf = (items: PlanItem[], ...cards: [number, Partial<Card>][]) => planRows(items, cards.map(([n, over]) => fakeCard(n, over)));
const states = (rows: ReturnType<typeof settleRows>) => rows.map((r) => (r.unanswered ? 'unanswered' : r.state.state));

describe('F17 R41: thẻ đổi vì chính lần đưa đi thì không phải "vừa đổi"', () => {
  const written: Partial<Card> = { rev: 2, assigneeId: binh, size: 'M' };

  it('mất câu trả lời của lệnh đặt người, hoặc của lệnh chuyển', () => {
    const items = [item(2), item(3)];
    const stopped = send('stopped', step(1, 'ready'), step(2, 'waiting'), step(3, 'waiting'));
    expect(states(settleRows(rowsOf(items, [2, written], [3, {}]), stopped))).toEqual(['unanswered', 'current']);
    expect(states(settleRows(rowsOf(items, [2, { ...written, state: 'ready', sprintId: SPRINT }], [3, {}]), stopped))).toEqual(['unanswered', 'current']);
  });

  it('người khác sửa thì vẫn là "vừa đổi": khác nội dung lệnh, thêm một bản nữa, vào sprint khác, hoặc chưa tới lượt thẻ đó', () => {
    const only = send('stopped', step(2, 'waiting'));
    const one = (over: Partial<Card>, s = only) => states(settleRows(rowsOf([item(2)], [2, over]), s));
    expect(one({ rev: 2, title: 'Khác' })).toEqual(['changed']);
    expect(one({ ...written, rev: 3 })).toEqual(['changed']);
    expect(one({ ...written, state: 'ready', sprintId: fakeId('S', 9) })).toEqual(['gone']);
    expect(one(written, send('stopped', step(1, 'waiting'), step(2, 'waiting')))).toEqual(['changed']);
    expect(one(written, send('finished', step(2, 'refused')))).toEqual(['changed']);
    // Lệnh đặt người không đổi gì so với trước thì trạm không có lệnh đó.
    expect(one(written, send('stopped', step(2, 'waiting', { assigneeId: binh, size: 'M' })))).toEqual(['changed']);
  });

  it('đang gửi thì không dòng nào báo gì', () => {
    expect(states(settleRows(rowsOf([item(2), item(3)], [2, { rev: 9 }], [3, { state: 'ready' }]), send('sending', step(2, 'waiting'), step(3, 'assigned'))))).toEqual(['current', 'current']);
  });
});

it('F17 R41: thẻ đã có người và cỡ mới mà chưa đi, kể cả khi bị từ chối ở lệnh chuyển', () => {
  const rows = rowsOf([item(1), item(2), item(3), item(4)], [1, { assigneeId: binh, size: 'M' }], [2, { assigneeId: binh, size: 'M' }], [3, { assigneeId: an, size: 'S' }], [4, { size: 'S' }]);
  const half = halfSent(rows, send('stopped', step(1, 'assigned'), step(2, 'refused'), step(3, 'refused'), step(4, 'assigned')));
  // Thẻ 3 do người khác đặt; thẻ 4 đã được trả lại như cũ.
  expect([...half.keys()]).toEqual([id(1), id(2)]);
  expect(half.get(id(1))?.before).toEqual(old);
  expect(halfSent(rows, null).size).toBe(0);
});

it('tiến độ đọc cho trình đọc màn hình chỉ đổi sau mỗi phần tư', () => {
  const spoken = (total: number) => [...new Set(Array.from({ length: total + 1 }, (_, done) => spokenCount({ done, total })))];
  expect(spoken(100)).toEqual([0, 25, 50, 75, 100]);
  expect(spoken(9)).toEqual([0, 3, 6, 9]);
  expect(spoken(2)).toEqual([0, 1, 2]);
});

it('F17 R38: phần nội dung vừa đổi, không tính người và cỡ', () => {
  const { card } = fakeCard(1);
  expect(contentChanges(card, { ...card, rev: 2, criteria: ['Khác'], request: 'Khác', assigneeId: an })).toEqual(['request', 'criteria']);
});

it('F17 R40: đang chờ ai: thẻ agent chờ nhận, thẻ tự làm chờ bắt đầu; thẻ đã nhận hoặc đang có máy làm thì thôi', () => {
  const board = defaultFakeBoard();
  const ready = (n: number, over: Partial<Card>) => fakeCard(n, { state: 'ready', mode: 'agent', assigneeId: binh, ...over });
  board.cards.push(ready(31, {}), ready(32, {}), ready(33, { mode: 'self' }), ready(34, { assigneeId: an }), { ...ready(35, {}), claim: fakeClaim() }, ready(36, { assigneeId: an }));
  const sent = send('finished', ...[31, 32, 33, 34, 35].map((n) => step(n, 'ready')), step(36, 'refused'));
  expect(waitingFor(sent, board, [])).toEqual([{ memberId: an, accept: 1, start: 0 }, { memberId: binh, accept: 2, start: 1 }]);
  const local = { cardId: id(34), accept: 'accepted', sessionId: null, needsPrLink: false } as const;
  expect(waitingFor(sent, board, [local]).map((w) => w.memberId)).toEqual([binh]);
});

describe('F17 R38, R41: bản sao của bảng tới sau câu trả lời của trạm', () => {
  it('số bản nhỏ hơn kế hoạch thì không phải "vừa đổi", ở mọi trạng thái của lần đưa đi; vẫn báo mục thiếu', () => {
    const lagging = rowsOf([item(1, { rev: 2 }), item(2, { rev: 2 })], [1, {}], [2, { criteria: [] }]);
    for (const s of [null, send('stopped', step(1, 'assigned'), step(2, 'waiting')), send('finished', step(1, 'refused'))]) {
      const rows = settleRows(lagging, s);
      expect(states(rows)).toEqual(['current', 'current']);
      expect(rows[1]?.state).toMatchObject({ gaps: ['criteria'] });
    }
    // Lần đưa đi đã ghi người và cỡ: trả lại được ngay, trên đúng số bản mới.
    const stopped = send('stopped', step(1, 'assigned'));
    expect(halfSent(settleRows(lagging, stopped), stopped).get(id(1))?.card).toMatchObject({ rev: 2, assigneeId: binh, size: 'M' });
  });

  it('thẻ đã đi mà bản sao còn ghi Backlog thì không tính là Backlog; sprint đó đóng rồi thì là thật', () => {
    const cards = [fakeCard(1), fakeCard(2)];
    const sent = send('finished', step(1, 'ready'), step(2, 'refused'));
    expect([...sentAhead(sent, { cards, sprints: [] })]).toEqual([id(1)]);
    expect(sentAhead(sent, { cards, sprints: [fakeSprint(4, { state: 'closed' })] }).size).toBe(0);
    expect(sentAhead(null, { cards, sprints: [] }).size).toBe(0);
  });
});
