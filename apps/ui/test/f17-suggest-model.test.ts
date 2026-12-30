// Gợi ý sprint của AI, phần hàm của màn hình (F17 R49, AC-17-61; T-17-90).
import { CARD_LIMITS, checkSuggestion, type SprintPlan, suggestMessage } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fakeCard } from '../src/screens/board/fake-data.ts';
import { fillPlan, fitCriteria, hasWork, isFilled, suggestReplies, withCriteria } from '../src/screens/board/suggest/suggest-model.ts';

const card = (n: number, over = {}) => fakeCard(n, { title: `Thẻ ${n}`, ...over }).card;
const plan = (items: SprintPlan['items'] = [], goal = ''): SprintPlan => ({ sprint: { name: 'Sprint 4', goal, startsOn: null, endsOn: null }, items });
const block = (over = {}) => `\`\`\`aidev-sprint\n${JSON.stringify({ goal: 'G', cards: [{ number: 21, reason: 'r' }], ...over })}\n\`\`\``;
const asked = { kind: 'user', key: 'u', text: suggestMessage({ text: 'xuất dữ liệu', backlog: [], projectKey: 'WS' }).text };
const said = (key: string, text: string) => ({ kind: 'text', key, text });

describe('tìm khối gợi ý trong hội thoại', () => {
  it('chỉ đọc sau tin "Nhờ AI gợi ý"; nhắn tiếp để sửa vẫn đọc, và chỉ khối mới nhất dùng được', () => {
    expect(suggestReplies([{ kind: 'user', key: 'u', text: 'chào' }, said('a', block())]).size).toBe(0);
    const found = suggestReplies([asked, said('a', `Mở đầu.\n\n${block()}\n\nKết.`), { kind: 'tool', key: 't' }, { kind: 'user', key: 'v', text: 'bỏ thẻ 21' }, said('b', 'Đây.'), said('c', block({ goal: 'H' }))]);
    expect([...found].map(([k, r]) => [k, r.latest, r.rest])).toEqual([['a', false, 'Mở đầu.\n\n\n\nKết.'], ['c', true, '']]);
  });

  it('khối hỏng: báo chỗ sai, không có phần chữ đã bỏ khối; khối ví dụ nằm trong khối khác không bị cắt nhầm', () => {
    const [bad] = suggestReplies([asked, said('a', block({ cards: [] }))]).values();
    expect(bad).toEqual({ read: { state: 'broken', problems: [{ reason: 'field', field: 'cards' }] }, latest: true });
    const nested = `~~~~md\n${block({ goal: 'ví dụ' })}\n~~~~\n\n${block()}`;
    const [r] = suggestReplies([asked, said('a', nested)]).values();
    expect(r).toMatchObject({ read: { suggestion: { goal: 'G' } }, rest: nested });
  });
});

describe('đổ vào kế hoạch', () => {
  it('đúng thứ tự gợi ý; thẻ đã có trong kế hoạch giữ người, cỡ và bản đã xem; tên và ngày sprint giữ nguyên', () => {
    const [a, b, c] = [card(21, { size: 'S', rev: 3 }), card(22), card(23)];
    const kept = { cardId: a.id, rev: 2, assigneeId: null, size: 'M' as const };
    const s = checkSuggestion({ goal: 'G', cards: [{ number: 22, reason: 'r' }, { number: 21, reason: 'r' }], split: [], criteria: [] }, [a, b, c]);
    const next = fillPlan(plan([{ ...kept }, { cardId: c.id, rev: 1, assigneeId: null, size: null }]), s);
    expect(next).toEqual({ sprint: { name: 'Sprint 4', goal: 'G', startsOn: null, endsOn: null }, items: [{ cardId: b.id, rev: b.rev, assigneeId: b.assigneeId, size: b.size }, kept] });
    expect(isFilled(next, s)).toBe(true);
    expect(isFilled({ ...next, items: next.items.toReversed() }, s)).toBe(false);
    expect(isFilled({ ...next, sprint: { ...next.sprint, goal: 'khác' } }, s)).toBe(false);
  });

  it('kế hoạch mới mở chưa có gì thì không phải hỏi; có thẻ hoặc có mục tiêu thì hỏi', () => {
    expect([plan(), plan([], '  '), plan([], 'mục tiêu'), plan([{ cardId: card(21).id, rev: 1, assigneeId: null, size: null }])].map(hasWork)).toEqual([false, false, true, true]);
  });
});

it('điều kiện xong đề xuất cắt theo trần của thẻ, phần thừa được đếm; lưu thẻ chỉ khác điều kiện xong', () => {
  const full = card(21, { criteria: Array.from({ length: CARD_LIMITS.criteria - 1 }, (_, i) => `đk ${i}`) });
  expect(fitCriteria(full, ['a', 'b', 'c'])).toEqual({ fit: ['a'], over: 2 });
  expect(fitCriteria(card(21, { criteria: Array(CARD_LIMITS.criteria).fill('x') }), ['a'])).toEqual({ fit: [], over: 1 });
  const c = card(22, { criteria: ['cũ'] });
  const { title, request, workflow, size, mode, assigneeId } = c;
  expect(withCriteria(c, ['mới'])).toEqual({ title, request, criteria: ['cũ', 'mới'], workflow, size, mode, assigneeId });
});
