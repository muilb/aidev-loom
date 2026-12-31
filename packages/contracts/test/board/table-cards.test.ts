// T-17-92: ghép cột thành thẻ nháp (F17 R47, R48, AC-17-59, AC-17-60).
import { expect, it } from 'vitest';
import { DRAFT_LIMITS, guessColumns, readTable, tableCards, type TableCardOptions, type TableCards } from '../../src/index.ts';
import { EXCEL_VI } from './table-samples.ts';

const members = [{ id: 'M1', name: 'Lan' }];
const cardsOf = (text: string, o: Partial<TableCardOptions> = {}): TableCards => {
  const table = readTable(text);
  return tableCards(table, { uses: guessColumns(table), members, ...o });
};

it('AC-17-59: 30 hàng từ Excel → 29 thẻ, tiêu đề nhóm ghi số dòng và lý do, "Hạn" chưa dùng, cỡ "3 ngày" để trống kèm chữ gốc', () => {
  const { cards, skipped, unused, unknownNames } = cardsOf(EXCEL_VI);
  expect(cards).toHaveLength(29);
  expect(skipped).toEqual([{ at: 11, reason: 'group', text: 'Phần đăng nhập' }]);
  expect(unused).toEqual([0, 6]);
  expect(unknownNames).toEqual([]);
  expect(cards[0]).toEqual({
    at: 2, draft: { title: 'Việc số 1', request: 'Mô tả 1', criteria: ['Có nút 1', 'Có test'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: 'M1' },
  });
  expect(cards[1]).toMatchObject({ at: 3, sizeText: '3 ngày', draft: { size: null } });
});

it('R48: cột "Thêm vào yêu cầu" ghi kèm tên cột, ô trống thì bỏ', () => {
  const { cards, unused } = cardsOf('Việc\tMô tả\tHạn\tNguồn\nA\ta\t1/2\tmail\nB\t\t\tchat', { uses: ['title', 'request', 'append', 'append'] });
  expect(cards.map((c) => c.draft.request)).toEqual(['a\n\nHạn: 1/2\nNguồn: mail', 'Nguồn: chat']);
  expect(unused).toEqual([]);
});

it('AC-17-60: một tên lạ ở 5 dòng chỉ hỏi một lần; chọn người xong thì cả 5 thẻ có người đó', () => {
  const text = `Việc\tPIC\n${Array.from({ length: 5 }, (_v, i) => `V${i}\tTanaka`).join('\n')}\nV5\tLan`;
  const first = cardsOf(text);
  expect(first.unknownNames).toEqual([{ name: 'Tanaka', count: 5 }]);
  expect(first.cards[0]).toMatchObject({ assigneeText: 'Tanaka', draft: { assigneeId: null } });
  const done = cardsOf(text, { people: new Map([['Tanaka', 'M2']]) });
  expect(done.unknownNames).toEqual([]);
  expect(done.cards.map((c) => c.draft.assigneeId)).toEqual(['M2', 'M2', 'M2', 'M2', 'M2', 'M1']);
  expect(cardsOf(text, { people: new Map([['Tanaka', null]]) })).toMatchObject({ unknownNames: [], cards: [{ draft: { assigneeId: null } }, {}, {}, {}, {}, {}] });
  // Cùng file, cùng lựa chọn → đúng từng chữ, nên mã gửi không đổi (R45).
  expect(cardsOf(text, { people: new Map([['Tanaka', 'M2']]) })).toEqual(done);
});

it('R48: tên phải khớp đúng; hai thành viên trùng tên thì hỏi', () => {
  expect(cardsOf('Việc\tPIC\nA\tlan').unknownNames).toEqual([{ name: 'lan', count: 1 }]);
  expect(cardsOf('Việc\tPIC\nA\tLan', { members: [...members, { id: 'M3', name: 'Lan' }] }).unknownNames).toEqual([{ name: 'Lan', count: 1 }]);
});

it('hàng không có tiêu đề bị bỏ kèm lý do; hàng nhóm lấy lại được; bảng hai cột không có hàng nhóm', () => {
  const text = 'Việc\tMô tả\tCỡ\nNhóm 1\t\t\nA\ta\tS\n\tb\tM\nC\tc\tM';
  expect(cardsOf(text).skipped).toEqual([{ at: 2, reason: 'group', text: 'Nhóm 1' }, { at: 4, reason: 'no_title', text: 'b | M' }]);
  expect(cardsOf(text, { keep: new Set([2]) }).cards.map((c) => c.draft.title)).toEqual(['Nhóm 1', 'A', 'C']);
  expect(cardsOf('Việc\tMô tả\nA\t\nB\tb\nC\tc').cards).toHaveLength(3);
});

it('tiêu đề nhiều dòng thành một dòng; điều kiện xong bỏ dấu đầu dòng, giữ số trong câu', () => {
  const { cards } = cardsOf('Việc\tTiêu chí\n"A\nb"\t"- một\n・二\n\n2) ba\n1.5 giây là xong"');
  expect(cards[0]?.draft).toMatchObject({ title: 'A b', criteria: ['một', '二', 'ba', '1.5 giây là xong'] });
});

it('R44: chuỗi giống khoá được che ở thẻ và ở chữ của hàng bị bỏ', () => {
  const key = 'password=hunter2hunter2';
  expect(JSON.stringify(cardsOf(`Việc\tMô tả\tCỡ\n${key}\t${key}\t${key}\n\t${key}\tS`))).not.toContain('hunter2');
});

it('R47: 200 thẻ thì được, 201 thì không lấy thẻ nào và nói có bao nhiêu', () => {
  const rows = (n: number): string => `Việc\tCỡ\n${Array.from({ length: n }, (_v, i) => `V${i}\tS`).join('\n')}`;
  expect(cardsOf(rows(DRAFT_LIMITS.file)).cards).toHaveLength(200);
  expect(cardsOf(rows(201))).toMatchObject({ cards: [], tooMany: 201 });
});

it('R48: chữ rộng kiểu Nhật ở ô cỡ và tên vẫn khớp', () => {
  const people = [{ id: 'M1', name: '田中 太郎' }];
  const { cards, unknownNames } = cardsOf('タスク\tサイズ\t担当\nA\tＭ\t田中\u3000太郎', { members: people });
  expect([cards[0]?.draft.size, cards[0]?.sizeText, cards[0]?.draft.assigneeId, unknownNames]).toEqual(['M', undefined, 'M1', []]);
});
