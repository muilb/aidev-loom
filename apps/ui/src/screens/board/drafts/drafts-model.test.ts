// Màn thẻ nháp: chọn mặc định, lỗi, và các thẻ sẽ gửi (F17 R44–R46; T-17-87).
import type { Card, DraftCard, DraftSend } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { brokenChosen, chooseDraft, draftRows, draftsToCreate, editDraft, resetDraft, type DraftEdits, type RowsInput } from './drafts-model.ts';

const card = (title: string, more: Partial<DraftCard> = {}): DraftCard => ({ title, request: 'yêu cầu', criteria: ['c1'], size: 'S', sizeReason: 'nhỏ', workflow: 'implement', after: [], from: 'chat', ...more });
const onBoard = (id: string, title: string, state: Card['state'] = 'done') => ({ id, title, state, number: 12 }) as Card;
const rows = (cards: DraftCard[], more: Partial<RowsInput> = {}) => draftRows({ cards, edits: {}, locale: 'vi', board: [], workflows: new Set(['implement']), send: null, ...more });
const at = (list: ReturnType<typeof rows>, i: number) => {
  const r = list[i];
  if (!r) throw new Error(`không có thẻ ${i}`);
  return r;
};

describe('thẻ nháp (T-17-87)', () => {
  it('AC-17-55: thẻ trùng tiêu đề và thẻ có ký tự đổi hướng chữ mặc định không chọn; khoá đã che', () => {
    const key = `ghp_${'a'.repeat(36)}`;
    const list = rows([card('Thêm nút'), card('Đổi\u202e màu'), card('Gọi API', { request: `dùng ${key}` })], { board: [onBoard('B1', 'thêm nút!')] });
    expect(list.map((r) => r.checked)).toEqual([false, false, true]);
    expect([at(list, 0).same.map((c) => c.id), at(list, 1).hidden]).toEqual([['B1'], true]);
    expect(JSON.stringify(draftsToCreate(list))).not.toContain(key);
  });

  it('F17 R44: chọn lại thẻ trùng là đồng ý trùng; đổi tiêu đề thành trùng với thẻ khác thì phải chọn lại', () => {
    const board = [onBoard('B1', 'A'), onBoard('B2', 'B')];
    const edits = chooseDraft({}, at(rows([card('A')], { board }), 0), true);
    const agreed = rows([card('A')], { board, edits });
    expect(draftsToCreate(agreed)).toMatchObject([{ index: 0, allowSameTitle: true }]);
    expect(at(rows([card('A')], { board, edits: editDraft(edits, at(agreed, 0), 'title', 'B') }), 0).checked).toBe(false);
  });

  it('AC-17-55: thẻ quá dài vẫn chọn sẵn nhưng tính là lỗi, tới khi sửa hoặc bỏ chọn', () => {
    const cards = [card('A', { request: 'x'.repeat(30_000) }), card('B')];
    const list = rows(cards);
    expect([at(list, 0).checked, brokenChosen(list)]).toEqual([true, 1]);
    expect(brokenChosen(rows(cards, { edits: chooseDraft({}, at(list, 0), false) }))).toBe(0);
    expect(brokenChosen(rows(cards, { edits: editDraft({}, at(list, 0), 'request', 'ngắn') }))).toBe(0);
  });

  it('F17 R44: workflow không có thật là lỗi; chưa đọc được danh sách thì chưa kết luận', () => {
    expect(at(rows([card('A', { workflow: 'la' })]), 0).problems).toEqual([{ field: 'workflow', reason: 'unknown_workflow' }]);
    expect(at(rows([card('A', { workflow: 'la' })], { workflows: null }), 0).problems).toEqual([]);
  });

  it('AC-17-58: dòng "Làm sau" xoá được; bỏ sửa thì về chữ của agent', () => {
    const cards = [card('Một'), card('Hai', { after: [1] })];
    const second = at(rows(cards), 1);
    expect(second.draft.request).toContain('Làm sau: Một.');
    const edits = editDraft({}, second, 'request', 'yêu cầu');
    expect(at(rows(cards, { edits }), 1).draft.request).toBe('yêu cầu');
    expect(at(rows(cards, { edits: resetDraft(edits, second) }), 1).draft.request).toContain('Làm sau: Một.');
  });

  it('F17 R43: sửa một ô, khoá vừa dán được che ngay', () => {
    const key = `ghp_${'b'.repeat(36)}`;
    const edits: DraftEdits = editDraft({}, at(rows([card('A')]), 0), 'criteria', `một\n${key}`);
    const row = at(rows([card('A')], { edits }), 0);
    expect(row.form.criteria).not.toContain(key);
    expect(row.draft.criteria).toHaveLength(2);
  });

  it('F17 R45: thẻ đã tạo hoặc đã gửi bị khoá, không báo giống chính nó; chỉ gửi thẻ chưa tạo, giữ nguyên số vị trí', () => {
    const send: DraftSend = { state: 'stopped', reason: 'offline' as never, items: [{ index: 0, step: 'created', cardId: 'B1', number: 12 }, { index: 1, step: 'sent' }, { index: 2, step: 'waiting' }] };
    const list = rows([card('A'), card('B'), card('C'), card('D')], { send, board: [onBoard('B1', 'A', 'backlog'), onBoard('B2', 'B', 'backlog')] });
    expect(list.map((r) => [r.locked, r.same.length])).toEqual([[true, 0], [true, 0], [false, 0], [false, 0]]);
    expect(draftsToCreate(list).map((c) => c.index)).toEqual([1, 2, 3]);
    expect(at(rows([card('A'), card('B'), card('C')], { send: { ...send, state: 'sending' } }), 2).locked).toBe(true);
  });
});
