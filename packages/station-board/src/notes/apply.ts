// Nhận một lệnh về ghi nhớ (F17 R25, R30, R50): che khoá, chạy, nhớ kết quả. Kết quả nhớ chỉ có mã, không có chữ của ghi nhớ, để ghi nhớ đã
// xoá không còn nằm trong bảng `applied_commands`.
import { STATION_NOTE_COMMANDS, type STATION_NOTE_ERRORS, type StationNoteCommandInput, type StationNoteReply, StationNoteRequestSchema } from '@aidev/contracts';
import { redactDeep } from '../access/redact.ts';
import { once } from '../board/apply.ts';
import type { CommandContext } from '../board/index.ts';
import { NOTE_HANDLERS, NoteRefusal } from './commands.ts';
import { countRefused, readNote, readNoteSprint } from './store.ts';

interface Kept { code?: (typeof STATION_NOTE_ERRORS)[number]; noteIds: readonly string[] }
const INVALID: Kept = { code: 'invalid_input', noteIds: [] };

/** `projectId`: project có ghi nhớ vừa đổi, để báo cho app đang mở; undefined = không có gì đổi. */
export function applyNoteCommand(ctx: CommandContext, body: unknown): { reply: StationNoteReply; projectId: string | undefined } {
  const request = StationNoteRequestSchema.safeParse(body);
  if (!request.success) return { reply: toReply(ctx, INVALID), projectId: undefined };
  const { commandId, name, input } = request.data;
  const parsed = STATION_NOTE_COMMANDS[name].safeParse(redactDeep(input));
  const kept = once<Kept>(ctx, commandId, () => {
    if (!parsed.success) return INVALID;
    try {
      const handler = NOTE_HANDLERS[name] as (ctx: CommandContext, input: unknown) => string[];
      return { noteIds: ctx.db.tx(() => handler(ctx, parsed.data)) };
    } catch (e) {
      if (!(e instanceof NoteRefusal)) throw e;
      if (e.code === 'limit_reached') countRefused(ctx.db, (parsed.data as StationNoteCommandInput<'note.add'>).sprintId);
      return { code: e.code, noteIds: e.noteIds };
    }
  });
  const reply = toReply(ctx, kept);
  const sprintId = reply.notes[0]?.sprintId;
  return { reply, projectId: reply.ok && sprintId ? readNoteSprint(ctx.db, sprintId)?.projectId : undefined };
}

function toReply(ctx: CommandContext, { code, noteIds }: Kept): StationNoteReply {
  const notes = noteIds.flatMap((id) => readNote(ctx.db, id) ?? []);
  return code === undefined ? { ok: true, notes } : { ok: false, error: { code }, notes };
}
