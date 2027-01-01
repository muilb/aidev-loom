// T-15-33: khuôn một ghi nhớ, khoá `notes` và khai báo lệnh, query, event (F15 R34–R39, §6; AC-15-23 phần khuôn).
import { describe, expect, it } from 'vitest';
import {
  apiKind, checkStrictJsonSchema, DOMAIN_EVENT_TYPES, domainEventPayloadSchema, ENGINE_COMMANDS, ENGINE_QUERIES, MEMORY_NOTE_LIMITS, MemoryNoteContentSchema, MemoryNoteSchema, notesShape,
  stepOutputSchema, strictJsonSchemaToZod, type CommandName,
} from '../src/index.ts';

const ID = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const ID2 = '01HZZZZZZZZZZZZZZZZZZZZZZY';
const HASH = 'a'.repeat(64);
const content = { outcome: 'failure', title: 'Hai tab cùng refresh', what: 'một tab mất phiên', why: 'gọi thẳng endpoint', next: 'qua TokenService', paths: ['src/auth/token.ts'], tags: ['auth'] };
const ok = (name: CommandName, input: unknown) => ENGINE_COMMANDS[name].input.safeParse(input).success;
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' };
const ITEM = { outcome: { type: 'string', enum: ['success', 'failure'] }, title: str, what: str };
const notes = (item: Record<string, unknown>) => object({ notes: { type: 'array', items: object(item) } });

describe('một ghi nhớ (R36)', () => {
  it('ô why, next để trống được; quá dài, quá số mục hay khoá lạ thì báo', () => {
    const ok = (over: object) => MemoryNoteContentSchema.safeParse({ ...content, ...over }).success;
    expect([ok({}), ok({ why: '', next: '' })]).toEqual([true, true]);
    expect([ok({ title: ' ' }), ok({ title: 'x'.repeat(81) }), ok({ what: 'x'.repeat(501) }), ok({ outcome: 'ok' }), ok({ sessionId: ID })]).toEqual([false, false, false, false, false]);
    expect([ok({ paths: Array(21).fill('a') }), ok({ tags: Array(9).fill('a') })]).toEqual([false, false]);
  });

  it('ghi nhớ của engine chỉ có mã và số đếm; có người sửa rồi thì phải có tiêu đề', () => {
    const view = {
      id: ID, projectId: ID, origin: 'engine', state: 'open', rev: 1, edited: false, lesson: null, onStation: false, createdAt: 1, decidedAt: null,
      content: { ...content, title: '', what: '', why: '', next: '', paths: [], tags: [] }, stop: { stepId: 'test', reason: 'step_failed', loops: 3 },
      source: { sessionId: ID, stepId: 'test', cardId: null, commit: null, prUrl: null },
    };
    const ok = (over: object) => MemoryNoteSchema.safeParse({ ...view, ...over }).success;
    expect([ok({}), ok({ content, edited: true, rev: 2 })]).toEqual([true, true]);
    expect([ok({ edited: true }), ok({ stop: null }), ok({ origin: 'agent' }), ok({ origin: 'agent', stop: null })]).toEqual([false, false, false, false]);
    expect(ok({ origin: 'agent', stop: null, content })).toBe(true);
  });
});

describe('khoá notes trong khuôn trả lời của bước (R34)', () => {
  it('notes: true không có khuôn → khuôn chỉ có notes; có khuôn → thêm vào, khoá cũ giữ nguyên', () => {
    const own = object({ verdict: str });
    expect(stepOutputSchema({})).toBeUndefined();
    expect(stepOutputSchema({ output_schema: own })).toBe(own);
    expect(stepOutputSchema({ output_schema: own, notes: false })).toBe(own);
    for (const [schema, required] of [[stepOutputSchema({ notes: true }), ['notes']], [stepOutputSchema({ output_schema: own, notes: true }), ['verdict', 'notes']]] as const) {
      expect(checkStrictJsonSchema(schema)).toEqual([]);
      expect(schema?.['required']).toEqual(required);
      expect(notesShape(schema ?? {})).toBe('usable');
    }
    expect(own.required).toEqual(['verdict']);
  });

  it('khuôn tự viết đã có notes đúng dạng → dùng đúng khuôn đó', () => {
    const own = notes({ ...ITEM, muc_do: str });
    expect(stepOutputSchema({ output_schema: own, notes: true })).toBe(own);
  });

  it('AI viết dài hay dư thì vẫn đúng khuôn, không tốn thêm lượt', () => {
    const check = strictJsonSchemaToZod(stepOutputSchema({ notes: true }));
    const long = { ...content, title: 'x'.repeat(200), what: 'x'.repeat(2000) };
    expect(check.safeParse({ notes: Array(MEMORY_NOTE_LIMITS.perSession + 2).fill(long) }).success).toBe(true);
    expect(check.safeParse({ notes: [] }).success).toBe(true);
    expect(check.safeParse({ notes: [{ ...content, outcome: 'tot' }] }).success).toBe(false);
  });

  it.each<[string, Record<string, unknown>, ReturnType<typeof notesShape>]>([
    ['không có notes', object({ verdict: str }), 'none'],
    ['đủ khoá bắt buộc', notes(ITEM), 'usable'],
    ['ô cho phép null', notes({ ...ITEM, why: { type: ['string', 'null'] }, next: str, paths: { type: 'array', items: str } }), 'usable'],
    ['là chuỗi', object({ notes: str }), 'other'],
    ['mảng chuỗi', object({ notes: { type: 'array', items: str } }), 'other'],
    ['thiếu what', notes({ outcome: ITEM.outcome, title: str }), 'other'],
    ['outcome đặt tên khác', notes({ ...ITEM, outcome: { type: 'string', enum: ['tot', 'xau'] } }), 'other'],
    ['outcome là chữ tự do', notes({ ...ITEM, outcome: str }), 'other'],
    ['paths là chuỗi', notes({ ...ITEM, paths: str }), 'other'],
  ])('%s → %s', (_n, schema, shape) => {
    expect(checkStrictJsonSchema(schema)).toEqual([]);
    expect(notesShape(schema)).toBe(shape);
  });
});

