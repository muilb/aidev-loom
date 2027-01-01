// Ghi nhớ tạm của sprint trên trạm (F17 R50–R52, §6). Đường riêng, không nằm trong bảng hay dòng thay đổi, nên app cũ và trạm cũ không bị ảnh
// hưởng và `STATION_PROTOCOL` không tăng (R50). App chỉ dùng khi lời chào của trạm có `notes` trong `features`.
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { MEMORY_NOTE_LIMITS, MEMORY_NOTE_ORIGINS, MEMORY_NOTE_STATES, MemoryLessonEditSchema, MemoryNoteContentSchema, MemoryNoteSchema, MemoryNoteSourceSchema, MemoryNoteStopSchema } from '../memory-notes.ts';
import { PrUrlSchema } from './card.ts';

/** `card`, `sprint`: số ghi nhớ giữ được (R50). `keepDays`: sau lúc đóng sprint. `prMinutes`: một máy giữ việc tạo PR tối đa chừng này rồi máy khác làm được. */
export const STATION_NOTE_LIMITS = { card: 20, sprint: 500, keepDays: 30, prMinutes: 15, history: 200 } as const;
/** Có trong `features` của lời chào khi trạm nhận ghi nhớ. */
export const STATION_NOTES_FEATURE = 'notes';
export const STATION_NOTE_PATHS = {
  commands: '/v1/notes/commands',
  sprint: (sprintId: string) => `/v1/sprints/${sprintId}/notes`,
  log: (noteId: string) => `/v1/notes/${noteId}/log`,
} as const;
/**
 * Dòng trạm ghi vào luồng `changes` khi ghi nhớ của project vừa đổi: app đang mở màn ghi nhớ thì tải lại. App cũ chỉ đọc dòng `data:` nên bỏ qua.
 * Dòng này có thể mất khi đứt mạng, nên app nối lại thì cũng tải lại.
 */
export const STATION_NOTES_LINE = 'event: notes';

const ref = { noteId: IdSchema };
const revision = z.number().int().positive();
/** Đúng bản người chốt đang đọc: khác thì cả lần chốt bị từ chối (R52). */
const seen = z.strictObject({ ...ref, rev: revision });
type Seen = z.infer<typeof seen>;
const MAX = STATION_NOTE_LIMITS.sprint;
const ids = z.array(IdSchema).min(1).max(MEMORY_NOTE_LIMITS.lessons);
const content = MemoryNoteSchema.shape.content;

export const StationNoteDecideSchema = z.strictObject({
  sprintId: IdSchema,
  chosen: z.array(seen.extend({ merged: z.array(seen).max(MEMORY_NOTE_LIMITS.merged) })).max(MEMORY_NOTE_LIMITS.lessons),
  dropped: z.array(seen).max(MAX),
}).refine((d) => {
  const all = [...d.chosen.flatMap((c): Seen[] => [c, ...c.merged]), ...d.dropped].map((n) => n.noteId);
  return all.length > 0 && new Set(all).size === all.length;
}, { message: 'duplicate_note' });
export type StationNoteDecide = z.infer<typeof StationNoteDecideSchema>;

export const STATION_NOTE_COMMANDS = {
  /**
   * Gửi một ghi nhớ từ máy lên, hoặc thêm bằng tay. `noteId` do app cấp: gửi lại không tạo bản thứ hai; bước chạy lại thì gửi cùng mã với chữ
   * mới, trạm thay nếu chưa ai sửa, muốn giữ hay chốt (F15 R34). `sprintId`: sprint của thẻ lúc session bắt đầu, có thể đã đóng.
   */
  'note.add': z.strictObject({
    ...ref, sprintId: IdSchema, cardId: IdSchema.nullable(), origin: z.enum(MEMORY_NOTE_ORIGINS), content, stop: MemoryNoteStopSchema.nullable(),
    ...MemoryNoteSourceSchema.pick({ commit: true, prUrl: true }).shape,
  }).refine((n) => (n.origin === 'engine') === (n.stop !== null), { message: 'stop_engine_only', path: ['stop'] })
    .refine((n) => n.stop !== null || n.content.title.trim() !== '', { message: 'title_required', path: ['content', 'title'] }),
  /** Sửa chữ, hoặc giữ phần sửa ở màn xem trước (`lesson`; vắng = giữ nguyên, null = bỏ). `expectedRev` cũ → `note_changed`. */
  'note.save': z.strictObject({ ...ref, expectedRev: revision, content: MemoryNoteContentSchema, lesson: MemoryLessonEditSchema.nullable().optional() }),
  /** "Muốn giữ" của người gửi. Không tính là sửa nên không đổi số bản (R52). */
  'note.want': z.strictObject({ ...ref, want: z.boolean() }),
  /**
   * Chốt. Ghi nhớ không nêu ở đây thì để nguyên, chốt sau được: có thể nó vừa tới lúc người chốt đang bấm. Một ghi nhớ chỉ chốt được một lần.
   * `merged`: các ghi nhớ gộp vào bài học này.
   */
  'notes.decide': StationNoteDecideSchema,
  /** Giữ việc tạo PR cho máy này, để hai máy không cùng tạo. Gửi lại từ cùng máy thì gia hạn. */
  'lessons.begin': z.strictObject({ noteIds: ids }),
  /** `prUrl` null = không tạo được, nhường cho máy khác (R52). */
  'lessons.end': z.strictObject({ noteIds: ids, prUrl: PrUrlSchema.nullable() }),
} as const;
export type StationNoteCommandName = keyof typeof STATION_NOTE_COMMANDS;
export type StationNoteCommandInput<N extends StationNoteCommandName> = z.infer<(typeof STATION_NOTE_COMMANDS)[N]>;

