// Chọn và chốt bài học của một sprint (F17 R52; T-17-102), hàm thuần.
import { STATION_NOTE_LIMITS, type StationNote, type StationNoteDecide } from '@aidev/contracts';
import { justChanged, mergedIds, type Pick, type PickNote, type PickState } from '../../../components/notes/lesson-pick.ts';

const DAY_MS = 86_400_000;
/** Ghi nhớ không được chọn còn giữ mấy ngày nữa. Trạm tính từ lúc đóng sprint (R52); null = sprint còn mở. */
export const daysLeft = (closedAt: number | null, now: number): number =>
  closedAt === null ? STATION_NOTE_LIMITS.keepDays : Math.min(STATION_NOTE_LIMITS.keepDays, Math.max(1, Math.ceil((closedAt - now) / DAY_MS) + STATION_NOTE_LIMITS.keepDays));

/** Bài học đã chốt mà chưa có PR; không tính cái đã gộp vào bài khác. */
export const waitingForPr = (notes: readonly StationNote[]): StationNote[] => notes.filter((n) => n.state === 'chosen' && n.mergedInto === null && n.lessonPrUrl === null);

/** Dựng lại lựa chọn từ phần đã chốt, để máy nào cũng tạo được PR. `held`: các ghi nhớ thuộc lần tạo này. */
export function decidedPick(notes: readonly StationNote[]): { pick: Pick; held: ReadonlySet<string> } {
  const chosen = new Set(waitingForPr(notes).map((n) => n.id));
  const into = new Map(notes.flatMap((n) => (n.mergedInto !== null && chosen.has(n.mergedInto) ? [[n.id, n.mergedInto] as const] : [])));
  return { pick: { chosen, into, seen: new Map(notes.map((n) => [n.id, n.rev])) }, held: new Set([...chosen, ...into.keys()]) };
}

/** Ghi nhớ đã chốt để tạo PR thì các component chọn và xem trước coi như còn mở. */
export const holdOpen = (rows: readonly PickNote[], held: ReadonlySet<string> | null): PickNote[] =>
  rows.map((r) => (held?.has(r.note.id) ? { ...r, note: { ...r.note, state: 'open' } } : r));

/**
 * Phần gửi lên trạm khi chốt. Chỉ bỏ những ghi nhớ có từ lúc mở màn (`start`) và chưa ai sửa từ đó: cái vừa tới hay vừa đổi thì người chốt chưa đọc.
 * Cái đã chọn mà còn thiếu ô, hoặc bị bỏ dấu ở màn xem trước, thì để nguyên để chọn sau.
 */
export function decision(sprintId: string, { pick, rows, state, taken, start }: { pick: Pick; rows: readonly PickNote[]; state: PickState; taken: ReadonlySet<string>; start: ReadonlySet<string> }): StationNoteDecide | null {
  const rev = new Map(rows.map((r) => [r.note.id, r.note.rev]));
  const seen = (noteId: string) => ({ noteId, rev: rev.get(noteId) ?? 1 });
  const chosen = state.lessons.filter((l) => taken.has(l.noteId)).map((l) => ({ ...seen(l.noteId), merged: (l.merged ?? []).map(seen) }));
  const inside = mergedIds(pick, rows);
  const dropped = rows.filter(({ note: n }) => n.state === 'open' && start.has(n.id) && !pick.chosen.has(n.id) && !inside.has(n.id) && !justChanged(pick, n)).map((r) => seen(r.note.id));
  return chosen.length + dropped.length === 0 ? null : { sprintId, chosen, dropped };
}
