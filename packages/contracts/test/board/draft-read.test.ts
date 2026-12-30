// T-17-83: đọc khối thẻ nháp (F17 R43, AC-17-54).
import { expect, it } from 'vitest';
import { DRAFT_LIMITS, readDraftBlock } from '../../src/index.ts';

const card = (over: object = {}): object => ({
  title: 'Xuất CSV', request: 'Thêm nút', criteria: ['Có nút'], size: 'S', sizeReason: 'Một màn', workflow: 'implement', from: 'src/a.ts', ...over,
});
const fence = (json: unknown): string => `\`\`\`aidev-cards\n${JSON.stringify(json, null, 2)}\n\`\`\``;
const cards = (...list: unknown[]): string => `Đây là danh sách:\n\n${fence({ cards: list })}\n\nBạn xem nhé.`;

it('R43: đọc được khối giữa câu trả lời, kể cả xuống dòng kiểu Windows; không có khối thì thôi', () => {
  expect(readDraftBlock(cards(card(), card({ after: [1] })))).toMatchObject({ state: 'ready', cards: [{ title: 'Xuất CSV', after: [] }, { after: [1] }] });
  expect(readDraftBlock(cards(card()).replaceAll('\n', '\r\n')).state).toBe('ready');
  for (const text of ['', 'Chưa có gì', '```json\n{"cards":[]}\n```']) expect(readDraftBlock(text)).toEqual({ state: 'none' });
});

it('AC-17-54: khối viết dở, quá 20 thẻ, rỗng, hai khối, không phải JSON → hỏng cả khối và nói rõ vì sao', () => {
  const whole = cards(card());
  const why = (text: string): unknown => readDraftBlock(text);
  expect(why(whole.slice(0, whole.lastIndexOf('```')))).toEqual({ state: 'broken', problems: [{ reason: 'unclosed' }] });
  expect(why(cards(...Array.from({ length: DRAFT_LIMITS.chat + 1 }, () => card())))).toEqual({ state: 'broken', problems: [{ reason: 'too_many', count: 21 }] });
  expect(why(cards())).toEqual({ state: 'broken', problems: [{ reason: 'empty' }] });
  expect(why(`${whole}\n${whole}`)).toEqual({ state: 'broken', problems: [{ reason: 'several' }] });
  expect(why('```aidev-cards\n{"cards": [\n```')).toEqual({ state: 'broken', problems: [{ reason: 'not_json' }] });
  expect(why(fence([card()]))).toEqual({ state: 'broken', problems: [{ reason: 'not_list' }] });
});

it('AC-17-54: thẻ sai khuôn → nêu đúng thẻ, đúng trường, và không trả về các thẻ còn lại', () => {
  const text = cards(card(), card({ size: 'L', assigneeId: 'x' }), card({ after: [3] }), card({ title: undefined }), 'chữ');
  expect(readDraftBlock(text)).toEqual({
    state: 'broken',
    problems: [
      { reason: 'card', card: 2, field: 'size' }, { reason: 'card', card: 2, field: 'assigneeId' }, { reason: 'card', card: 3, field: 'after' },
      { reason: 'card', card: 4, field: 'title' }, { reason: 'card', card: 5, field: '' },
    ],
  });
});

it('AC-17-55: thẻ quá dài hay thiếu điều kiện xong vẫn đọc được để người dùng sửa', () => {
  expect(readDraftBlock(cards(card({ request: 'a'.repeat(30_000), title: 'b'.repeat(300), criteria: [] }))).state).toBe('ready');
});

it('R43: khối nằm trong một khối mã khác chỉ là ví dụ; dấu huyền trong nội dung thẻ không đóng khối', () => {
  expect(readDraftBlock(`\`\`\`\`markdown\n${fence({ cards: [card()] })}\n\`\`\`\``)).toEqual({ state: 'none' });
  expect(readDraftBlock(cards(card({ request: 'Chạy:\n```\npnpm test\n```\nrồi xem' })))).toMatchObject({ state: 'ready', cards: [{ request: 'Chạy:\n```\npnpm test\n```\nrồi xem' }] });
});
