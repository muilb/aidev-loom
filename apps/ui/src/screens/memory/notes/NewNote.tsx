// Thêm ghi nhớ bằng tay (F15 R35, R56; T-15-43): cùng ô sửa với ghi nhớ đã có, kèm ô "Nguồn" không bắt buộc.
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { blankNote } from '../../../components/notes/blank-note.ts';
import { NEW_NOTE, type NoteDraft } from '../../../components/notes/lesson-pick.ts';
import { NoteForm, type NoteEditing } from '../../../components/notes/NoteForm.tsx';

export function NewNote({ projectId, draft, editing, onCancel }: { projectId: string; draft: NoteDraft; editing: NoteEditing; onCancel(): void }) {
  const { t } = useTranslation('f15');
  const box = useRef<HTMLElement>(null);
  useEffect(() => void box.current?.querySelector<HTMLElement>('[name="title"]')?.focus(), []);
  const onDraft: NoteEditing['onDraft'] = (id, next) => (editing.onDraft(id, next), next === null && onCancel());
  return (
    <article ref={box} className="nt-detail" aria-label={t('notes.add')} tabIndex={-1}>
      <h2>{t('notes.add')}</h2>
      <NoteForm note={blankNote(projectId, NEW_NOTE)} edit={draft} editing={{ ...editing, onDraft }} />
    </article>
  );
}
