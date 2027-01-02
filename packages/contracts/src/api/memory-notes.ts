// Lệnh và query của ghi nhớ tạm và bài học (F15 §6, R34–R41, ADR-043). Chỉ khai báo: engine nhận lệnh ở T-15-36, T-15-37, T-15-40, T-17-100;
// trước đó router trả `unsupported`. Ghi nhớ trên trạm đi qua `board.*`; `sprintId` ở đây nghĩa là lấy ghi nhớ của sprint đó trên trạm.
import { z } from 'zod';
import { AgentRefSchema } from '../agent.ts';
import { PrUrlSchema } from '../board/card.ts';
import { CursorSchema, IdSchema, limitSchema, pageSchema, TimestampSchema } from '../common.ts';
import { MEMORY_NOTE_LIMITS, MEMORY_NOTE_STATES, MemoryLessonEditSchema, MemoryNoteContentSchema, MemoryNoteSchema } from '../memory-notes.ts';
import { PR_FALLBACK_REASONS } from '../workspace.ts';
import { endpoint } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ref = { projectId: IdSchema, noteId: IdSchema };
const rev = z.number().int().positive();
const noteIds = (min: number, max: number) => z.array(IdSchema).min(min).max(max).refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate_note' });
const NoteOutputSchema = z.strictObject({ note: MemoryNoteSchema });

export const MemoryNotesInputSchema = z.strictObject({
  projectId: IdSchema,
  sessionId: IdSchema.optional(),
  state: z.enum(MEMORY_NOTE_STATES).optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(MEMORY_NOTE_LIMITS.page, 100),
});

/**
 * Thêm hoặc sửa một ghi nhớ. Thêm: `sessionId` hoặc `cardId` cho biết nó nói về việc nào (R35), vắng cả hai cũng được. Sửa: `noteId` kèm `rev`
 * đang thấy; đã có bản mới hơn → `conflict`. `lesson` vắng = giữ nguyên, null = bỏ; lúc thêm
 * thì để ghi luôn nguồn người dùng gõ (T-15-43).
 */
export const MemoryNoteSaveInputSchema = z.union([
  z.strictObject({ projectId: IdSchema, sessionId: IdSchema.optional(), cardId: IdSchema.optional(), content: MemoryNoteContentSchema, lesson: MemoryLessonEditSchema.optional() }),
  z.strictObject({ ...ref, rev, content: MemoryNoteContentSchema, lesson: MemoryLessonEditSchema.nullable().optional() }),
]);

/** Một bài học: ghi nhớ gốc, các ghi nhớ gộp vào nó, và phần sửa ở màn xem trước (R38, R39). */
export const MemoryLessonSchema = z.strictObject({ noteId: IdSchema, merged: noteIds(1, MEMORY_NOTE_LIMITS.merged).optional(), edit: MemoryLessonEditSchema.optional() });
export type MemoryLesson = z.infer<typeof MemoryLessonSchema>;

const LessonsPreviewInputSchema = z.strictObject({
  projectId: IdSchema,
  sprintId: IdSchema.optional(),
  lessons: z.array(MemoryLessonSchema).min(1).max(MEMORY_NOTE_LIMITS.lessons),
}).refine(({ lessons }) => {
  const ids = lessons.flatMap((l) => [l.noteId, ...(l.merged ?? [])]);
  return new Set(ids).size === ids.length;
}, { message: 'duplicate_note', path: ['lessons'] });

/** Vì sao một bài học chưa vào bản xem trước: thiếu ô, chưa có nguồn nào, nguồn gõ thêm không phải link PR hay đường dẫn trong repo, thân quá 2 KB (`bytes`: cỡ hiện tại), mục đích không còn trong kho hay bị hai bài học cùng đổi, `id` trùng hay sai dạng, còn chữ giống khoá, file dựng ra app không đọc được, hoặc ghi nhớ đã lên trạm nên chọn ở sprint (`on_station`, kể cả khi chỉ một ghi nhớ gộp vào đã lên). */
export const MEMORY_LESSON_PROBLEMS = ['missing_title', 'missing_what', 'missing_why', 'missing_next', 'missing_summary', 'missing_source', 'bad_source', 'body_too_large', 'target_missing', 'target_conflict', 'id_taken', 'bad_id', 'secret', 'invalid', 'on_station'] as const;

/** Trần số file của một bản xem trước: 100 bài học thay 100 mục cũ, còn lại là các trang mục lục. Bằng trần `entryIds` của event `memory_committed`. */
const LESSON_FILES = 500;
/** File trong kho, kể cả trong thư mục con; không có đoạn `.`, `..` hay `\`. */
const LESSON_PATH = /^\.aidev\/memory\/(?!\.\.?\/)(?:[^/\\\p{Cc}]+\/(?!\.\.?\/))*[^/\\\p{Cc}]+\.md$/u;

/**
 * Bản xem trước (R39): đúng chữ sẽ ghi vào từng file, kể cả trang mục lục (`noteIds` rỗng). `batchId` null = không bài học nào dựng được.
 * `hidden`: file có ký tự không nhìn thấy; bỏ chọn bài học đó thì gọi lại với danh sách mới, vì trang mục lục và mã băm đổi theo.
 */
