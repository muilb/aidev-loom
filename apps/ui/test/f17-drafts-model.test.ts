// Phần thuần của việc tạo thẻ từ danh sách nháp (F17 R44, R45; T-17-88): đếm, thẻ đang hỏi, chữ Markdown.
import type { DraftSend } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { askedAbout, createdCount, leftToCreate, refusedCard, type DraftCards } from '../src/screens/board/drafts/draft-send-model.ts';
import { draftsMarkdown } from '../src/screens/board/drafts/drafts-markdown.ts';
import { fakeId } from '../src/screens/board/fake-data.ts';

const draft = (title: string) => ({ title, request: 'Làm theo mô tả.', criteria: ['Test đạt'], workflow: 'implement', size: 'S' as const, mode: 'agent' as const, assigneeId: null });
const cards = (...at: number[]): DraftCards => at.map((index) => ({ index, draft: draft(`Thẻ ${index}`) }));
const made = (index: number) => ({ index, step: 'created' as const, cardId: fakeId('C', 100 + index), number: 20 + index });

describe('F17 R45: đếm thẻ đã tạo', () => {
  it('dừng giữa chừng thì tổng là đã tạo cộng với thẻ còn chọn', () => {
    const send: DraftSend = { state: 'stopped', reason: 'station_offline', items: [made(0), made(1), { index: 2, step: 'sent' }, { index: 3, step: 'waiting' }] };
    expect(createdCount(cards(0, 1, 2, 3), send)).toEqual({ done: 2, total: 4 });
    // Màn thẻ nháp chỉ đưa thẻ chưa tạo; bỏ chọn một thẻ thì tổng giảm theo.
    expect(createdCount(cards(2), send)).toEqual({ done: 2, total: 3 });
    expect(leftToCreate(cards(0, 1, 2, 3), send).map((c) => c.index)).toEqual([2, 3]);
  });

  it('đang gửi thì tổng là số thẻ của lần đó', () => {
    expect(createdCount([], { state: 'sending', items: [made(0), { index: 1, step: 'waiting' }] })).toEqual({ done: 1, total: 2 });
    expect(createdCount(cards(0, 1), null)).toEqual({ done: 0, total: 2 });
  });

  it('thẻ đang hỏi vì trùng tiêu đề; đã bỏ chọn thì không còn tiêu đề', () => {
    const same = [fakeId('C', 14)];
    const send: DraftSend = { state: 'stopped', reason: 'draft_same_title', items: [made(0), { index: 1, step: 'waiting', same }] };
    expect(askedAbout(cards(1), send)).toEqual({ index: 1, title: 'Thẻ 1', cardIds: same });
    expect(askedAbout([], send)).toEqual({ index: 1, title: null, cardIds: same });
    expect(askedAbout(cards(1), { ...send, reason: 'station_offline' })).toBeNull();
    expect(askedAbout(cards(1), null)).toBeNull();
  });
});

describe('F17 R45: thẻ bị trạm từ chối', () => {
  const send = (reason?: DraftSend['reason']): DraftSend => ({ state: 'stopped', ...(reason && { reason }), items: [made(0), { index: 1, step: 'sent' }, { index: 2, step: 'waiting' }] });
  it('nêu thẻ đầu tiên chưa tạo; đã bỏ chọn thì chỉ còn số thứ tự', () => {
    expect(refusedCard(cards(1, 2), send('other'))).toEqual({ index: 1, title: 'Thẻ 1' });
    expect(refusedCard(cards(2), send('other'))).toEqual({ index: 1, title: null });
  });
  it('mất kết nối, trùng tiêu đề, app bị tắt → không đổ cho thẻ nào', () => {
    for (const reason of ['station_offline', 'draft_same_title', 'limit_reached', undefined] as const) expect(refusedCard(cards(1, 2), send(reason))).toBeNull();
  });
});

describe('F17 R44, AC-17-57: thẻ nháp ra Markdown', () => {
  const labels = { title: 'Thẻ nháp', request: 'Yêu cầu', criteria: 'Điều kiện xong', facts: () => 'Cỡ S' };
  it('yêu cầu giữ xuống dòng trong khung code, chữ còn lại không thành định dạng', () => {
    const md = draftsMarkdown([{ ...draft('**A**'), request: 'Dòng một\n\n```\nx\n```', criteria: ['[bấm](x)'] }], labels);
    expect(md).toBe(['# Thẻ nháp', '', '1. \\*\\*A\\*\\*', '', '   Cỡ S', '', '   Yêu cầu:', '', '   ````text', '   Dòng một', '', '   ```', '   x', '   ```', '   ````', '', '   Điều kiện xong:', '', '   - \\[bấm\\](x)', ''].join('\n'));
  });

  it('không có yêu cầu hay điều kiện thì bỏ mục đó; từ thẻ thứ mười vẫn nằm trong mục của nó', () => {
    const md = draftsMarkdown(Array.from({ length: 10 }, (_, i) => ({ ...draft(`T${i + 1}`), request: '', criteria: [] })), labels);
    expect(md).not.toContain('Yêu cầu');
    expect(md).toContain('9. T9\n\n   Cỡ S');
    expect(md).toContain('10. T10\n\n    Cỡ S');
  });
});
