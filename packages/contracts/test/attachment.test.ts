// Khai báo ảnh và file đính kèm (F18 §6, ADR-032; T-18-02).
import { describe, expect, it } from 'vitest';
import {
  apiEndpoint, apiKind, ATTACHMENT_LIMITS, ATTACHMENTS_PER_INPUT, attachmentLimitProblem, AttachmentRefSchema, AttachmentSchema, domainEventPayloadSchema,
  imageTokens, InputSubmitSchema, ModelInfoSchema, SessionCreateInputSchema, TranscriptItemSchema,
} from '../src/index.ts';

const id = (n: number) => `01JF${String(n).padStart(22, '0')}`;
const L = ATTACHMENT_LIMITS;
const image = { id: id(1), kind: 'image', name: 'man-hinh.png', bytes: 10, mediaType: 'image/png', width: 1920, height: 1080 };
const text = { id: id(2), kind: 'text', name: 'ghi chú (1).txt', bytes: 3, mediaType: 'text/plain', chars: 3, masked: 1, encoding: 'shift_jis' };
const ok = (name: string, side: 'input' | 'output', v: unknown) => apiEndpoint(name)?.[side].safeParse(v).success;

describe('một đính kèm', () => {
  it('R6: ảnh engine giữ chỉ là PNG, JPEG trong trần cạnh; chữ kèm số chỗ đã che và bảng mã', () => {
    const good = (v: object) => AttachmentSchema.safeParse(v).success;
    expect([image, text].map(good)).toEqual([true, true]);
    expect([{ ...image, mediaType: 'image/svg+xml' }, { ...image, mediaType: 'image/webp' }, { ...image, width: L.imageEdge + 1 }, { ...image, chars: 3 }, { ...text, masked: undefined }].map(good)).toEqual(Array(5).fill(false));
  });

  it('tên là tên file, không phải đường dẫn, không có ký tự điều khiển', () => {
    const named = (name: string) => AttachmentSchema.safeParse({ ...image, name }).success;
    expect(['ảnh.png', '図1.png', 'a'.repeat(255)].map(named)).toEqual([true, true, true]);
    expect(['', 'a/b.png', 'C:\\a.png', 'a\nb.png', 'a\u0000.png', 'a'.repeat(256)].map(named)).toEqual(Array(6).fill(false));
  });
});

describe('attachment.* (INV-10)', () => {
  it('tên lệnh và query', () => {
    expect(['attachment.add', 'attachment.copy', 'attachment.remove', 'attachment.get'].map(apiKind)).toEqual(['command', 'command', 'command', 'query']);
  });

  it('nhận byte thô, cả khi byte thuộc bối cảnh JS khác; quá trần, không phải byte hay có trường lạ thì không', () => {
    const add = (v: object) => ok('attachment.add', 'input', { name: 'a.txt', data: new Uint8Array(3), ...v });
    const foreign = Object.create(null, { [Symbol.toStringTag]: { value: 'Uint8Array' }, byteLength: { value: 3 } }) as object;
    expect([add({}), add({ encoding: 'utf-16le' }), add({ data: foreign })]).toEqual([true, true, true]);
    expect([add({ data: [1, 2] }), add({ data: 'abc' }), add({ data: new Uint8Array(L.textBytes + 1) }), add({ encoding: 'latin1' }), add({ path: 'C:\\a' })]).toEqual(Array(5).fill(false));
  });

  it('attachment.get trả ảnh hoặc chữ đã che', () => {
    expect(ok('attachment.get', 'output', { kind: 'image', attachment: image, data: new Uint8Array(3) })).toBe(true);
    expect(ok('attachment.get', 'output', { kind: 'text', attachment: text, text: 'abc' })).toBe(true);
    expect(ok('attachment.get', 'output', { kind: 'image', attachment: image, data: new Uint8Array(L.imageBytes + 1) })).toBe(false);
    expect(ok('attachment.get', 'output', { kind: 'text', attachment: text, data: new Uint8Array(3) })).toBe(false);
  });
});

it('session.create và tin chat nhận mã bản nháp: không trùng, không rỗng, không quá trần; dạng approval thì không', () => {
  const create = (attachments: string[]) => SessionCreateInputSchema.safeParse({ workflowId: 'chat', attachments }).success;
  const many = (n: number) => Array.from({ length: n }, (_, i) => id(i));
  expect([create(many(1)), create(many(ATTACHMENTS_PER_INPUT))]).toEqual([true, true]);
  expect([create([]), create([id(1), id(1)]), create(many(ATTACHMENTS_PER_INPUT + 1))]).toEqual([false, false, false]);
  expect(InputSubmitSchema.safeParse({ sessionId: id(9), text: 'xem ảnh', attachments: [id(1)] }).success).toBe(true);
  expect(InputSubmitSchema.safeParse({ approvalId: id(9), values: {}, attachments: [id(1)] }).success).toBe(false);
});

