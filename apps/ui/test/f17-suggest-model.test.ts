// Gợi ý sprint của AI, phần hàm của màn hình (F17 R49, AC-17-61; T-17-90).
import { CARD_LIMITS, checkSuggestion, DRAFT_FENCE, draftMessage, type SprintPlan, SUGGEST_FENCE, suggestMessage, type TranscriptEntry } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fakeCard } from '../src/screens/board/fake-data.ts';
import { draftReader } from '../src/screens/board/drafts/draft-reader.tsx';
import { fillPlan, fitCriteria, hasWork, isFilled, withCriteria } from '../src/screens/board/suggest/suggest-model.ts';
import { suggestionBlocks, suggestReader } from '../src/screens/board/suggest/suggest-reader.tsx';
import { buildRows } from '../src/screens/sessions/transcript/model.ts';
import { withReplyBlocks, writingBlock } from '../src/screens/sessions/transcript/reply-blocks.ts';

const card = (n: number, over = {}) => fakeCard(n, { title: `Thẻ ${n}`, ...over }).card;
const plan = (items: SprintPlan['items'] = [], goal = ''): SprintPlan => ({ sprint: { name: 'Sprint 4', goal, startsOn: null, endsOn: null }, items });
const block = (over = {}) => `\`\`\`aidev-sprint\n${JSON.stringify({ goal: 'G', cards: [{ number: 21, reason: 'r' }], ...over })}\n\`\`\``;
const ASK = suggestMessage({ text: 'xuất dữ liệu', backlog: [], projectKey: 'WS' }).text;
const DRAFT = draftMessage({ text: 'soạn', workflows: [], openCards: [], projectKey: 'WS' }).text;

/** Mỗi phần tử là một mục: `u:` là tin người dùng, còn lại là chữ của agent. Mỗi tin mở một lượt mới. */
function talk(...items: string[]): TranscriptEntry[] {
  let turn = 0;
  return items.map((s, i) => {
    const user = s.startsWith('u:');
    if (user) turn += 1;
    return { id: `e${i}`, stepRunId: 'r', turn, ts: 1, item: user ? { type: 'user', text: s.slice(2) } : { type: 'text', text: s } } as unknown as TranscriptEntry;
  });
}
const READERS = [draftReader, suggestReader('p')];
/** Các khối gợi ý tìm được, và dòng chữ nào bỏ khối. */
function look(...items: string[]) {
  const entries = talk(...items);
  let found: ReturnType<typeof suggestionBlocks> = [];
  withReplyBlocks([], entries, [{ ...suggestReader('p'), read: (r) => ((found = suggestionBlocks(r)), []) }]);
  const rows = withReplyBlocks(buildRows(entries), entries, READERS);
  return { found, hidden: rows.flatMap((r) => (r.kind === 'text' ? [r.hideFences ?? null] : [])), writing: writingBlock(entries, READERS)?.fence };
}

describe('bộ đọc khối gợi ý trong hội thoại', () => {
  it('chỉ đọc sau tin "Nhờ AI gợi ý"; nhắn tiếp để sửa vẫn đọc, và chỉ khối mới nhất dùng được', () => {
    expect(look('u:chào', block())).toMatchObject({ found: [], hidden: [null], writing: undefined });
    const { found, hidden } = look(`u:${ASK}`, `Mở đầu.\n\n${block()}\n\nKết.`, 'u:bỏ thẻ 21', 'Đây.', block({ goal: 'H' }));
    expect(found.map((f) => [f.after, f.latest])).toEqual([['e1', false], ['e4', true]]);
    expect(hidden).toEqual([SUGGEST_FENCE, null, SUGGEST_FENCE]);
  });

  it('tin "Soạn thẻ" và tin "Nhờ AI gợi ý" đi riêng: mỗi bộ chỉ đọc câu trả lời của tin mình', () => {
    expect([look(`u:${ASK}`).writing, look(`u:${DRAFT}`).writing]).toEqual([SUGGEST_FENCE, DRAFT_FENCE]);
    expect(look(`u:${ASK}`, block(), `u:${DRAFT}`, block({ goal: 'H' }), 'u:tiếp', block()).found.map((f) => f.after)).toEqual(['e1']);
  });

  it('câu trả lời gợi ý sprint có khối thẻ nháp thì khối đó chỉ là chữ, và ngược lại', () => {
    const cards = `\`\`\`${DRAFT_FENCE}\n{"cards":[{"title":"Thẻ","request":"r"}]}\n\`\`\``;
    const kinds = (ask: string) => {
      const entries = talk(`u:${ask}`, `${block()}\n\n${cards}`);
      return withReplyBlocks(buildRows(entries), entries, READERS).flatMap((r) => (r.kind === 'block' ? [r.key] : []));
    };
    expect([kinds(ASK), kinds(DRAFT)]).toEqual([[`e1:${SUGGEST_FENCE}`], [`e1:${DRAFT_FENCE}`]]);
  });

  it('khối hỏng, hay hai khối trong một câu trả lời: báo chỗ sai và giữ nguyên chữ', () => {
    expect(look(`u:${ASK}`, block({ cards: [] }))).toMatchObject({ found: [{ read: { state: 'broken', problems: [{ reason: 'field', field: 'cards' }] }, latest: true }], hidden: [null] });
    expect(look(`u:${ASK}`, block(), block())).toMatchObject({ found: [{ after: 'e2', read: { state: 'broken' } }], hidden: [null, null] });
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
