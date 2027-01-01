// Chữ đang gõ của các ghi nhớ (F15 R38, F17 R52), nằm ở kho nháp của cửa sổ: mở ghi nhớ khác, đổi project hay qua màn khác không mất, và không lưu
// nhầm sang ghi nhớ khác.
import type { MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import { useDraft } from '../../shell/drafts.ts';
import { afterSave, type NoteDraft } from './lesson-pick.ts';
import type { NoteEditing } from './NoteForm.tsx';

const NONE: Readonly<Record<string, NoteDraft>> = {};

/**
 * `key`: khoá trong kho nháp, riêng cho mỗi màn và project. `save` trả ghi nhớ sau khi lưu. Ghi nhớ mới thì mã trả về khác mã của ô đang thêm: chữ gõ
 * tiếp trong lúc lưu chuyển sang ghi nhớ vừa tạo, để lưu lần nữa là sửa nó chứ không thêm cái thứ hai.
 */
export function useNoteDrafts(key: string, save: (noteId: string, content: MemoryNoteContent, rev: number) => Promise<MemoryNote>): NoteEditing {
  const all = useDraft(key, NONE);
  const put = (id: string, next: (old: NoteDraft | undefined) => NoteDraft | null, to = id) =>
    all.set(({ [id]: old, ...rest }) => {
      const draft = next(old);
      return draft ? { ...rest, [to]: draft } : rest;
    });
  return {
    drafts: all.value,
    onDraft: (id, draft) => put(id, () => draft),
    onSave: async (id, sent, content) => {
      const note = await save(id, content, sent.rev);
      put(id, (now) => afterSave(now, sent, note), note.id);
    },
  };
}