describe('lệnh, query và event (§6)', () => {
  it('đủ tên của §6', () => {
    for (const c of ['memory.note.save', 'memory.note.drop', 'memory.note.restore', 'memory.note.toStation', 'memory.lessons.preview', 'memory.lessons.createPr', 'memory.lessons.group', 'memory.lessons.groupStop']) expect(apiKind(c), c).toBe('command');
    expect(apiKind('memory.notes')).toBe('query');
    expect(ENGINE_QUERIES['memory.notes'].input.parse({ projectId: ID })).toEqual({ projectId: ID, limit: 100 });
  });

  it('lưu: thêm mới, hoặc sửa kèm số bản đang thấy; nguồn không gửi lên được', () => {
    const p = { projectId: ID, content };
    expect([ok('memory.note.save', p), ok('memory.note.save', { ...p, sessionId: ID }), ok('memory.note.save', { ...p, noteId: ID, rev: 2, lesson: { summary: 'Luôn gọi qua TokenService' } })]).toEqual([true, true, true]);
    expect([ok('memory.note.save', { ...p, lesson: { source: 'docs/auth.md' } }), ok('memory.note.save', { ...p, lesson: null })]).toEqual([true, false]);
    expect([ok('memory.note.save', { ...p, noteId: ID }), ok('memory.note.save', { ...p, noteId: ID, rev: 1, sessionId: ID }), ok('memory.note.save', { ...p, source: {} })]).toEqual([false, false, false]);
  });

  it('bài học: một ghi nhớ chỉ nằm ở một bài; tạo PR chỉ gửi mã và mã băm, không gửi nội dung', () => {
    const preview = (lessons: object[]) => ok('memory.lessons.preview', { projectId: ID, lessons });
    expect([preview([{ noteId: ID }]), preview([{ noteId: ID, merged: [ID2], edit: { type: 'howto' } }])]).toEqual([true, true]);
    expect([preview([]), preview([{ noteId: ID }, { noteId: ID }]), preview([{ noteId: ID, merged: [ID] }]), preview([{ noteId: ID, edit: { type: 'moc' } }])]).toEqual([false, false, false, false]);
    const pr = { projectId: ID, batchId: ID, contentHash: HASH };
    expect([ok('memory.lessons.createPr', pr), ok('memory.lessons.createPr', { ...pr, files: [] })]).toEqual([true, false]);
  });

  it('bản xem trước: có lần xem thì có mã băm và file, chỉ file trong kho memory', () => {
    const { output } = ENGINE_COMMANDS['memory.lessons.preview'];
    const file = { path: '.aidev/memory/auth.md', change: 'added', text: 'x', noteIds: [ID], hidden: false };
    const view = { batchId: ID, baseSha: 'b'.repeat(40), contentHash: HASH, files: [file], problems: [] };
    const none = { ...view, batchId: null, contentHash: null, files: [], problems: [{ noteId: ID, code: 'body_too_large', bytes: 4500 }] };
    expect([view, none].map((v) => output.safeParse(v).success)).toEqual([true, true]);
    expect([{ ...view, files: [] }, { ...view, contentHash: null }, { ...view, files: [{ ...file, path: '.aidev/memory/../x.md' }] }].map((v) => output.safeParse(v).success)).toEqual([false, false, false]);
    const at = (path: string) => output.safeParse({ ...view, files: [{ ...file, path }] }).success;
    expect(['auth/luat.md', 'a/b/Luat cu.md'].map((p) => at(`.aidev/memory/${p}`))).toEqual([true, true]);
    expect(['auth/../../x.md', './x.md', 'a\\..\\x.md', '/x.md', 'x.txt', 'a\nb.md'].map((p) => at(`.aidev/memory/${p}`))).toEqual([false, false, false, false, false, false]);
    // 100 bài học thay 100 mục cũ, thêm trang mục lục.
    expect(output.safeParse({ ...view, files: Array.from({ length: 201 }, (_, i) => ({ ...file, path: `.aidev/memory/m${i}.md` })), cuts: [{ noteId: ID, field: 'tags', count: 1 }] }).success).toBe(true);
  });

  it('event chỉ có mã và số đếm; hai event của cách cũ không còn', () => {
    const valid = (type: string, payload: unknown) => domainEventPayloadSchema(type as Parameters<typeof domainEventPayloadSchema>[0])?.safeParse(payload).success;
    expect([valid('memory_noted', { count: 2, by: 'agent', sawLessons: true }), valid('memory_lessons_chosen', { chosen: 1, dropped: 2 }), valid('memory_committed', { sha: 'c'.repeat(40), entryIds: ['auth'], batchId: ID })]).toEqual([true, true, true]);
    expect([valid('memory_noted', { count: 1, by: 'agent', title: 'x' }), valid('memory_lessons_chosen', { chosen: 1, dropped: 0, titles: ['x'] })]).toEqual([false, false]);
    expect(DOMAIN_EVENT_TYPES.filter((t) => t.startsWith('memory_'))).toEqual(['memory_noted', 'memory_lessons_chosen', 'memory_committed', 'memory_consolidate_skipped']);
  });
});
