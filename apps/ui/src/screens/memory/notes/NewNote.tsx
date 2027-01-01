// Thêm ghi nhớ bằng tay (F15 R35, R56; T-15-43): cùng ô sửa với ghi nhớ đã có, kèm ô "Nguồn" không bắt buộc.
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { MemoryNote } from '@aidev/contracts';
import { NEW_NOTE, type NoteDraft } from '../../../components/notes/lesson-pick.ts';
import { NoteForm, type NoteEditing } from '../../../components/notes/NoteForm.tsx';

const blank = (projectId: string): MemoryNote => ({
  id: NEW_NOTE, projectId, origin: 'user', state: 'open', rev: 1, edited: false, stop: null, lesson: null, onStation: false, createdAt: 0, decidedAt: null,
  source: { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null },
  content: { outcome: 'success', title: '', what: '', why: '', next: '', paths: [], tags: [] },
});

export function NewNote({ projectId, draft, editing }: { projectId: string; draft: NoteDraft; editing: NoteEditing }) {
  const { t } = useTranslation('f15');
  const box = useRef<HTMLElement>(null);
  useEffect(() => void box.current?.querySelector<HTMLElement>('[name="title"]')?.focus(), []);
  return (
    <article ref={box} className="nt-detail" aria-label={t('notes.add')} tabIndex={-1}>
      <h2>{t('notes.add')}</h2>
      <NoteForm note={blank(projectId)} edit={draft} editing={editing} />
    </article>
  );
}
