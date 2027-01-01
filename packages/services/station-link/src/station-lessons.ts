// Ghi nhớ của một sprint để chọn bài học, và việc giữ chỗ tạo PR trên trạm (F15 R39, F17 R52).
import { ApiFailure, apiError, type BoardSnapshot, type SprintNotes, type StationNote, type StationNoteReply } from '@aidev/contracts';
import { type OutgoingNote, outgoingNote } from './outgoing.ts';
import { boardFail } from './problems.ts';

export interface LessonPorts {
  /** null = trạm cũ, không gửi gì. */
  send(commandId: string, command: OutgoingNote): Promise<StationNoteReply | null>;
  /** null = trạm cũ chưa nhận ghi nhớ. */
  read(sprintId: string): Promise<SprintNotes | null>;
  /** null = project chưa ghép, hoặc chưa nối được lần nào. */
  board(projectId: string): Promise<BoardSnapshot | null>;
  /** Thành viên của máy này; null = chưa tham gia trạm. */
  me(): { id: string; name: string } | null;
  newId(): string;
}
export interface SprintView {
  name: string | null;
  notes: readonly StationNote[];
  me: string;
  memberName(id: string): string | null;
  cardKey(id: string): string | null;
}

export function createStationLessons({ send, read, board: boardOf, me, newId }: LessonPorts) {
  const old = () => boardFail('conflict', 'station_old');
  async function tell(name: 'lessons.begin' | 'lessons.end', input: { noteIds: string[]; prUrl?: string | null }, id = newId()): Promise<StationNoteReply> {
    const r = await send(id, name === 'lessons.begin' ? outgoingNote(name, { noteIds: input.noteIds }) : outgoingNote(name, { noteIds: input.noteIds, prUrl: input.prUrl ?? null }));
    if (r === null) throw old();
    return r;
  }
  return {
    async sprint(projectId: string, sprintId: string): Promise<SprintView> {
      const [board, self] = [await boardOf(projectId), me()];
      if (board === null || self === null) throw boardFail('conflict', self === null ? 'not_joined' : 'project_not_linked');
      const sprint = board.sprints.find((s) => s.id === sprintId);
      // Mã sprint của project khác: không đọc ghi nhớ của nhóm này vào kho của nhóm kia.
      if (!sprint) throw new ApiFailure(apiError('not_found', `Không có sprint ${sprintId} trong project này`));
      const got = await read(sprintId);
      if (got === null) throw old();
      const names = new Map(board.members.map((m) => [m.id, m.name]));
      const cards = new Map(board.cards.map(({ card }) => [card.id, `${board.project.key}-${card.number}`]));
      return { name: sprint.name, notes: got.notes, me: names.get(self.id) ?? self.name, memberName: (id) => names.get(id) ?? null, cardKey: (id) => cards.get(id) ?? null };
    },
    begin: (noteIds: readonly string[]) => tell('lessons.begin', { noteIds: [...noteIds] }),
    end: (noteIds: readonly string[], prUrl: string | null, commandId?: string) => tell('lessons.end', { noteIds: [...noteIds], prUrl }, commandId),
  };
}
export type StationLessons = ReturnType<typeof createStationLessons>;
