// Ghi nhớ tạm (F15 R34–R36, ADR-043): một điều rút ra từ một session, chưa ai duyệt, không vào prompt của agent nào (R41). Khuôn một ghi
// nhớ, khoá `notes` mà bước `agent` trả về, và khuôn đó viết bằng JSON Schema để gửi provider. Lưu, cắt chữ, che khoá ở T-15-36.
import { z } from 'zod';
import type { JSONSchema } from './agent.ts';
import { PrUrlSchema } from './board/card.ts';
import { IdSchema, TimestampSchema } from './common.ts';
import { MemoryEntryIdSchema, MemoryEntryTypeSchema, MEMORY_ENTRY_LIMITS } from './memory.ts';
import { StepRunReasonSchema } from './session.ts';
import { schemaProperty, schemaTypeIs } from './workflow-fail-when.ts';
import { StepIdSchema } from './workflow.ts';

/** `perSession`: cộng mọi bước (R34). `title`, `text`: ký tự. `page`: một trang của `memory.notes`. `unfinished`: số lần tạo PR bài học làm dở trả về, `unfinishedDays`: nhắc trong chừng này ngày. `droppedDays`: ghi nhớ đã bỏ được giữ bao lâu (R35). */
export const MEMORY_NOTE_LIMITS = { perSession: 3, title: 80, text: 500, paths: 20, tags: 8, path: 500, tag: 100, page: 200, lessons: 100, merged: 20, unfinished: 20, unfinishedDays: 30, droppedDays: 30 } as const;

export const MEMORY_NOTE_OUTCOMES = ['success', 'failure'] as const;
export const MemoryNoteOutcomeSchema = z.enum(MEMORY_NOTE_OUTCOMES);
export type MemoryNoteOutcome = z.infer<typeof MemoryNoteOutcomeSchema>;

const text = z.string().max(MEMORY_NOTE_LIMITS.text);
const note = {
  outcome: MemoryNoteOutcomeSchema,
  title: z.string().trim().min(1).max(MEMORY_NOTE_LIMITS.title),
  what: text,
  why: text,
  next: text,
  paths: z.array(z.string().min(1).max(MEMORY_NOTE_LIMITS.path)).max(MEMORY_NOTE_LIMITS.paths),
  tags: z.array(z.string().trim().min(1).max(MEMORY_NOTE_LIMITS.tag)).max(MEMORY_NOTE_LIMITS.tags),
};
/** Phần người hay AI viết (R36). Ô `what`, `why`, `next` để trống được: thiếu thì chưa vào PR bài học, không chặn lưu (R38). */
export const MemoryNoteContentSchema = z.strictObject(note);
export type MemoryNoteContent = z.infer<typeof MemoryNoteContentSchema>;

/**
 * Ghi nhớ engine tự tạo khi session thất bại (R35): chỉ có mã và số đếm, không có chữ. Màn hình đổi mã thành câu, nên `title` và `what` của
 * ghi nhớ này trống cho tới khi có người sửa. `loops`: số lần đã quay lại bước trước.
 */
export const MemoryNoteStopSchema = z.strictObject({
  stepId: StepIdSchema.nullable(),
  reason: StepRunReasonSchema,
  loops: z.number().int().nonnegative(),
});
export type MemoryNoteStop = z.infer<typeof MemoryNoteStopSchema>;

/** Nguồn do engine điền (R36), AI hay người không gửi lên được. */
export const MemoryNoteSourceSchema = z.strictObject({
  sessionId: IdSchema.nullable(),
  stepId: StepIdSchema.nullable(),
  cardId: IdSchema.nullable(),
  commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable(),
  prUrl: PrUrlSchema.nullable(),
});
export type MemoryNoteSource = z.infer<typeof MemoryNoteSourceSchema>;

