// T-17-92: đọc bảng dán, CSV, Markdown (F17 R47, AC-17-59).
import { describe, expect, it } from 'vitest';
import { columnUseOf, guessColumns, guessTableEncoding, readTable, TABLE_LIMITS, type TableFormat } from '../../src/index.ts';
import { CSV_VI, EXCEL_VI, MARKDOWN_LIST, MARKDOWN_TABLES, SJIS_CSV } from './table-samples.ts';

// `contracts` chỉ dùng lib ES; Node và trình duyệt đều có sẵn lớp này.
declare const TextDecoder: new (encoding: string, o: { fatal: boolean }) => { decode(bytes: Uint8Array): string };
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

const cellsOf = (text: string, format?: TableFormat): string[][] => readTable(text, { format }).rows.map((r) => r.cells);

describe('bảng mã', () => {
  it('AC-17-59: file CSV Shift-JIS tiếng Nhật đọc đúng chữ, ô nhiều dòng và dấu nháy trong ô', () => {
    const encoding = guessTableEncoding(SJIS_CSV);
    expect(encoding).toBe('shift_jis');
    const table = readTable(new TextDecoder(encoding ?? '', { fatal: true }).decode(SJIS_CSV));
    expect(table).toMatchObject({ format: { kind: 'cells', delimiter: ',' }, headerAt: 1, columns: ['件名', '内容', '完了条件', '担当者', '期限'], skipped: [] });
    expect(table.rows).toEqual([
      { at: 2, cells: ['ログイン画面の修正', 'メールアドレスを保存する\n再ログインは不要', '・保存できる\n・テストが通る', '佐藤 花子', '1/15'] },
      { at: 3, cells: ['一覧をCSVで出力', '文字コードは"Shift-JIS"', 'ダウンロードできる', '田中 太郎', ''] },
    ]);
    expect(guessColumns(table)).toEqual(['title', 'request', 'criteria', 'assignee', null]);
  });

  it('UTF-8 có hay không có BOM; có byte 0 thì không phải file chữ', () => {
    expect(guessTableEncoding(new TextEncoder().encode(CSV_VI))).toBe('utf-8');
    expect(guessTableEncoding(new TextEncoder().encode('件名'))).toBe('utf-8');
    expect(guessTableEncoding(Uint8Array.from([0x50, 0x4b, 3, 4, 0, 1]))).toBeNull();
  });
});

describe('bảng dán và CSV', () => {
  it('AC-17-59: dán từ Excel → đúng 30 hàng, ô nhiều dòng nằm trong một hàng', () => {
    const table = readTable(EXCEL_VI);
    expect(table).toMatchObject({ format: { kind: 'cells', delimiter: '\t' }, headerAt: 1 });
    expect(table.rows).toHaveLength(30);
    expect(table.rows[0]).toEqual({ at: 2, cells: ['1', 'Việc số 1', 'Mô tả 1', 'Có nút 1\nCó test', 'S', 'Lan', '1/1'] });
    expect(guessColumns(table)).toEqual([null, 'title', 'request', 'criteria', 'size', 'assignee', null]);
  });

  it('tự nhận dấu chấm phẩy, và cho chọn lại cách đọc', () => {
    expect(readTable(CSV_VI)).toMatchObject({ format: { kind: 'cells', delimiter: ';' }, columns: ['Tiêu đề', 'Mô tả', 'Cỡ (S/M/L)'], rows: [{ cells: ['Xuất báo cáo', 'Theo tháng; theo quý', 'M'] }, {}] });
    expect(readTable(CSV_VI, { format: { kind: 'cells', delimiter: ',' } }).rows.at(-1)?.cells).toEqual(['Sửa trang chủ;Đổi ảnh', ' đổi chữ;']);
  });

  it.each([
    ['ô bắt đầu bằng dấu nháy nhưng không phải ô có nháy', 'Việc\tCỡ\n"A" và B\tS', [['"A" và B', 'S']]],
    ['dấu nháy không có dấu đóng thì không nuốt các hàng sau', 'Việc\tCỡ\n"A\tS\nB\tM', [['"A', 'S'], ['B', 'M']]],
    ['hàng thiếu ô và hàng trống', 'Việc\tMô tả\tCỡ\nA\n\n\t\t\nB\tb\tM', [['A', '', ''], ['B', 'b', 'M']]],
    ['một cột, có dấu phẩy trong câu', 'Việc\nSửa a, b\nSửa c', [['Sửa a, b'], ['Sửa c']]],
  ])('%s', (_name, text, rows) => expect(cellsOf(text)).toEqual(rows));

  it('dòng tên cột không ở hàng đầu: hàng phía trên được ghi là bị bỏ; người dùng chọn lại được', () => {
    const text = 'Kế hoạch tháng 1\t\nViệc\tCỡ\nA\tS';
    expect(readTable(text)).toMatchObject({ headerAt: 2, skipped: [{ at: 1, reason: 'above_header', text: 'Kế hoạch tháng 1' }], rows: [{ at: 3 }] });
    expect(readTable(text, { headerAt: null })).toMatchObject({ headerAt: null, columns: ['', ''], skipped: [], rows: [{ at: 1 }, { at: 2 }, { at: 3 }] });
    expect(readTable('X\tY\nA\tS')).toMatchObject({ headerAt: null });
    expect(readTable('X\tY\nA\tS', { headerAt: 1 })).toMatchObject({ headerAt: 1, columns: ['X', 'Y'], rows: [{ at: 2 }] });
  });

  it('không có chữ nào → không có hàng, không lỗi', () => expect(readTable(' \r\n\t\n')).toMatchObject({ headerAt: null, columns: [], rows: [], skipped: [] }));
});