export const MemoryLessonsPreviewOutputSchema = z.strictObject({
  batchId: IdSchema.nullable(),
  baseSha: CommitShaSchema,
  contentHash: hex64.nullable(),
  files: z.array(z.strictObject({
    path: z.string().max(500).regex(LESSON_PATH),
    change: z.enum(['added', 'modified']),
    text: z.string(),
    noteIds: z.array(IdSchema).max(MEMORY_NOTE_LIMITS.merged + 1),
    hidden: z.boolean(),
  })).max(LESSON_FILES),
  problems: z.array(z.strictObject({ noteId: IdSchema, code: z.enum(MEMORY_LESSON_PROBLEMS), bytes: z.number().int().positive().optional() })).max(MEMORY_LESSON_PROBLEMS.length * MEMORY_NOTE_LIMITS.lessons),
  /** Cập nhật một mục đã đầy: bỏ bao nhiêu giá trị cũ của ô nào. Bài học vẫn có trong bản xem trước. */
  cuts: z.array(z.strictObject({ noteId: IdSchema, field: z.enum(['tags', 'paths', 'sources']), count: z.number().int().positive() })).max(3 * MEMORY_NOTE_LIMITS.lessons).optional(),
}).refine((o) => (o.batchId === null) === (o.contentHash === null) && (o.batchId === null) === (o.files.length === 0), { message: 'batch_without_files', path: ['batchId'] });

/**
 * `prUrl` null = không có remote hay chưa tạo được PR: commit vẫn ở `branch` (R39). Đã đẩy mà chưa có PR: `compareUrl` là trang mở PR của host,
 * `fallbackReason` là lý do lệnh tạo PR không ra link (F10 R6c, R6d). Gọi lại với cùng `batchId` thì làm tiếp phần còn thiếu, không tạo commit mới.
 */
export const MemoryLessonsPrOutputSchema = z.strictObject({
  branch: z.string().min(1).max(250), commitSha: CommitShaSchema, prUrl: PrUrlSchema.nullable(),
  compareUrl: PrUrlSchema.optional(), fallbackReason: z.enum(PR_FALLBACK_REASONS).optional(),
});

/**
 * Các lần tạo PR bài học đã có commit mà chưa có link PR, mới nhất trước (R39). Làm tiếp bằng `memory.lessons.createPr` với đúng `batchId` và
 * `contentHash` này. `step`: bước còn lại. Project không có remote thì commit là kết quả cuối nên không có ở đây.
 */
export const MemoryLessonsUnfinishedOutputSchema = z.strictObject({
  items: z.array(z.strictObject({
    batchId: IdSchema, contentHash: hex64, sprintId: IdSchema.nullable(), branch: z.string().min(1).max(250), commitSha: CommitShaSchema,
    step: z.enum(['push', 'pr']), noteIds: z.array(IdSchema).min(1), decidedAt: TimestampSchema,
  })).max(MEMORY_NOTE_LIMITS.unfinished),
});

/** "Nhờ AI gom nhóm" (R38, R41): mỗi nhóm là các ghi nhớ trùng nhau và chữ gộp gợi ý. Không đổi ghi nhớ nào. */
export const MemoryLessonsGroupOutputSchema = z.strictObject({
  groups: z.array(z.strictObject({ noteIds: noteIds(2, MEMORY_NOTE_LIMITS.merged + 1), content: MemoryNoteContentSchema })).max(MEMORY_NOTE_LIMITS.lessons),
  /** AI đã trả lời. */
  agent: AgentRefSchema.pick({ provider: true, model: true }),
});
/**
 * `agent`: AI mà màn hình đã nói với người dùng (`agents.resolve`, vai trò `assistant`). Lúc chạy mà thành AI khác thì không gửi gì, trả
 * `conflict`. Chỉ gửi loại, tiêu đề và ba ô chữ của từng ghi nhớ.
 */
const LessonsGroupInputSchema = z.strictObject({
  projectId: IdSchema, sprintId: IdSchema.optional(), noteIds: noteIds(2, MEMORY_NOTE_LIMITS.lessons), agent: AgentRefSchema.pick({ provider: true, model: true }),
});

export const memoryNoteQueries = {
  'memory.notes': endpoint(MemoryNotesInputSchema, pageSchema(MemoryNoteSchema, MEMORY_NOTE_LIMITS.page)),
  'memory.lessons.unfinished': endpoint(z.strictObject({ projectId: IdSchema, sprintId: IdSchema.optional() }), MemoryLessonsUnfinishedOutputSchema),
} as const;

export const memoryNoteCommands = {
  'memory.note.save': endpoint(MemoryNoteSaveInputSchema, NoteOutputSchema),
  'memory.note.drop': endpoint(z.strictObject(ref), NoteOutputSchema),
  'memory.note.restore': endpoint(z.strictObject(ref), NoteOutputSchema),
  /** `rev`: đúng bản người dùng đã đọc mới rời máy (R37). */
  'memory.note.toStation': endpoint(z.strictObject({ ...ref, rev }), NoteOutputSchema),
  'memory.lessons.preview': endpoint(LessonsPreviewInputSchema, MemoryLessonsPreviewOutputSchema),
  /** Dựng lại mọi file rồi so với `contentHash`; lệch → `conflict`, mời xem lại (R39). */
  'memory.lessons.createPr': endpoint(z.strictObject({ projectId: IdSchema, batchId: IdSchema, contentHash: hex64 }), MemoryLessonsPrOutputSchema),
  'memory.lessons.group': endpoint(LessonsGroupInputSchema, MemoryLessonsGroupOutputSchema),
  /** Dừng lượt gom nhóm đang chạy của project: lệnh `group` đang chờ trả `conflict`, lý do `stopped`. `stopped: false` = không có lượt nào. */
  'memory.lessons.groupStop': endpoint(z.strictObject({ projectId: IdSchema }), z.strictObject({ stopped: z.boolean() })),
} as const;
