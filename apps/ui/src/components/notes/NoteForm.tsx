// Ô sửa một ghi nhớ (F15 R36, R39): chữ gõ quá trần thì báo, không tự cắt. Lưu hỏng thì chữ đang gõ vẫn còn (F17 R52).
import { MEMORY_NOTE_LIMITS as MAX, MEMORY_NOTE_OUTCOMES, type MemoryNote, type MemoryNoteContent } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { DialogField } from '../DialogField.tsx';
import { SourceField } from './LessonFields.tsx';
import { charsLeft, LESSON_PARTS, looksLikeSource, NEW_NOTE, type NoteDraft } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';

export type Explain = (err: unknown) => string | undefined;
/** Do `useNoteDrafts` tạo. */
export interface NoteEditing {
  /** Câu nói vì sao lúc này không lưu được: khoá nút Lưu, vẫn giữ ô và chữ đang gõ. Chưa mở ô sửa thì không mở được. */
  locked?: string | undefined;
  drafts: Readonly<Record<string, NoteDraft>>;
  /** Câu cho lỗi của riêng nơi gọi; undefined = dùng câu chung. */
  explain?: Explain | undefined;
  /** null = đóng ô sửa. */
  onDraft(noteId: string, draft: NoteDraft | null): void;
  /** Lưu xong thì tự đóng ô sửa, trừ khi đã gõ tiếp. Trả lỗi thì chữ đang gõ vẫn còn. */
  onSave(noteId: string, draft: NoteDraft, content: MemoryNoteContent): Promise<void>;
}

/** Dòng trống giữ lúc đang gõ, bỏ lúc lưu. */
const filled = (paths: readonly string[]): string[] => paths.map((p) => p.trim()).filter((p) => p !== '');

/** "Áp dụng cho" (R36): mỗi dòng một đường dẫn. Engine kiểm đường dẫn lúc lưu; màn chỉ báo trước phần quá trần. */
function PathsField({ paths, refused, onChange }: { paths: readonly string[]; refused: boolean; onChange(next: string[]): void }) {
  const { t } = useTranslation('f15');
  const error = tooMany(paths) ? t('notes.paths.over', { max: MAX.paths, chars: MAX.path }) : refused ? t('notes.paths.bad') : undefined;
  return <DialogField label={t('detail.paths')} hint={t('notes.paths.hint')} error={error}>{(c) => <textarea {...c} name="paths" rows={2} value={paths.join('\n')} onChange={(e) => onChange(e.target.value.split('\n'))} />}</DialogField>;
}
const tooMany = (paths: readonly string[]): boolean => filled(paths).length > MAX.paths || paths.some((p) => p.trim().length > MAX.path);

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
  const [refused, setRefused] = useState<'paths' | 'source' | null>(null); // ô mà engine không nhận
  const over = (k: 'title' | (typeof LESSON_PARTS)[number], max: number) => (draft[k].length > max ? t('notes.tooLong', { count: draft[k].length, max }) : undefined);
  const left = charsLeft(draft, i18n.language);
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(() => (toMissing ? LESSON_PARTS.find((p) => draft[p].trim() === '') : undefined));
  useEffect(() => {
    if (toMissing) form.current?.querySelector<HTMLElement>(first === undefined ? 'textarea' : `textarea[name="${first}"]`)?.focus();
  }, [toMissing, first]);
  const { source = '' } = edit;
  const bad = (source.trim() !== '' && !looksLikeSource(source)) || draft.title.trim() === '' || draft.title.length > MAX.title || LESSON_PARTS.some((p) => draft[p].length > MAX.text) || tooMany(draft.paths);
  // Đang lưu thì bản mới hơn có thể chính là bản mình vừa gửi.
  const newer = !busy && note.rev > rev;
  const save = async () => {
    setBusy(true);
    setError(null);
    setRefused(null);
    try {
      await editing.onSave(note.id, edit, { ...draft, title: draft.title.trim(), paths: filled(draft.paths) });
    } catch (err) {
      const { code, fieldErrors } = toApiError(err);
      const field = (['paths', 'source'] as const).find((f) => fieldErrors?.[f] !== undefined);
      if (field === undefined || (field === 'source' && note.id !== NEW_NOTE)) setError(editing.explain?.(err) ?? t('notes.saveFailed', { code }));
      else setRefused(field);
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
      <PathsField paths={draft.paths} refused={refused === 'paths'} onChange={(paths) => (setRefused(null), setDraft({ ...draft, paths }))} />
      {note.id === NEW_NOTE && <SourceField adding value={source} refused={refused === 'source'} disabled={busy} onChange={(s) => (setRefused(null), editing.onDraft(note.id, { ...edit, source: s }))} />}
      <p className={left < 0 ? 'sh-warn-line' : 'sh-hint'}>{left < 0 ? t('notes.charsOver', { count: -left }) : t('notes.charsLeft', { count: left })}</p>
      {newer && (
        <div className="sh-card" role="status">
          <p className="sh-warn-line">{t('notes.newer')}</p>
          <p><bdi className="nt-title">{shown(note.content.title)}</bdi></p>
          {LESSON_PARTS.map((p) => <p key={p}>{t(`notes.part.${p}`)}: <bdi>{shown(note.content[p])}</bdi></p>)}
          {note.content.paths.length > 0 && <p>{t('detail.paths')}: <bdi>{shown(note.content.paths.join(', '))}</bdi></p>}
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
