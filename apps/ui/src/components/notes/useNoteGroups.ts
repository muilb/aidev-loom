// Nhận và tách các nhóm AI gợi ý (F15 R38; T-15-44), cho tab Ghi nhớ tạm và màn Đóng sprint: chữ gộp ghi vào một ghi nhớ của nhóm, các cái còn lại gộp vào đó.
import type { Dispatch, SetStateAction } from 'react';
import type { MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import { mergedIds, mergeInto, restorePick, review, type Pick, type PickNote } from './lesson-pick.ts';
import { useNoteText } from './note-text.ts';
import { liveGroups, useGrouping, type NoteGroup } from './useGrouping.ts';

export interface NoteGroupsInput {
  projectId: string;
  sprintId?: string;
  notes: readonly PickNote[];
  /** null = chưa ở màn chọn. */
  pick: Pick | null;
  setPick: Dispatch<SetStateAction<Pick | null>>;
  save(noteId: string, content: MemoryNoteContent, rev: number): Promise<MemoryNote>;
}

export function useNoteGroups({ projectId, sprintId, notes, pick, setPick, save }: NoteGroupsInput) {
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
    api.put(g, { ...g, undo: { target: target.id, rev: saved.rev, before: { ...target.content, ...textOf(target) }, pick } });
  };
  const undo = async (g: NoteGroup) => {
    if (!g.undo) return;
    const { target: id, rev, before, pick: was } = g.undo;
    // Đã sửa tiếp thì giữ chữ đó, chỉ tách.
    const saved = byId(id)?.rev === rev ? await save(id, before, rev) : null;
    setPick((old) => old && restorePick(saved ? review(old, saved) : old, was, g.noteIds));
    api.put(g, null);
  };
  return {
    api, ...liveGroups(api.state, notes, inside), targetOf, accept, undo,
    skip: (g: NoteGroup) => api.put(g, null),
    /** Cái đang nằm trong cái khác thì không gửi riêng. */
    sendable: notes.filter((n) => n.note.state === 'open' && !inside.has(n.note.id)),
  };
}
