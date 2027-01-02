// Ghi nhớ của sprint trên trạm, cho màn Bảng việc (F17 R51, R52): đọc và ghi thẳng lên trạm, không có bản sao trên máy.
import { ApiFailure, apiError, type MemoryLessonEdit, type MemoryNoteContent, type STATION_NOTE_ERRORS, type StationNote } from '@aidev/contracts';
import { type KernelRouter, newId } from '@aidev/kernel';
import { boardFail, type OutgoingNote, outgoingNote, type StationClient } from '@aidev/service-station-link';

export interface SprintNotePorts {
  /** Gọi trạm bằng khoá máy; lỗi đã ở dạng Engine API. */
  use<T>(call: (c: StationClient) => Promise<T>): Promise<T>;
  /** Ném `project_not_linked` khi project chưa ghép với trạm. */
  linked(projectId: string): void;
  changed(projectId: string): void;
  /** Chữ người gõ, đã kiểm và làm sạch như ghi nhớ của máy này (F15 R36); chữ không dùng được thì ném. */
  content(typed: MemoryNoteContent): MemoryNoteContent;
  lesson(edited: MemoryLessonEdit): MemoryLessonEdit;
}

/** `notes`: bản hiện tại trạm trả kèm. Bài học đang có máy tạo PR thì nêu máy đó; đã có PR thì nêu link. */
function refused(code: (typeof STATION_NOTE_ERRORS)[number], notes: readonly StationNote[] = []): ApiFailure {
  if (code === 'not_found') return new ApiFailure(apiError('not_found', 'Trạm không có ghi nhớ này', { reason: 'station_not_found' }));
  if (code === 'note_changed' || code === 'already_decided' || code === 'limit_reached' || code === 'too_old') return boardFail('conflict', code);
  if (code === 'pr_taken') {
    const prUrl = notes.find((n) => n.lessonPrUrl !== null)?.lessonPrUrl;
    const deviceId = notes.find((n) => n.making !== null)?.making?.deviceId;
    return boardFail('conflict', 'pr_taken', prUrl ? { prUrl } : deviceId ? { deviceId } : undefined);
  }
  return new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
}

export function registerSprintNotes(router: KernelRouter, { use, linked, changed, content: typed, lesson: edited }: SprintNotePorts): void {
  async function tell(projectId: string, command: OutgoingNote): Promise<StationNote[]> {
    const reply = await use((c) => c.note(newId(router.services.now()), command));
    if (reply === null) throw boardFail('unsupported', 'station_old');
    // Bị từ chối cũng báo: trạm đang có bản khác với bản trên màn.
    changed(projectId);
    if (!reply.ok) throw refused(reply.error.code, reply.notes);
    return reply.notes;
  }
  async function send(projectId: string, noteId: string, command: OutgoingNote): Promise<{ note: StationNote }> {
    const note = (await tell(projectId, command)).find((n) => n.id === noteId);
    if (!note) throw refused('invalid_input');
    return { note };
  }
  router.handle('board.notes', async ({ projectId, sprintId }) => (linked(projectId), { sprint: await use((c) => c.sprintNotes(sprintId)) }));
  router.handle('board.note.log', async ({ projectId, noteId }) => (linked(projectId), { log: await use((c) => c.noteLog(noteId)) }));
  router.handle('board.note.add', async ({ projectId, sprintId, content }) => {
    linked(projectId);
    const noteId = newId(router.services.now());
    return send(projectId, noteId, outgoingNote('note.add', { noteId, sprintId, cardId: null, origin: 'user', content: typed(content), stop: null, commit: null, prUrl: null }));
  });
  router.handle('board.note.save', async ({ projectId, noteId, expectedRev, content, lesson }) => (linked(projectId), send(projectId, noteId, outgoingNote('note.save', { noteId, expectedRev, content: typed(content), ...(lesson === undefined ? {} : { lesson: lesson && edited(lesson) }) }))));
  router.handle('board.note.want', async ({ projectId, noteId, want }) => (linked(projectId), send(projectId, noteId, outgoingNote('note.want', { noteId, want }))));
  router.handle('board.notes.decide', async ({ projectId, ...choice }) => {
    linked(projectId);
    const notes = await tell(projectId, outgoingNote('notes.decide', choice));
    const chosen = choice.chosen.reduce((n, c) => n + 1 + c.merged.length, 0);
    router.services.events.transact((emit) => emit({ type: 'board_lessons_chosen', actor: 'user', payload: { sprintId: choice.sprintId, chosen, dropped: choice.dropped.length } }));
    return { notes };
  });
}
