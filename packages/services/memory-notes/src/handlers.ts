// Lệnh và query của ghi nhớ trên máy này (F15 §6): xem, thêm, sửa, bỏ, lấy lại.
import { ApiFailure, apiError, type MemoryNote, type MemoryNoteContent } from '@aidev/contracts';
import { type KernelRouter, readSessionRow } from '@aidev/kernel';
import { cleanContent } from './clean.ts';
import { repoPath } from '@aidev/service-memory-lessons';
import type { LessonGit } from './lesson-git.ts';
import { registerLessonHandlers } from './lessons.ts';
import type { NoteStation } from './station.ts';
import { createNoteStore } from './store.ts';

const notFound = (what: string): never => {
  throw new ApiFailure(apiError('not_found', `Không có ${what}`));
};
const invalid = (field: string, code: string): never => {
  throw new ApiFailure(apiError('validation_failed', 'Ghi nhớ không hợp lệ (F15 R36)', { fieldErrors: { [field]: code } }));
};

/** Người dùng đang làm trên đúng bản đã đọc, và ghi nhớ chưa bị bỏ. */
function fresh(note: MemoryNote, rev: number): void {
  if (note.rev !== rev || note.state === 'dropped') throw new ApiFailure(apiError('conflict', 'Ghi nhớ đã đổi từ lúc mở', { reason: note.state === 'dropped' ? 'state' : 'rev' }));
}

/** Chữ người gõ: cũng bỏ khối code và che khoá, nhưng đường dẫn sai hay tiêu đề thành rỗng thì báo, không lặng lẽ bỏ. */
function userContent(c: MemoryNoteContent): MemoryNoteContent {
  if (c.paths.some((p) => repoPath(p) === null)) invalid('paths', 'not_in_repo');
  const content = cleanContent(c);
  return content.title === '' ? invalid('title', 'required') : content;
}

export interface NoteHandlerDeps {
  /** Hẹn lặp, trả hàm dừng; vắng → chỉ dọn lúc mở app. */
  every?: ((fn: () => void, ms: number) => () => void) | undefined;
  onError?: ((err: unknown) => void) | undefined;
  /** Vắng → lệnh xem trước và tạo PR bài học trả `unsupported`. */
  git?: LessonGit | undefined;
  /** Hỏi lúc dùng, vì phần nối trạm đăng ký sau. */
  station?: (() => NoteStation | null) | undefined;
  /** Nhận hàm báo nốt link PR bài học lên trạm; gọi khi nối được trạm. */
  onReport?: ((report: () => void) => void) | undefined;
}

const PURGE_EVERY_MS = 24 * 3_600_000;

/** Trả hàm dừng. */
export function registerMemoryNoteHandlers(router: KernelRouter, { every, onError, git, station = () => null, onReport }: NoteHandlerDeps = {}): () => void {
  const { services } = router;
  const store = createNoteStore(services);
  const need = (projectId: string, id: string): MemoryNote => store.get(projectId, id) ?? notFound(`ghi nhớ ${id}`);
  const shown = (note: MemoryNote): MemoryNote => {
    const hold = station()?.hold(note);
    return hold === undefined ? note : { ...note, hold };
  };

  router.handle('memory.notes', ({ cursor, limit, ...q }) => {
    const items = store.list({ ...q, before: cursor, limit: limit + 1 });
    return { items: items.slice(0, limit).map(shown), nextCursor: items.length > limit ? (items[limit - 1]?.id ?? null) : null };
  });
  router.handle('memory.note.save', (input) => services.events.transact((emit) => {
    const { projectId } = input;
    if ('noteId' in input) {
      const note = need(projectId, input.noteId);
      fresh(note, input.rev);
      store.edit(note, userContent(input.content), input.lesson === undefined ? note.lesson : input.lesson);
      station()?.forget(note.id);
      return { note: shown(need(projectId, note.id)) };
    }
    const sessionId = input.sessionId ?? null;
    if (!store.hasProject(projectId)) notFound(`project ${projectId}`);
    if (sessionId !== null && readSessionRow(services.db, sessionId)?.projectId !== projectId) notFound(`session ${sessionId}`);
    const cardId = input.cardId ?? (sessionId === null ? null : store.cardOf(sessionId));
    const id = store.add({ projectId, sessionId, origin: 'user', content: userContent(input.content), edited: true, cardId, lesson: input.lesson ?? null });
    emit({ type: 'memory_noted', actor: 'user', ...(sessionId === null ? {} : { sessionId }), payload: { count: 1, by: 'user' } });
    return { note: shown(need(projectId, id)) };
  }));
  const decide = (state: 'open' | 'dropped') => ({ projectId, noteId }: { projectId: string; noteId: string }) => {
    // Bấm hai lần không dời hạn xoá, và "lấy lại" không đổi ghi nhớ đã chọn.
    if ((need(projectId, noteId).state === 'dropped') !== (state === 'dropped')) store.setState(noteId, state);
    if (state === 'dropped') station()?.forget(noteId);
    else station()?.sync();
    return { note: shown(need(projectId, noteId)) };
  };
  router.handle('memory.note.drop', decide('dropped'));
  router.handle('memory.note.restore', decide('open'));
  router.handle('memory.note.toStation', ({ projectId, noteId, rev }) => {
    const [note, to] = [need(projectId, noteId), station()];
    // Đã chọn hay đã bỏ thì hàng chờ không gửi nữa: báo lỗi, đừng trả thành công.
    if (note.state !== 'open') throw new ApiFailure(apiError('conflict', 'Ghi nhớ đã thành bài học hoặc đã bỏ', { reason: 'not_open' }));
    fresh(note, rev);
    if (to === null) throw new ApiFailure(apiError('conflict', 'Máy này chưa nối trạm', { reason: 'not_joined' }));
    if (!note.onStation) to.send(note);
    return { note: shown(need(projectId, noteId)) };
  });

  const lessons = git && registerLessonHandlers(router, store, git, { station, onError });
  if (lessons) onReport?.(lessons.report);

  // Dọn hỏng thì để lần sau, không được chặn app mở.
  const purge = () => {
    try {
      store.purge();
      lessons?.purge();
    } catch (err) {
      onError?.(err);
    }
  };
  purge();
  return every?.(purge, PURGE_EVERY_MS) ?? (() => undefined);
}
