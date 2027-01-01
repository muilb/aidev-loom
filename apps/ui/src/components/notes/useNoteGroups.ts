// Nhận và tách các nhóm AI gợi ý (F15 R38; T-15-44), cho tab Ghi nhớ tạm và màn Đóng sprint: chữ gộp ghi vào một ghi nhớ của nhóm, các cái còn lại gộp vào đó.
import type { Dispatch, SetStateAction } from 'react';
import type { MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import type { Explain } from './NoteForm.tsx';
import { mergedIds, mergeInto, restorePick, review, unmerge, type Pick, type PickNote } from './lesson-pick.ts';
import { useNoteText } from './note-text.ts';
import { toApiError } from '../../engine/transport.ts';
import { isUnder, liveGroups, useGrouping, type NoteGroup } from './useGrouping.ts';

export interface NoteGroupsInput {
  projectId: string;
  sprintId?: string;
  notes: readonly PickNote[];
  /** null = chưa ở màn chọn. */
  pick: Pick | null;
  setPick: Dispatch<SetStateAction<Pick | null>>;
  save(noteId: string, content: MemoryNoteContent, rev: number): Promise<MemoryNote>;
  explain?: Explain;
}

export function useNoteGroups({ projectId, sprintId, notes, pick, setPick, save, explain }: NoteGroupsInput) {
  const textOf = useNoteText();
  const api = useGrouping(projectId, pick !== null, sprintId);
  const inside = pick ? mergedIds(pick, notes) : new Set<string>();
  const byId = (id: string | undefined): MemoryNote | undefined => notes.find((n) => n.note.id === id)?.note;
  /** Cái người dùng đã chọn sẵn thì giữ làm cái nhận. */
  const targetOf = (g: NoteGroup) => byId(g.undo?.target ?? g.noteIds.find((id) => pick?.chosen.has(id)) ?? g.noteIds[0]);
  /** Ghi nhớ app tự ghi chỉ có mã: lưu rồi thì câu app viết không tự hiện nữa, nên giữ cả câu đó để trả lại. */
  const accept = async (g: NoteGroup) => {
    const target = targetOf(g);
    if (!target || !pick) return;
    const saved = await save(target.id, g.content, target.rev);
    setPick((old) => old && g.noteIds.reduce((p, id) => mergeInto(p, notes, id, target.id), review(old, saved)));
    api.put(g, { ...g, undo: { target: target.id, rev: saved.rev, from: target.rev, before: { ...target.content, ...textOf(target) }, pick } });
  };
  const undo = async (g: NoteGroup) => {
    if (!g.undo) return;
    const { target: id, rev, from, before, pick: was } = g.undo;
    // Đã sửa tiếp thì giữ chữ đó, chỉ tách.
    const saved = byId(id)?.rev === rev ? await save(id, before, rev) : null;
    setPick((old) => old && restorePick(saved ? review(old, saved) : old, was, g.noteIds));
    api.put(g, null);
    if (saved) api.rebase(id, from, saved.rev);
    else api.tell({ at: 'kept' });
  };
  const live = liveGroups(api, notes, inside);
  /** "Tách ra" ở khung của ghi nhớ nhận. Đang gộp theo một gợi ý thì làm như nút cùng tên ở gợi ý đó: chữ cũ trở lại. */
  const unmergeFrom = (to: string, id: string) => {
    const g = live.groups.find((x) => x.undo?.target === to && x.noteIds.includes(id) && !isUnder(x, live.groups));
    if (g) void undo(g).catch((err: unknown) => api.tell({ at: 'failed', code: toApiError(err).code, text: explain?.(err) }));
    else setPick((old) => old && unmerge(old, id));
  };
  return {
    api, explain, ...live, targetOf, accept, undo, unmergeFrom, inSprint: sprintId !== undefined,
    skip: (g: NoteGroup) => api.put(g, null),
    /** Cái đang nằm trong cái khác thì không gửi riêng. Ở tab Ghi nhớ tạm, cái đã lên trạm thì chọn ở Bảng việc, gộp ở đó cũng không vào PR được. */
    sendable: notes.filter((n) => n.note.state === 'open' && (sprintId !== undefined || !n.note.onStation) && !inside.has(n.note.id)),
  };
}
