// Luật của ghi nhớ trên trạm (F17 R50–R52): ai cũng thêm, sửa, muốn giữ, chốt được; lần lưu dựa trên bản cũ và lần chốt thứ hai bị từ chối.
import { STATION_NOTE_LIMITS, type STATION_NOTE_ERRORS, type StationNote, type StationNoteCommandInput as Input, type StationNoteCommandName as Name } from '@aidev/contracts';
import type { CommandContext } from '../board/index.ts';
import { readCard } from '../store/cards.ts';
import { countNotes, logNote, readNote, readNoteSprint, setWant, tooOld, writeNote } from './store.ts';

type Code = (typeof STATION_NOTE_ERRORS)[number];
/** Từ chối: không có gì được ghi, trừ số ghi nhớ bị bỏ vì đã đủ. `noteIds`: trả kèm bản hiện tại. */
export class NoteRefusal extends Error {
  readonly code: Code;
  readonly noteIds: readonly string[];
  constructor(code: Code, noteIds: readonly string[] = []) {
    super(code);
    this.name = 'NoteRefusal';
    this.code = code;
    this.noteIds = noteIds;
  }
}

function need(ctx: CommandContext, id: string): StationNote {
  const note = readNote(ctx.db, id);
  if (!note) throw new NoteRefusal('not_found');
  return note;
}
function put(ctx: CommandContext, note: StationNote, action: Name, patch: Partial<StationNote>, fields: readonly string[] = Object.keys(patch)): string {
  writeNote(ctx.db, { ...note, ...patch, updatedAt: ctx.now });
  logNote(ctx.db, note.id, { at: ctx.now, ...ctx.author, action, fields: [...fields] });
  return note.id;
}
const changed = (a: object, b: object): string[] => Object.entries(b).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((a as Record<string, unknown>)[k])).map(([k]) => k);

/** Cùng mã đã có: chỉ thay chữ khi đúng máy đã gửi và chưa ai đụng tới; không thì giữ bản trên trạm và coi như đã nhận. */
function resend(ctx: CommandContext, old: StationNote, { content, stop, commit, prUrl }: Input<'note.add'>): string[] {
  if (old.deviceId !== ctx.author.deviceId) throw new NoteRefusal('invalid_input');
  const next = { content, stop, commit, prUrl };
  const fields = changed(old, next);
  const free = old.state === 'open' && !old.edited && old.wantedBy.length === 0;
  return free && fields.length > 0 ? [put(ctx, old, 'note.add', { ...next, rev: old.rev + 1 }, fields)] : [old.id];
}

function add(ctx: CommandContext, input: Input<'note.add'>): string[] {
  const { db, now, author } = ctx;
  const { noteId, sprintId, cardId, ...rest } = input;
  const old = readNote(db, noteId);
  if (old) return resend(ctx, old, input);
  const sprint = readNoteSprint(db, sprintId);
  if (!sprint || (cardId !== null && readCard(db, cardId)?.projectId !== sprint.projectId)) throw new NoteRefusal('not_found');
  if (tooOld(sprint.closedAt, now)) throw new NoteRefusal('too_old');
  if (countNotes(db, 'sprint_id', sprintId) >= STATION_NOTE_LIMITS.sprint || (cardId !== null && countNotes(db, 'card_id', cardId) >= STATION_NOTE_LIMITS.card)) throw new NoteRefusal('limit_reached');
  const note: StationNote = {
    ...rest, ...author, id: noteId, sprintId, cardId, rev: 1, edited: false, late: sprint.closedAt !== null && rest.origin !== 'user', wantedBy: [], state: 'open', lesson: null,
    mergedInto: null, decidedBy: null, decidedAt: null, lessonPrUrl: null, making: null, createdAt: now, updatedAt: now,
  };
  return [put(ctx, note, 'note.add', {}, Object.keys(rest.content))];
}

/** Bài học đã chọn vẫn sửa được tới khi có PR: điền nốt ô thiếu, hay giữ phần sửa ở màn xem trước (F15 R38, R39). */
function save(ctx: CommandContext, { noteId, expectedRev, content, lesson }: Input<'note.save'>): string[] {
  const note = need(ctx, noteId);
  if (note.rev !== expectedRev) throw new NoteRefusal('note_changed', [noteId]);
  if (note.state === 'dropped' || note.mergedInto !== null) throw new NoteRefusal('already_decided', [noteId]);
  // Cả máy đang giữ cũng không sửa được: PR đang tạo phải đúng chữ trên trạm.
  if (note.lessonPrUrl !== null || held(ctx, note)) throw new NoteRefusal('pr_taken', [noteId]);
  const next = lesson === undefined ? note.lesson : lesson;
  const fields = [...changed(note.content, content), ...changed({ lesson: note.lesson }, { lesson: next })];
  if (fields.length === 0) return [noteId];
  const typed = note.edited || fields.some((f) => f !== 'lesson');
  return [put(ctx, note, 'note.save', { content, lesson: next, edited: typed, rev: note.rev + 1 }, fields)];
}