/** Phần của bài học mà người dùng sửa ở màn xem trước (R39); ô vắng = app gợi ý. `target`: mục đã có trong kho. */
export const MemoryLessonEditSchema = z.strictObject({
  id: MemoryEntryIdSchema.optional(),
  type: MemoryEntryTypeSchema.exclude(['moc']).optional(),
  summary: z.string().trim().min(1).max(MEMORY_ENTRY_LIMITS.summaryChars).regex(/^[^\r\n]*$/, 'single_line').optional(),
  target: z.strictObject({ action: z.enum(['update', 'supersede', 'deprecate']), id: MemoryEntryIdSchema }).optional(),
  /** Nguồn người chốt thêm: link PR hoặc đường dẫn trong repo. Chỉ là chữ, app không mở và không tải. */
  source: z.string().trim().min(1).max(500).regex(/^[^\r\n]*$/, 'single_line').optional(),
});
export type MemoryLessonEdit = z.infer<typeof MemoryLessonEditSchema>;

export const MEMORY_NOTE_ORIGINS = ['agent', 'engine', 'user'] as const;
export const MEMORY_NOTE_STATES = ['open', 'chosen', 'dropped'] as const;
/**
 * Vì sao ghi nhớ chưa lên trạm (R37). `queued`: đang chờ gửi; `station_old`: chờ trạm cập nhật. Ba mã của trạm: `limit_reached`, `too_old`, `refused`.
 * Từ `typed` trở đi là lý do app không tự gửi: người gõ hay đã sửa chữ; session không làm thẻ, thẻ không ở sprint nào, session sửa theo góp ý;
 * prompt của bước có memory, nội dung repo, kết quả bước khác, lỗi review hay lời người duyệt, file đính kèm; `disabled`: project
 * đã tắt ghi nhớ tạm trước lúc gửi; `unknown`: có từ bản app cũ.
 */
export const MEMORY_NOTE_HOLDS = [
  'queued', 'station_old', 'limit_reached', 'too_old', 'refused',
  'typed', 'edited', 'no_card', 'no_sprint', 'from_pr', 'memory', 'repo', 'output', 'feedback', 'attachments', 'disabled', 'unknown',
] as const;
export type MemoryNoteHold = (typeof MEMORY_NOTE_HOLDS)[number];
/** Một ghi nhớ trên máy này (`memory_notes`, 02 §10.1). `rev` tăng mỗi lần sửa chữ. `onStation`: đã gửi lên trạm. */
export const MemoryNoteSchema = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  origin: z.enum(MEMORY_NOTE_ORIGINS),
  state: z.enum(MEMORY_NOTE_STATES),
  rev: z.number().int().positive(),
  /** Có người đã sửa: lần chạy sau của bước không thay (R34). */
  edited: z.boolean(),
  content: z.strictObject({ ...note, title: z.string().max(MEMORY_NOTE_LIMITS.title) }),
  /** Chỉ ghi nhớ của engine. */
  stop: MemoryNoteStopSchema.nullable(),
  lesson: MemoryLessonEditSchema.nullable(),
  source: MemoryNoteSourceSchema,
  onStation: z.boolean(),
  /** Chỉ có khi project đã ghép với trạm, ghi nhớ chưa chốt và chưa lên trạm. */
  hold: z.enum(MEMORY_NOTE_HOLDS).optional(),
  createdAt: TimestampSchema,
  decidedAt: TimestampSchema.nullable(),
}).refine((n) => (n.origin === 'engine') === (n.stop !== null), { message: 'stop_engine_only', path: ['stop'] })
  .refine((n) => n.content.title.trim() !== '' || (n.stop !== null && !n.edited), { message: 'title_required', path: ['content', 'title'] });
export type MemoryNote = z.infer<typeof MemoryNoteSchema>;

// ───────────────────────── Khoá `notes` trong output của bước ─────────────────────────

const line = (description: string) => ({ type: 'string', description });
/**
 * Khoá `notes` mà `notes: true` thêm vào `output_schema`. Không đặt trần độ dài hay số mục trong khuôn: AI viết dài thì app cắt, viết dư thì
 * app bỏ (R34, R36), chứ không tính là trả sai khuôn và tốn thêm một lượt.
 */
