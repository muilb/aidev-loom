// Ghi nhớ trên trạm → dạng mà danh sách và khung chi tiết dùng chung hiểu (F17 R51; F15 §5).
import type { BoardSnapshot, MemoryNote, StationNote } from '@aidev/contracts';
import type { PickNote } from '../../../components/notes/lesson-pick.ts';

/** Mã của ghi nhớ đang thêm, chưa có trên trạm. */
export const NEW_NOTE = 'new';
/** Chữ đang gõ của mỗi sprint để riêng: thêm dở ở sprint này không hiện ở sprint khác. */
export const newKey = (sprintId: string): string => `${NEW_NOTE}:${sprintId}`;

const empty = { stop: null, lesson: null, onStation: true, decidedAt: null } as const;

export const blankNote = (projectId: string, id: string): MemoryNote => ({
  ...empty, id, projectId, origin: 'user', state: 'open', rev: 1, edited: false, createdAt: 0,
  content: { outcome: 'success', title: '', what: '', why: '', next: '', paths: [], tags: [] },
  source: { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null },
});

export const toNote = (n: StationNote, projectId: string): MemoryNote => ({
  ...empty, id: n.id, projectId, origin: n.origin, state: n.state, rev: n.rev, edited: n.edited, content: n.content, stop: n.stop, lesson: n.lesson,
  source: { sessionId: null, stepId: null, cardId: n.cardId, commit: n.commit, prUrl: n.prUrl }, createdAt: n.createdAt, decidedAt: n.decidedAt,
});

/** `gone`: chữ thay cho người đã rời nhóm. */
export function toRows(notes: readonly StationNote[], board: BoardSnapshot, projectId: string, gone: string): PickNote[] {
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const cards = new Map(board.cards.map((c) => [c.card.id, c.card]));
  const nameOf = (id: string) => names.get(id) ?? gone;
  return notes.map((n) => {
    const card = n.cardId === null ? undefined : cards.get(n.cardId);
    return { note: toNote(n, projectId), wanted: n.wantedBy.map(nameOf), late: n.late, from: [...(card ? [`${board.project.key}-${card.number} ${card.title}`] : []), nameOf(n.memberId)] };
  });
}

/** Sprint mà nút "Ghi nhớ" nói tới: sprint đang xem; xem mọi sprint thì là sprint đang mở. */
export const notesSprint = (board: BoardSnapshot, viewed: string | null) => board.sprints.find((s) => (viewed === null ? s.state === 'open' : s.id === viewed));