function want(ctx: CommandContext, { noteId, want: on }: Input<'note.want'>): string[] {
  const note = need(ctx, noteId);
  if (note.state !== 'open') throw new NoteRefusal('already_decided', [noteId]);
  if (note.wantedBy.includes(ctx.author.memberId) === on) return [noteId];
  setWant(ctx.db, noteId, ctx.author.memberId, on, ctx.now);
  logNote(ctx.db, noteId, { at: ctx.now, ...ctx.author, action: 'note.want', fields: [on ? 'want' : 'unwant'] });
  return [noteId];
}

function decide(ctx: CommandContext, { sprintId, chosen, dropped }: Input<'notes.decide'>): string[] {
  const all = [...chosen.flatMap((c) => [c, ...c.merged]), ...dropped];
  const notes = new Map(all.map(({ noteId }) => [noteId, need(ctx, noteId)]));
  if ([...notes.values()].some((n) => n.sprintId !== sprintId)) throw new NoteRefusal('not_found');
  const done = all.filter(({ noteId }) => notes.get(noteId)?.state !== 'open');
  if (done.length > 0) throw new NoteRefusal('already_decided', done.map((n) => n.noteId));
  const stale = all.filter(({ noteId, rev }) => notes.get(noteId)?.rev !== rev);
  if (stale.length > 0) throw new NoteRefusal('note_changed', stale.map((n) => n.noteId));
  const settle = (id: string, state: 'chosen' | 'dropped', mergedInto: string | null = null) =>
    put(ctx, need(ctx, id), 'notes.decide', { state, mergedInto, decidedBy: ctx.author.memberId, decidedAt: ctx.now }, [state]);
  for (const c of chosen) for (const id of [c.noteId, ...c.merged.map((m) => m.noteId)]) settle(id, 'chosen', id === c.noteId ? null : c.noteId);
  for (const { noteId } of dropped) settle(noteId, 'dropped');
  return all.map((n) => n.noteId);
}

const held = (ctx: CommandContext, n: StationNote): boolean => n.making !== null && n.making.until > ctx.now;
const busy = (ctx: CommandContext, n: StationNote): boolean => held(ctx, n) && n.making?.deviceId !== ctx.author.deviceId;
function lessons(ctx: CommandContext, noteIds: readonly string[]): StationNote[] {
  const notes = noteIds.map((id) => need(ctx, id));
  if (notes.some((n) => n.state !== 'chosen' || n.mergedInto !== null)) throw new NoteRefusal('invalid_input', noteIds);
  return notes;
}

function begin(ctx: CommandContext, { noteIds }: Input<'lessons.begin'>): string[] {
  const notes = lessons(ctx, noteIds);
  const taken = notes.filter((n) => n.lessonPrUrl !== null || busy(ctx, n));
  if (taken.length > 0) throw new NoteRefusal('pr_taken', taken.map((n) => n.id));
  const making = { deviceId: ctx.author.deviceId, until: ctx.now + STATION_NOTE_LIMITS.prMinutes * 60_000 };
  return notes.map((n) => put(ctx, n, 'lessons.begin', { making }));
}

/**
 * Link đầu tiên được nhận dù máy khác đang giữ việc: PR đó đã có thật, và máy đang giữ tải lại danh sách thì thấy link nên không tạo PR thứ hai.
 * Link đã ghi thì không thay. Báo không tạo được thì chỉ nhả việc của chính máy đó.
 */
function end(ctx: CommandContext, { noteIds, prUrl }: Input<'lessons.end'>): string[] {
  const notes = lessons(ctx, noteIds);
  const taken = notes.filter((n) => (n.lessonPrUrl === null ? prUrl === null && busy(ctx, n) : n.lessonPrUrl !== prUrl));
  if (taken.length > 0) throw new NoteRefusal('pr_taken', taken.map((n) => n.id));
  return notes.map((n) => (n.lessonPrUrl !== null || (prUrl === null && n.making === null) ? n.id : put(ctx, n, 'lessons.end', { making: null, lessonPrUrl: prUrl })));
}

type Handlers = { [N in Name]: (ctx: CommandContext, input: Input<N>) => string[] };
export const NOTE_HANDLERS: Handlers = { 'note.add': add, 'note.save': save, 'note.want': want, 'notes.decide': decide, 'lessons.begin': begin, 'lessons.end': end };