export const MEMORY_NOTES_JSON_SCHEMA = {
  type: 'array',
  description: `What is worth remembering from this session, at most ${MEMORY_NOTE_LIMITS.perSession}. An empty list is fine.`,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['outcome', 'title', 'what', 'why', 'next', 'paths', 'tags'],
    properties: {
      outcome: { type: 'string', enum: MEMORY_NOTE_OUTCOMES, description: 'success: an approach that worked well. failure: something that went wrong' },
      title: line(`One line, at most ${MEMORY_NOTE_LIMITS.title} characters`),
      what: line(`What happened, at most ${MEMORY_NOTE_LIMITS.text} characters, no code`),
      why: line('Why it happened, same limit'),
      next: line('What to do next time, same limit'),
      paths: { type: 'array', items: { type: 'string' }, description: `Files it is about, from the repository root, at most ${MEMORY_NOTE_LIMITS.paths}` },
      tags: { type: 'array', items: { type: 'string' }, description: `At most ${MEMORY_NOTE_LIMITS.tags} short words` },
    },
  },
} as const;

const words = z.array(z.string()).nullish().transform((v) => v ?? []);
const maybe = z.string().nullish().transform((v) => v ?? '');
/** Một mục `notes` AI trả về, trước khi app làm sạch. Khoá thừa bị bỏ, kể cả "nguồn" AI tự ghi (AC-15-21). Độ dài không xét: app tự cắt (R36). */
export const MemoryAgentNoteSchema = z.object({ outcome: MemoryNoteOutcomeSchema, title: z.string(), what: z.string(), why: maybe, next: maybe, paths: words, tags: words });

/**
 * Khoá `notes` của khuôn tự viết: `none` = không có; `usable` = đọc được thành ghi nhớ (R34); `other` = có nhưng khác khuôn, app không lưu.
 * Bắt buộc `outcome`, `title`, `what`; các khoá còn lại bỏ được, khoá riêng thêm được.
 */
export function notesShape(schema: Record<string, unknown>): 'none' | 'usable' | 'other' {
  const list = schemaProperty(schema, 'notes');
  if (list === undefined) return 'none';
  const item = schemaTypeIs(list, 'array') ? (list as { items?: unknown }).items : undefined;
  if (!schemaTypeIs(item, 'object')) return 'other';
  const at = (key: string) => schemaProperty(item as Record<string, unknown>, key);
  const words = (v: unknown) => v === undefined || (schemaTypeIs(v, 'array') && schemaTypeIs((v as { items?: unknown }).items, 'string'));
  const levels = (at('outcome') as { enum?: unknown } | undefined)?.enum;
  const ok = schemaTypeIs(at('outcome'), 'string') && Array.isArray(levels) && levels.every((x) => (MEMORY_NOTE_OUTCOMES as readonly unknown[]).includes(x))
    && schemaTypeIs(at('title'), 'string') && schemaTypeIs(at('what'), 'string')
    && (['why', 'next'] as const).every((k) => at(k) === undefined || schemaTypeIs(at(k), 'string', 'null'))
    && words(at('paths')) && words(at('tags'));
  return ok ? 'usable' : 'other';
}

/** Bước có trả ghi nhớ mà app lưu được không, dù viết tắt `notes: true` hay tự viết khuôn (R34). */
export const stepTakesNotes = (w: { output_schema?: JSONSchema | undefined; notes?: boolean | undefined }): boolean =>
  w.notes === true || (w.output_schema !== undefined && notesShape(w.output_schema) === 'usable');

/** Khuôn thật sự gửi cho agent: `notes: true` thêm khoá `notes` khi khuôn tự viết chưa có (R34). undefined = bước trả lời tự do. */
export function stepOutputSchema(w: { output_schema?: JSONSchema | undefined; notes?: boolean | undefined }): JSONSchema | undefined {
  if (w.notes !== true || (w.output_schema && notesShape(w.output_schema) !== 'none')) return w.output_schema;
  const own = (w.output_schema ?? {}) as { properties?: Record<string, unknown>; required?: readonly string[] };
  return {
    type: 'object', additionalProperties: false, ...own,
    properties: { ...own.properties, notes: MEMORY_NOTES_JSON_SCHEMA }, required: [...(own.required ?? []), 'notes'],
  };
}
