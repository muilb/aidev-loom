// Bước ghép cột, hàm thuần (F17 R47, R48; T-17-93).
import { TABLE_LIMITS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { EXCEL_VI, MARKDOWN_LIST, SJIS_CSV } from '../../../../../../packages/contracts/test/board/table-samples.ts';
import {
  answerName, assignColumn, decodeSource, FORMATS, formatKey, formatOf, headerRows, keepRow, matchBlock, matchTable, MAX_FILE_BYTES, NO_CHOICES, readAgain, readChosen, sha256, sourceText,
} from './table-model.ts';

const LAN = [{ id: 'lan', name: 'Lan' }];
const match = (text: string, c = NO_CHOICES, members = LAN) => {
  const table = readChosen(text, c);
  return { table, m: matchTable(table, c, members) };
};

describe('đọc file (T-17-93)', () => {
  const file = (...bytes: number[]) => decodeSource({ kind: 'file', name: 'a.csv', bytes: Uint8Array.from(bytes) }, undefined);
  it('AC-17-59: CSV Shift-JIS đọc đúng chữ; chọn nhầm bảng mã thì báo có ký tự không đọc được', () => {
    const source = { kind: 'file' as const, name: 'a.csv', bytes: SJIS_CSV };
    expect(decodeSource(source, undefined)).toMatchObject({ encoding: 'shift_jis', damaged: false, text: expect.stringContaining('件名,内容') });
    expect(decodeSource(source, 'utf-8')).toMatchObject({ encoding: 'utf-8', damaged: true });
  });
  it('F17 R47: file app không đọc thì nói đúng lý do', () => {
    expect(file(0xff, 0xfe, 0x41, 0)).toEqual({ problem: 'utf16' });
    expect(file(0x50, 0x4b, 3, 4, 0)).toEqual({ problem: 'not_text' });
    expect(decodeSource({ kind: 'file', name: 'a', bytes: new Uint8Array(MAX_FILE_BYTES + 1) }, undefined)).toEqual({ problem: 'too_big' });
  });
});

describe('ghép cột (T-17-93)', () => {
  it('AC-17-59: 30 dòng từ Excel thành 29 thẻ; dòng tiêu đề nhóm và cột "Hạn" không mất im lặng', () => {
    const { table, m } = match(EXCEL_VI);
    expect(m.cards).toHaveLength(29);
    expect(m.aside).toEqual([{ at: 11, reason: 'group', text: 'Phần đăng nhập', kept: false, canKeep: false }]);
    expect(m.unused.map((i) => table.columns[i])).toEqual(['STT', 'Hạn']);
    expect(m.cards[1]).toMatchObject({ sizeText: '3 ngày', draft: { size: null, criteria: ['Có nút 2', 'Có test'] } });
    expect(matchBlock(table, m)).toBeNull();
  });

  it('F17 R48: mỗi ô một cột, cột cũ thành chưa dùng; "Thêm vào yêu cầu" thì nhiều cột cùng dùng', () => {
    const { m } = match('Việc\tHạn\tGhi chú\nA\t1/1\tgấp');
    const moved = assignColumn(NO_CHOICES, m.uses, 1, 'title');
    expect(match('Việc\tHạn\tGhi chú\nA\t1/1\tgấp', moved).m).toMatchObject({ uses: [null, 'title', null], unused: [0, 2] });
    const both = assignColumn(assignColumn(NO_CHOICES, m.uses, 1, 'append'), ['title', 'append', null], 2, 'append');
    expect(match('Việc\tHạn\tGhi chú\nA\t1/1\tgấp', both).m.cards[0]?.draft.request).toBe('Hạn: 1/1\nGhi chú: gấp');
  });

  it('F17 R48: hàng giống tiêu đề nhóm mà có tiêu đề thì lấy lại được, và vẫn nằm trong danh sách để bỏ', () => {
    const text = 'Việc\tMô tả\tCỡ\nA\tx\tS\nB\t\t\nC\ty\tM';
    expect(match(text).m.aside).toEqual([{ at: 3, reason: 'group', text: 'B', kept: false, canKeep: true }]);
    const kept = match(text, keepRow(NO_CHOICES, 3, true)).m;
    expect(kept.cards.map((c) => c.draft.title)).toEqual(['A', 'B', 'C']);
    expect(kept.aside[0]).toMatchObject({ at: 3, kept: true });
    expect(keepRow(keepRow(NO_CHOICES, 3, true), 3, false).keep).toEqual([]);
  });

  it('AC-17-60: "Tanaka" ở 5 dòng hỏi một lần, trả lời xong cả 5 thẻ có người đó', () => {
    const text = `Việc\tNgười phụ trách\n${[1, 2, 3, 4, 5].map((n) => `V${n}\tTanaka`).join('\n')}`;
    const { table, m } = match(text);
    expect(m.names).toEqual([{ name: 'Tanaka', count: 5 }]);
    expect(matchBlock(table, m)).toBe('names');
    const done = match(text, answerName(NO_CHOICES, 'Tanaka', 'lan')).m;
    expect(done.cards.map((c) => c.draft.assigneeId)).toEqual(Array(5).fill('lan'));
    // Câu hỏi còn đó để đổi lại được.
    expect(done.names).toHaveLength(1);
    expect(matchBlock(table, done)).toBeNull();
    expect(matchBlock(table, match(text, answerName(NO_CHOICES, 'Tanaka', null)).m)).toBeNull();
    expect(answerName(answerName(NO_CHOICES, 'Tanaka', null), 'Tanaka', undefined).people.size).toBe(0);
  });

  it('F17 R47: đổi cách đọc thì ghép lại từ đầu, câu trả lời về tên người còn nguyên', () => {
    const c = { ...answerName(keepRow(NO_CHOICES, 3, true), 'Tanaka', 'lan'), headerAt: 2, uses: { 0: 'size' as const } };
    expect(readAgain(c, { format: { kind: 'markdown_table' } })).toEqual({ uses: {}, keep: [], people: c.people, format: { kind: 'markdown_table' } });
    expect(FORMATS.map((f) => formatOf(formatKey(f)))).toEqual(FORMATS);
    expect(headerRows('a\tb\n1\t2', { kind: 'cells', delimiter: '\t' }).map((r) => r.at)).toEqual([1, 2]);
    expect(headerRows(MARKDOWN_LIST, { kind: 'markdown_list' })).toEqual([]);
  });

  it('F17 R47: mỗi lý do chưa xem thẻ được', () => {
    const block = (text: string) => ((x) => matchBlock(x.table, x.m))(match(text));
    expect(block('x'.repeat(TABLE_LIMITS.chars + 1))).toBe('chars');
    expect(block(Array(TABLE_LIMITS.columns + 1).fill('x').join('\t'))).toBe('columns');
    expect(block('Mô tả\tCỡ\nx\tS')).toBe('no_title');
    expect(block(`Việc\tCỡ\n${'A\tS\n'.repeat(201)}`)).toBe('too_many');
    expect(block('Việc\tCỡ\n\tS')).toBe('empty');
    expect(block('Việc\tCỡ')).toBe('empty');
  });

  it('AC-17-60: đưa lại đúng file thì cùng mã nguồn, ghép lại cột cũng vậy; danh sách khác hàng thì mã khác', async () => {
    const text = 'Việc\tMô tả\tCỡ\nA\tx\tS\nB\t\t\nC\ty\tM';
    const id = (c = NO_CHOICES, from = text) => ((x) => sha256(sourceText(from, x.table, x.m)))(match(from, c));
    const first = await id();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await id(NO_CHOICES, `\ufeff${text.replaceAll('\n', '\r\n')}\r\n`)).toBe(first);
    expect(await id({ ...NO_CHOICES, uses: { 0: 'title', 1: null, 2: 'size' } })).toBe(first);
    expect(await id(keepRow(NO_CHOICES, 3, true))).not.toBe(first);
  });
});