it('AC-18-17, R22: mục "Bạn" và mục mở lượt mang mã, tên, loại, cỡ, trạng thái; không có chỗ cho nội dung; bản cũ vẫn đọc được', () => {
  const ref = { id: id(1), kind: 'image', name: 'a.png', bytes: 9, state: 'kept' };
  const item = (v: object) => TranscriptItemSchema.safeParse(v).success;
  expect([item({ type: 'user', text: 'a' }), item({ type: 'user', text: 'a', attachments: [ref] })]).toEqual([true, true]);
  expect(item({ type: 'turn', agent: { provider: 'claude', model: 'm' }, unseen: [{ ...ref, state: 'cleaned' }] })).toBe(true);
  expect(AttachmentRefSchema.safeParse({ ...ref, text: 'nội dung' }).success).toBe(false);
});

it('AC-18-17, R23: attachments_sent có cỡ và mã băm, không có tên file; data_cleanup ghi được loại đính kèm', () => {
  const sent = (item: object) => domainEventPayloadSchema('attachments_sent')?.safeParse({ stepRunId: id(1), provider: 'codex', model: 'm', items: [{ kind: 'text', bytes: 3, hash: 'a'.repeat(64), ...item }] }).success;
  expect([sent({}), sent({ name: 'khach-hang.txt' }), sent({ hash: 'x' })]).toEqual([true, false, false]);
  expect(domainEventPayloadSchema('data_cleanup')?.safeParse({ kind: 'attachments', items: 1, bytes: 2 }).success).toBe(true);
});

it('AC-18-06, R7: báo đúng trần bị vượt, kèm mức và số thật; đúng bằng trần thì qua', () => {
  const img = (n: number) => Array.from({ length: n }, () => ({ kind: 'image' as const }));
  const txt = (chars: number, n = 1) => Array.from({ length: n }, () => ({ kind: 'text' as const, chars }));
  expect([attachmentLimitProblem([...img(5), ...txt(12_000, 5)], 'message', 15), attachmentLimitProblem(txt(120_000), 'request'), attachmentLimitProblem([], 'message', 99)]).toEqual([null, null, null]);
  expect(attachmentLimitProblem(img(6), 'message')).toEqual({ reason: 'too_many_images', limit: 5, actual: 6 });
  expect(attachmentLimitProblem(txt(1, 6), 'request')).toEqual({ reason: 'too_many_texts', limit: 5, actual: 6 });
  expect(attachmentLimitProblem(img(1), 'message', 20)).toEqual({ reason: 'too_many_session_images', limit: 20, actual: 21 });
  expect(attachmentLimitProblem(txt(1), 'message', 20)).toBeNull();
  expect(attachmentLimitProblem(txt(30_001, 2), 'message')).toEqual({ reason: 'too_much_text', limit: 60_000, actual: 60_002 });
});

it('F10 R19: file của PR không tính vào 5 file chữ, chữ của nó vẫn tính vào tổng; chỉ file chữ mới mang dấu này', () => {
  const txt = (chars: number, n = 1) => Array.from({ length: n }, () => ({ kind: 'text' as const, chars }));
  const fromPr = (chars: number) => ({ kind: 'text' as const, chars, origin: 'pr' as const });
  expect(attachmentLimitProblem([...txt(10, 5), fromPr(10)], 'request')).toBeNull();
  expect(attachmentLimitProblem([...txt(10, 6), fromPr(10)], 'request')).toEqual({ reason: 'too_many_texts', limit: 5, actual: 6 });
  expect(attachmentLimitProblem([...txt(20_000, 5), fromPr(20_001)], 'request')).toEqual({ reason: 'too_much_text', limit: 120_000, actual: 120_001 });
  const good = (v: object) => AttachmentSchema.safeParse(v).success;
  expect([good({ ...text, origin: 'pr' }), good({ ...text, origin: 'user' }), good({ ...image, origin: 'pr' })]).toEqual([true, false, false]);
  // Dấu chỉ ở bản nháp engine giữ: đính kèm đã gửi và lệnh của cửa sổ không mang được.
  expect(AttachmentRefSchema.safeParse({ id: id(2), kind: 'text', name: 'a.txt', bytes: 3, state: 'kept', origin: 'pr' }).success).toBe(false);
});

it('R10, R11: năng lực ảnh của model là tuỳ chọn; token ảnh theo ô 28 px, thu về cạnh dài rồi cắt ở trần', () => {
  const model = (cap: object) => ModelInfoSchema.safeParse({ id: 'm', family: 'f', costTier: 'low', capabilities: { structuredOutput: true, effort: [], ...cap } }).success;
  const rule = { patch: 28, maxEdge: 2576, maxTokens: 4784 };
  expect([model({}), model({ image: false }), model({ image: true, imageTokens: rule }), model({ image: 'có' })]).toEqual([true, true, true, false]);
  expect([imageTokens(rule, 1920, 1080), imageTokens(rule, 28, 28), imageTokens(rule, 29, 1), imageTokens(rule, 3840, 2160)]).toEqual([69 * 39, 1, 2, 4784]);
  expect(imageTokens({ ...rule, maxEdge: 1568, maxTokens: 9999 }, 3136, 1568)).toBe(56 * 28);
});
