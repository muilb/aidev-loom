// T-17-83: kiểm thẻ nháp, so tiêu đề, mã gửi (F17 R42, R44–R46, AC-17-54, AC-17-55).
import { expect, it } from 'vitest';
import {
  type CardDraft, type DraftCard, draftCodeInput, draftHasHidden, draftProblems, hashAsUlid, IdSchema, MAX_REQUEST_CHARS, redactDraft, sameTitleFinder, toCardDraft,
} from '../../src/index.ts';

const from: DraftCard = { title: ' Xuất CSV ', request: 'Thêm nút', criteria: ['Có nút'], size: 'S', sizeReason: 'Một màn', workflow: 'implement', after: [], from: 'src/a.ts' };
const base = toCardDraft(from, [from], 'vi');
const problems = (over: Partial<CardDraft>): unknown => draftProblems({ ...base, ...over }, new Set(['implement', 'fix']));

it('R43, R46: thẻ sẽ gửi không có người phụ trách; không phải làm sau thẻ nào thì không có dòng nhắc', () => {
  expect(base).toEqual({ title: 'Xuất CSV', request: 'Thêm nút', criteria: ['Có nút'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: null });
});

it.each([
  ['vi', 'Làm sau: Xuất CSV; Nhập CSV. Nếu chưa thấy phần đó trong code thì dừng và báo.'],
  ['ja', '先に必要なタスク: Xuất CSV、Nhập CSV。その部分がコードに見当たらない場合は、作業を止めて報告してください。'],
] as const)('AC-17-58: dòng nhắc viết theo ngôn ngữ của người tạo thẻ (%s)', (locale, line) => {
  const all = [from, { ...from, title: 'Nhập CSV' }];
  expect(toCardDraft({ ...from, after: [1, 2] }, all, locale).request).toBe(`Thêm nút\n\n${line}`);
  expect(toCardDraft(from, all, locale)).toEqual(base);
});

it('AC-17-55: đổi thẻ nháp thành thẻ sẽ gửi thì che luôn chuỗi giống khoá, kể cả tiêu đề của thẻ phải làm trước', () => {
  const key = 'password=hunter2hunter2';
  const first = { ...from, title: key };
  const sent = JSON.stringify([toCardDraft(first, [first], 'vi'), toCardDraft({ ...from, request: key, criteria: [key], after: [1] }, [first], 'vi')]);
  expect(sent).not.toContain('hunter2');
  expect(sent.match(/\[REDACTED\]/g)).toHaveLength(4);
});

it('AC-17-55: chuỗi giống khoá được che ở cả tiêu đề, yêu cầu và điều kiện xong', () => {
  const key = 'password=hunter2hunter2';
  const d = redactDraft({ ...base, title: key, request: key, criteria: [key] });
  expect(JSON.stringify(d)).not.toContain('hunter2');
  expect(redactDraft(d)).toEqual(d);
});

it('R44: thiếu người, cỡ, yêu cầu hay điều kiện xong không phải lỗi; workflow lạ và chữ quá dài thì là lỗi', () => {
  expect(problems({ size: null, criteria: [], request: '' })).toEqual([]);
  expect(problems({ workflow: 'khong-co' })).toEqual([{ field: 'workflow', reason: 'unknown_workflow' }]);
  expect(problems({ workflow: 'Sai Dạng' })).toEqual([{ field: 'workflow', reason: 'invalid' }]);
  expect(problems({ title: '' })).toEqual([{ field: 'title', reason: 'invalid' }]);
  expect(problems({ title: 'a'.repeat(201), criteria: ['a'.repeat(1001), 'b'.repeat(1001)] })).toEqual([{ field: 'title', reason: 'too_long' }, { field: 'criteria', reason: 'too_long' }]);
});

it('R42: yêu cầu cộng điều kiện xong đo bằng đúng hàm của thẻ trên bảng', () => {
  const extra = '\n\nDone when:\n- Có nút'.length;
  expect(problems({ request: 'a'.repeat(MAX_REQUEST_CHARS - extra) })).toEqual([]);
  expect(problems({ request: 'a'.repeat(MAX_REQUEST_CHARS - extra + 1) })).toEqual([{ field: 'request', reason: 'total_too_long' }]);
});

it('AC-17-55: thấy ký tự đổi hướng chữ và ký tự không độ rộng ở mọi trường, không nhầm tab hay xuống dòng', () => {
  expect([draftHasHidden(base), draftHasHidden({ ...base, request: 'a\tb\r\nc' })]).toEqual([false, false]);
  expect([draftHasHidden({ ...base, title: 'a\u202eb' }), draftHasHidden({ ...base, request: 'a\u200bb' }), draftHasHidden({ ...base, criteria: ['a\u{E0041}'] })]).toEqual([true, true, true]);
});

it('AC-17-55: trùng tiêu đề bỏ qua hoa thường, dấu câu, khoảng trắng; tính thẻ đã xong, bỏ thẻ đã huỷ', () => {
  const find = sameTitleFinder([
    { title: 'Xuất đơn hàng ra CSV', state: 'done', number: 12 }, { title: 'Lọc theo ngày', state: 'cancelled', number: 13 }, { title: '...', state: 'backlog', number: 14 },
  ]);
  expect(find('  xuất  ĐƠN HÀNG, ra csv! '.normalize('NFD')).map((c) => c.number)).toEqual([12]);
  const ja = sameTitleFinder([{ title: 'ＣＳＶ出力ボタン', state: 'backlog' }]);
  expect(ja('CSV 出力ﾎﾞﾀﾝ')).toHaveLength(1);
  expect([find('Lọc theo ngày'), find('!!!'), find('Xuất đơn hàng ra CSV mới')]).toEqual([[], [], []]);
});

it('R45: mã gửi là ULID hợp lệ, đổi nguồn, vị trí hay nội dung thì chuỗi băm đổi theo', () => {
  expect([hashAsUlid('0'.repeat(64)), hashAsUlid('f'.repeat(64)), hashAsUlid(`${'0'.repeat(30)}20${'a'.repeat(32)}`)]).toEqual(['0'.repeat(26), `7${'Z'.repeat(25)}`, `${'0'.repeat(24)}10`]);
  expect(IdSchema.safeParse(hashAsUlid('f'.repeat(64))).success).toBe(true);
  const chat = { kind: 'chat', sessionId: '0'.repeat(26), stepRunId: '1'.repeat(26), turn: 1 } as const;
  const inputs = [
    draftCodeInput(chat, 0, base), draftCodeInput({ ...chat, turn: 2 }, 0, base), draftCodeInput({ ...chat, stepRunId: '2'.repeat(26) }, 0, base), draftCodeInput({ kind: 'file', hash: 'a'.repeat(64) }, 0, base),
    draftCodeInput(chat, 1, base), draftCodeInput(chat, 0, { ...base, criteria: [] }), draftCodeInput(chat, 0, { ...base, size: 'M' }),
  ];
  expect(new Set(inputs).size).toBe(inputs.length);
  expect(draftCodeInput(chat, 0, { ...base })).toBe(inputs[0]);
});