describe('Markdown', () => {
  it('R47: bảng; bảng sau cùng tên cột được nối tiếp, phần còn lại ghi là bị bỏ', () => {
    const table = readTable(MARKDOWN_TABLES);
    expect(table).toMatchObject({ format: { kind: 'markdown_table' }, headerAt: 4, columns: ['Việc', '詳細'] });
    expect(table.rows).toEqual([
      { at: 6, cells: ['Quên mật khẩu', 'Gửi thư\nHết hạn sau 1 giờ'] }, { at: 7, cells: ['Lọc a | b', ''] }, { at: 12, cells: ['Xuất CSV', 'Có dấu tiếng Việt'] },
    ]);
    expect(table.skipped.map((s) => [s.at, s.text])).toEqual([
      [1, '# Sprint 3'], [3, '## Đăng nhập'], [9, '## Báo cáo'], [14, '| Người | Vai |'], [15, '|---|---|'], [16, '| Lan | QA |'],
    ]);
  });

  it('R47: danh sách, mục cấp một là thẻ, phần thụt vào là yêu cầu', () => {
    const table = readTable(MARKDOWN_LIST);
    expect(table.rows).toEqual([
      { at: 3, cells: ['Sửa trang đăng nhập', '- Nhớ email\n  - chỉ trên máy này\n\nKhông đổi API.'] },
      { at: 8, cells: ['[x] Đổi logo', 'theo mẫu mới'] },
      { at: 10, cells: ['Xuất CSV tiếng Nhật', ''] },
    ]);
    expect(table.skipped).toEqual([{ at: 1, reason: 'outside', text: 'Việc tuần này:' }, { at: 13, reason: 'outside', text: 'Hết.' }]);
    expect(guessColumns(table)).toEqual(['title', 'request']);
  });
});

it('R48: tên cột khớp khi khác hoa thường, dấu, chữ rộng hẹp, có chú thích trong ngoặc; tên lạ thì không đoán', () => {
  expect(['TIEU DE', 'Ｔｉｔｌｅ', 'ﾀｲﾄﾙ', 'Cỡ (S/M/L)', '担当者（PIC）', 'Acceptance  Criteria', 'Hạn', '備考', ''].map(columnUseOf))
    .toEqual(['title', 'title', 'title', 'size', 'assignee', 'criteria', null, null, null]);
  expect(guessColumns({ format: { kind: 'cells', delimiter: '\t' }, headerAt: 1, columns: ['Việc', 'Tiêu đề', 'Mô tả'] })).toEqual(['title', null, 'request']);
  expect(guessColumns(readTable('Sửa a\nSửa b'))).toEqual(['title']);
});

it('bảng mã: khớp đúng luật UTF-8 của trình giải mã chuẩn ở mọi cặp byte đầu', () => {
  const strict = (b: number[]): string => {
    try {
      decodeURIComponent(b.map((x) => `%${x.toString(16).padStart(2, '0')}`).join(''));
      return 'utf-8';
    } catch {
      return 'shift_jis';
    }
  };
  const wrong: number[][] = [];
  for (let a = 0x7f; a < 256; a++) {
    for (const b of [0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0]) {
      for (const tail of [[], [0x80], [0x80, 0xbf], [0x80, 0x41], [0xc0]]) if (guessTableEncoding(Uint8Array.from([a, b, ...tail])) !== strict([a, b, ...tail])) wrong.push([a, b, ...tail]);
    }
  }
  expect(wrong).toEqual([]);
});

it('file "Unicode Text" của Excel (UTF-16) được nói riêng, khác file không phải chữ', () => {
  const bytes = (...b: number[]) => guessTableEncoding(Uint8Array.from(b));
  expect([bytes(0xff, 0xfe, 0x41, 0), bytes(0xfe, 0xff, 0, 0x41), bytes(0x50, 0x4b, 3, 4, 0), bytes()]).toEqual(['utf-16', 'utf-16', null, 'utf-8']);
});

it('dữ liệu rất dài: mục có 200 000 dòng con vẫn đọc được; quá trần cột hay trần chữ thì nói rõ và không dựng bảng', () => {
  expect(readTable(`- A\n${'  b\n'.repeat(200_000)}`).rows).toHaveLength(1);
  const small = 'B,S\n'.repeat(3000);
  expect(readTable(`Việc,Cỡ\n${'a,'.repeat(20_000)}\n${small}`)).toMatchObject({ tooLarge: 'columns', columns: [], rows: [], skipped: [] });
  expect(readTable('x'.repeat(TABLE_LIMITS.chars + 1))).toMatchObject({ tooLarge: 'chars', rows: [] });
  // Cột trống bên phải không phải là bảng quá rộng.
  const blank = readTable(`Việc,Cỡ${','.repeat(20_000)}\n${small}`);
  expect([blank.tooLarge, blank.columns, blank.rows.length]).toEqual([undefined, ['Việc', 'Cỡ'], 3000]);
  const edge = (n: number) => readTable(`${Array.from({ length: n }, (_v, i) => `c${i}`).join('\t')}\nA\tB`).tooLarge;
  expect([edge(TABLE_LIMITS.columns), edge(TABLE_LIMITS.columns + 1)]).toEqual([undefined, 'columns']);
});
