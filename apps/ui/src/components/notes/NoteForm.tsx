// Ô sửa một ghi nhớ (F15 R36, R39): chữ gõ quá trần thì báo, không tự cắt. Lưu hỏng thì chữ đang gõ vẫn còn (F17 R52).
import { MEMORY_NOTE_LIMITS as MAX, MEMORY_NOTE_OUTCOMES, type MemoryNote, type MemoryNoteContent } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { DialogField } from '../DialogField.tsx';
import { charsLeft, LESSON_PARTS, type NoteDraft } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';

/** Do `useNoteDrafts` tạo. */
export interface NoteEditing {
  /** Câu nói vì sao lúc này không lưu được: khoá nút Lưu, vẫn giữ ô và chữ đang gõ. Chưa mở ô sửa thì không mở được. */
  locked?: string | undefined;
  drafts: Readonly<Record<string, NoteDraft>>;
  /** null = đóng ô sửa. */
  onDraft(noteId: string, draft: NoteDraft | null): void;
  /** Lưu xong thì tự đóng ô sửa, trừ khi đã gõ tiếp. Trả lỗi thì chữ đang gõ vẫn còn. */
  onSave(noteId: string, draft: NoteDraft, content: MemoryNoteContent): Promise<void>;
}

/** Dùng qua `NoteDetail`, nơi đặt `key` theo ghi nhớ. */
export function NoteForm({ note, edit, editing }: { note: MemoryNote; edit: NoteDraft; editing: NoteEditing }) {
  const { t, i18n } = useTranslation('f15');
  const text = useNoteText()(note);
  const draft = edit.content ?? { ...note.content, ...text };
  const setDraft = (content: MemoryNoteContent) => editing.onDraft(note.id, { ...edit, content });
  // `rev` là bản người dùng đang dựa vào. Có bản mới hơn thì hiện bản đó, người sửa đọc rồi lưu lại.
  const { rev, toMissing = false } = edit;
  const { locked } = editing;
  const stuck = locked !== undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = (k: 'title' | (typeof LESSON_PARTS)[number], max: number) => (draft[k].length > max ? t('notes.tooLong', { count: draft[k].length, max }) : undefined);
  const left = charsLeft(draft, i18n.language);
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(() => (toMissing ? LESSON_PARTS.find((p) => draft[p].trim() === '') : undefined));
  useEffect(() => {
    if (toMissing) form.current?.querySelector<HTMLElement>(first === undefined ? 'textarea' : `textarea[name="${first}"]`)?.focus();
  }, [toMissing, first]);
  const bad = draft.title.trim() === '' || draft.title.length > MAX.title || LESSON_PARTS.some((p) => draft[p].length > MAX.text);
  // Đang lưu thì bản mới hơn có thể chính là bản mình vừa gửi.
  const newer = !busy && note.rev > rev;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await editing.onSave(note.id, edit, { ...draft, title: draft.title.trim() });
    } catch (err) {
      setError(t('notes.saveFailed', { code: toApiError(err).code }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form ref={form} className="nt-form" onSubmit={(e) => { e.preventDefault(); if (!bad && !busy && !newer && !stuck) void save(); }}>
      <fieldset className="sh-field">
        <legend>{t('notes.kind')}</legend>
        {MEMORY_NOTE_OUTCOMES.map((o) => <label key={o}><input type="radio" name="outcome" checked={draft.outcome === o} onChange={() => setDraft({ ...draft, outcome: o })} /> {t(`notes.outcome.${o}`)}</label>)}
      </fieldset>
      <DialogField label={t('notes.title')} error={over('title', MAX.title)}>{(c) => <input {...c} name="title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</DialogField>
      {LESSON_PARTS.map((p) => (
        <DialogField key={p} label={t(`notes.part.${p}`)} error={over(p, MAX.text)}>{(c) => <textarea {...c} name={p} rows={3} value={draft[p]} onChange={(e) => setDraft({ ...draft, [p]: e.target.value })} />}</DialogField>
      ))}
      <p className={left < 0 ? 'sh-warn-line' : 'sh-hint'}>{left < 0 ? t('notes.charsOver', { count: -left }) : t('notes.charsLeft', { count: left })}</p>
      {newer && (
        <div className="sh-card" role="status">
          <p className="sh-warn-line">{t('notes.newer')}</p>
          <p><bdi className="nt-title">{shown(note.content.title)}</bdi></p>
          {LESSON_PARTS.map((p) => <p key={p}>{t(`notes.part.${p}`)}: <bdi>{shown(note.content[p])}</bdi></p>)}
          <button type="button" className="sh-btn" disabled={stuck} onClick={() => editing.onDraft(note.id, { ...edit, content: draft, rev: note.rev })}>{t('notes.keepMine')}</button>
        </div>
      )}
      {stuck && <p className="sh-warn-line" role="status">{locked}</p>}
      {error !== null && <p className="sh-error-line" role="alert">{error}</p>}
      <div className="nt-actions">
        <button type="submit" className="sh-btn sh-btn-primary" disabled={bad || busy || newer || stuck}>{t('notes.save')}</button>
        <button type="button" className="sh-btn" disabled={busy} onClick={() => editing.onDraft(note.id, null)}>{t('notes.cancel')}</button>
      </div>
    </form>
  );
}
