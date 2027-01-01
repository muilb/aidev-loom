// Ô sửa một ghi nhớ (F15 R36, R39): chữ gõ quá trần thì báo, không tự cắt. Lưu hỏng thì chữ đang gõ vẫn còn (F17 R52).
import { MEMORY_NOTE_LIMITS as MAX, MEMORY_NOTE_OUTCOMES, type MemoryNote, type MemoryNoteContent } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { DialogField } from '../DialogField.tsx';
import { charsLeft, LESSON_PARTS } from './lesson-pick.ts';
import { shown } from './note-text.ts';

export interface NoteFormProps {
  note: MemoryNote;
  start: MemoryNoteContent;
  onSave(content: MemoryNoteContent, rev: number): Promise<void>;
  onCancel(): void;
  /** Mở để điền chỗ thiếu: con trỏ vào ô trống đầu tiên. */
  toMissing?: boolean | undefined;
}

export function NoteForm({ note, start, onSave, onCancel, toMissing = false }: NoteFormProps) {
  const { t, i18n } = useTranslation('f15');
  const [draft, setDraft] = useState(start);
  // Bản người dùng đang dựa vào. Có bản mới hơn thì hiện bản đó, người sửa đọc rồi lưu lại.
  const [rev, setRev] = useState(note.rev);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = (k: 'title' | (typeof LESSON_PARTS)[number], max: number) => (draft[k].length > max ? t('notes.tooLong', { count: draft[k].length, max }) : undefined);
  const left = charsLeft(draft, i18n.language);
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(() => (toMissing ? LESSON_PARTS.find((p) => start[p].trim() === '') : undefined));
  useEffect(() => {
    if (toMissing) form.current?.querySelector<HTMLElement>(first === undefined ? 'textarea' : `textarea[name="${first}"]`)?.focus();
  }, [toMissing, first]);
  const bad = draft.title.trim() === '' || draft.title.length > MAX.title || LESSON_PARTS.some((p) => draft[p].length > MAX.text);
  const newer = note.rev > rev;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...draft, title: draft.title.trim() }, rev);
    } catch (err) {
      setError(t('notes.saveFailed', { code: toApiError(err).code }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form ref={form} className="nt-form" onSubmit={(e) => { e.preventDefault(); if (!bad && !busy && !newer) void save(); }}>
      <fieldset className="sh-field">
        <legend>{t('notes.kind')}</legend>
        {MEMORY_NOTE_OUTCOMES.map((o) => <label key={o}><input type="radio" name="outcome" checked={draft.outcome === o} onChange={() => setDraft({ ...draft, outcome: o })} /> {t(`notes.outcome.${o}`)}</label>)}
      </fieldset>
      <DialogField label={t('notes.title')} error={over('title', MAX.title)}>{(c) => <input {...c} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</DialogField>
      {LESSON_PARTS.map((p) => (
        <DialogField key={p} label={t(`notes.part.${p}`)} error={over(p, MAX.text)}>{(c) => <textarea {...c} name={p} rows={3} value={draft[p]} onChange={(e) => setDraft({ ...draft, [p]: e.target.value })} />}</DialogField>
      ))}
      <p className={left < 0 ? 'sh-warn-line' : 'sh-hint'}>{left < 0 ? t('notes.charsOver', { count: -left }) : t('notes.charsLeft', { count: left })}</p>
      {newer && (
        <div className="sh-card" role="status">
          <p className="sh-warn-line">{t('notes.newer')}</p>
          <p><bdi className="nt-title">{shown(note.content.title)}</bdi></p>
          {LESSON_PARTS.map((p) => <p key={p}>{t(`notes.part.${p}`)}: <bdi>{shown(note.content[p])}</bdi></p>)}
          <button type="button" className="sh-btn" onClick={() => setRev(note.rev)}>{t('notes.keepMine')}</button>
        </div>
      )}
      {error !== null && <p className="sh-error-line" role="alert">{error}</p>}
      <div className="nt-actions">
        <button type="submit" className="sh-btn sh-btn-primary" disabled={bad || busy || newer}>{t('notes.save')}</button>
        <button type="button" className="sh-btn" disabled={busy} onClick={onCancel}>{t('notes.cancel')}</button>
      </div>
    </form>
  );
}
