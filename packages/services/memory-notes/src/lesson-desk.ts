// Nơi lấy ghi nhớ để dựng bài học (F15 R38, R39): máy này, hoặc một sprint trên trạm. Mỗi nơi có luật riêng về ghi nhớ nào dùng được và ai là
// người chốt; phần dựng file và tạo PR không cần biết.
import { ApiFailure, apiError, type MemoryLesson, type MemoryNote, type StationNote } from '@aidev/contracts';
import { fromStation, type NoteStation, type StationSprint } from './station.ts';
import type { NoteStore } from './store.ts';

export interface LessonDesk {
  sprint: string | null;
  /** Chọn ở nơi khác nên không vào bản xem trước này; các bài học khác vẫn đi tiếp. */
  elsewhere(l: MemoryLesson): boolean;
  /** Ghi nhớ gốc trước, rồi các ghi nhớ gộp vào nó. Có cái không dùng được thì ném. */
  notes(l: MemoryLesson): MemoryNote[];
  /** Người chốt và lúc chốt; `at` null = chưa chốt, tính theo lần xem trước. Cả hai null = người ở máy này. */
  decided(l: MemoryLesson): { by: string; at: number | null } | null;
  cardKey(id: string): string | null;
}

export const idsOf = (l: MemoryLesson): string[] => [l.noteId, ...(l.merged ?? [])];
const gone = (id: string): ApiFailure => new ApiFailure(apiError('not_found', `Không có ghi nhớ ${id}`));
const refuse = (reason: string, message: string, details?: Record<string, string>): ApiFailure =>
  new ApiFailure(apiError('conflict', message, { reason, ...(details ? { details } : {}) }));
const settled = () => refuse('state', 'Ghi nhớ đã được chọn hoặc đã bỏ');

export function localDesk(store: NoteStore, station: NoteStation | null, projectId: string): LessonDesk {
  return {
    sprint: null, decided: () => null, cardKey: () => null,
    // Bản trên trạm là bản của nhóm: chọn cả ở đây thì ra hai bài học giống nhau.
    elsewhere: (l) => station?.linked(projectId) === true && idsOf(l).some((id) => store.get(projectId, id)?.onStation),
    notes: (l) => idsOf(l).map((id) => {
      const note = store.get(projectId, id);
      if (!note) throw gone(id);
      if (note.state !== 'open') throw settled();
      return note;
    }),
  };
}

/** Tên thành viên do người quản trạm đặt. Có `@` (kể cả dấu toàn khổ) thì chỉ lấy phần trước, để không có email nào vào kho; máy nào dựng cũng ra cùng một tên. */
const publicName = (name: string): string => name.split(/[@＠﹫]/u)[0]?.trim() || 'member';

/** Ghi nhớ đã chốt phải đúng như trên trạm: cùng ghi nhớ gốc, cùng các ghi nhớ gộp vào. */
function matches(l: MemoryLesson, all: readonly StationNote[]): boolean {
  const merged = all.filter((n) => n.mergedInto === l.noteId).map((n) => n.id);
  return merged.length === (l.merged ?? []).length && merged.every((id) => l.merged?.includes(id));
}

/** `decidedOnly`: lúc tạo PR thì mọi bài học phải đã chốt trên trạm. */
export function stationDesk(projectId: string, s: StationSprint, decidedOnly: boolean): LessonDesk {
  const byId = new Map(s.notes.map((n) => [n.id, n]));
  const need = (id: string): StationNote => {
    const note = byId.get(id);
    if (!note) throw gone(id);
    return note;
  };
  return {
    sprint: s.name, cardKey: s.cardKey, elsewhere: () => false,
    notes(l) {
      const [main, ...merged] = idsOf(l).map(need) as [StationNote, ...StationNote[]];
      if (main.lessonPrUrl !== null) throw refuse('pr_exists', 'Bài học này đã có PR', { prUrl: main.lessonPrUrl });
      if (main.state === 'open' && decidedOnly) throw refuse('not_decided', 'Chưa chốt bài học này trên trạm');
      if (main.state === 'open' ? merged.some((n) => n.state !== 'open') : main.state !== 'chosen' || main.mergedInto !== null || !matches(l, s.notes)) throw settled();
      return [main, ...merged].map((n) => fromStation(projectId, n));
    },
    decided(l) {
      const main = need(l.noteId);
      if (main.decidedBy === null || main.decidedAt === null) return { by: publicName(s.me), at: null };
      return { by: publicName(s.memberName(main.decidedBy) ?? ''), at: main.decidedAt };
    },
  };
}
