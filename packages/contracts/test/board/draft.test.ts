// T-17-82: khuôn thẻ nháp, lệnh `board.drafts.*` và event khi tạo thẻ (F17 R42, R43, R45).
import { expect, it } from 'vitest';
import {
  BOARD_EVENT_PAYLOAD_SCHEMAS, DRAFT_LIMITS, DraftBlockSchema, draftDivider, ENGINE_COMMANDS, ENGINE_QUERIES, EVENT_PAYLOAD_MAX_BYTES, topicEventSchema,
} from '../../src/index.ts';

const id = (n: number): string => `01J${String(n).padStart(23, '0')}`;
const card = (over: object = {}): object => ({
  title: 'Xuất CSV', request: 'Thêm nút xuất CSV', criteria: ['Có nút'], size: 'S', sizeReason: 'Một màn', workflow: 'implement', from: 'src/orders.ts', ...over,
});
const block = (...cards: object[]): boolean => DraftBlockSchema.safeParse({ cards }).success;
const chat = { kind: 'chat', sessionId: id(5), stepRunId: id(6), turn: 3 };
const file = { kind: 'file', hash: 'a'.repeat(64) };

it('R43: mỗi thẻ có điều kiện xong, cỡ S hoặc M kèm lý do, dòng "Từ đâu"; không có người phụ trách hay sprint', () => {
  expect([block(card()), block(card({ size: 'M', after: [1] }))]).toEqual([true, true]);
  for (const bad of [{ criteria: [] }, { size: 'L' }, { size: null }, { sizeReason: ' ' }, { from: undefined }, { request: ' \n' }, { assigneeId: id(1) }, { sprint: 'S3' }, { after: [0] }]) {
    expect(block(card(bad)), JSON.stringify(bad)).toBe(false);
  }
});

it('R43: một khối có từ 1 tới 20 thẻ', () => {
  const many = (n: number): boolean => block(...Array.from({ length: n }, () => card()));
  expect([many(0), many(1), many(DRAFT_LIMITS.chat), many(DRAFT_LIMITS.chat + 1)]).toEqual([false, true, true, false]);
});

const draft = { title: 'Xuất CSV', request: '', criteria: [], workflow: 'implement', size: null, mode: 'agent', assigneeId: null };
const create = (over: object): boolean => ENGINE_COMMANDS['board.drafts.create'].input.safeParse({ projectId: id(2), source: chat, confirmed: true, cards: [{ index: 0, draft }], ...over }).success;

it('R45, INV-10: tạo thẻ phải có xác nhận, thẻ theo đúng thứ tự và không lặp; chat tối đa 20 thẻ, file tối đa 200', () => {
  const at = (...n: number[]): object[] => n.map((index) => ({ index, draft }));
  expect([create({}), create({ cards: at(0, 2, 19) }), create({ source: file, cards: at(199) })]).toEqual([true, true, true]);
  expect([
    create({ confirmed: false }), create({ cards: [] }), create({ cards: at(2, 1) }), create({ cards: at(1, 1) }), create({ cards: at(20) }), create({ source: file, cards: at(200) }),
  ]).toEqual([false, false, false, false, false, false]);
});

it('R45: kết quả nói thẻ nháp nào đã thành thẻ nào, và dừng vì thẻ nào trùng tiêu đề', () => {
  const send = {
    state: 'stopped', reason: 'draft_same_title',
    items: [{ index: 0, step: 'created', cardId: id(7), number: 21 }, { index: 1, step: 'waiting', same: [id(8)] }, { index: 2, step: 'waiting' }],
  };
  expect(ENGINE_QUERIES['board.drafts.get'].output.parse({ send })).toEqual({ send });
  expect(ENGINE_QUERIES['board.drafts.get'].output.safeParse({ send: { ...send, items: [{ index: 0, step: 'created' }] } }).success).toBe(false);
  expect(topicEventSchema('board').safeParse({ type: 'drafts', projectId: id(2), source: chat }).success).toBe(true);
});

it('plan §12.2: event trước khi gửi 200 thẻ vẫn vừa trần một event, và không chở nội dung thẻ', () => {
  const sent = { projectId: id(2), source: file, items: Array.from({ length: DRAFT_LIMITS.file }, (_, i) => [i, id(i)]) };
  expect(BOARD_EVENT_PAYLOAD_SCHEMAS.board_drafts_sent.safeParse(sent).success).toBe(true);
  // Toàn chữ ASCII nên số ký tự bằng số byte.
  expect(JSON.stringify(sent).length).toBeLessThan(EVENT_PAYLOAD_MAX_BYTES);
});

it('F04 R11: dòng ngăn nằm trên một dòng và mang độ dài hai phần', () => {
  expect(draftDivider(12, 8000)).toBe('<!-- aidev:draft-cards/1 12 8000 -->');
});