/** Như vỏ lệnh của bảng: gửi lại cùng `commandId` → kết quả cũ (R25). */
export const StationNoteRequestSchema = z.strictObject({
  commandId: IdSchema, name: z.enum(Object.keys(STATION_NOTE_COMMANDS) as [StationNoteCommandName, ...StationNoteCommandName[]]), input: z.unknown(),
});

/** Một ghi nhớ trên trạm. `late`: tới sau khi sprint đã đóng, không đánh dấu sẵn (R50). `edited`: đã có người sửa chữ. */
export const StationNoteSchema = z.strictObject({
  id: IdSchema, sprintId: IdSchema, cardId: IdSchema.nullable(), origin: z.enum(MEMORY_NOTE_ORIGINS), content, stop: MemoryNoteStopSchema.nullable(),
  ...MemoryNoteSourceSchema.pick({ commit: true, prUrl: true }).shape,
  memberId: IdSchema, deviceId: IdSchema, rev: revision, edited: z.boolean(), late: z.boolean(), wantedBy: z.array(IdSchema),
  state: z.enum(MEMORY_NOTE_STATES), lesson: MemoryLessonEditSchema.nullable(), mergedInto: IdSchema.nullable(),
  decidedBy: IdSchema.nullable(), decidedAt: TimestampSchema.nullable(),
  /** PR bài học đã tạo; hoặc máy đang tạo, tới lúc nào thì hết giữ. */
  lessonPrUrl: PrUrlSchema.nullable(), making: z.strictObject({ deviceId: IdSchema, until: TimestampSchema }).nullable(),
  createdAt: TimestampSchema, updatedAt: TimestampSchema,
});
export type StationNote = z.infer<typeof StationNoteSchema>;

/** `GET /v1/sprints/:id/notes`, cũ trước. `refused`: số ghi nhớ trạm không nhận vì đã đủ (R50). `closedAt` null = sprint đang mở. */
export const SprintNotesSchema = z.strictObject({
  notes: z.array(StationNoteSchema).max(MAX), refused: z.number().int().nonnegative(), closedAt: TimestampSchema.nullable(),
});
export type SprintNotes = z.infer<typeof SprintNotesSchema>;
/** `GET /v1/notes/:id/log`, mới nhất trước: ai, máy nào, lúc nào, đổi trường nào (R51). */
export const StationNoteLogSchema = z.array(z.strictObject({
  at: TimestampSchema, memberId: IdSchema, deviceId: IdSchema, action: z.enum(Object.keys(STATION_NOTE_COMMANDS) as [StationNoteCommandName, ...StationNoteCommandName[]]),
  fields: z.array(z.string().min(1).max(40)).max(20),
})).max(STATION_NOTE_LIMITS.history);
export type StationNoteLog = z.infer<typeof StationNoteLogSchema>;

/**
 * `note_changed`: có bản mới hơn, kèm trong `notes`. `already_decided`: đã chốt. `limit_reached`: đủ 20 mỗi thẻ hoặc 500 mỗi sprint.
 * `too_old`: sprint đóng quá 30 ngày. `pr_taken`: máy khác đang tạo PR, hoặc đã có PR.
 */
export const STATION_NOTE_ERRORS = ['invalid_input', 'not_found', 'note_changed', 'already_decided', 'limit_reached', 'too_old', 'pr_taken'] as const;
/** `notes`: bản hiện tại của các ghi nhớ mà lệnh nói tới. */
export const StationNoteReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), notes: z.array(StationNoteSchema) }),
  z.strictObject({ ok: z.literal(false), error: z.strictObject({ code: z.enum(STATION_NOTE_ERRORS) }), notes: z.array(StationNoteSchema) }),
]);
export type StationNoteReply = z.infer<typeof StationNoteReplySchema>;
