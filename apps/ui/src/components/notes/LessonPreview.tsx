// Màn xem trước (F15 R39): đúng chữ sẽ ghi vào từng file, chỗ còn thiếu, và phần sửa được của từng bài học. Nơi gọi dựng lại bản xem trước sau mỗi thay đổi.
import type { ApiOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body } from '../HiddenText.tsx';
import { LessonFields, type LessonEditing } from './LessonFields.tsx';
import { Parts } from './NoteDetail.tsx';
import type { PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import './notes.css';

export type LessonsPreview = ApiOutput<'memory.lessons.preview'>;
type PreviewFile = LessonsPreview['files'][number];
type Problem = { noteId: string; text: string };

export interface LessonPreviewProps extends LessonEditing {
  preview: LessonsPreview;
  /** Các ghi nhớ đã chọn, kể cả cái còn thiếu. */
  notes: readonly PickNote[];
  /** Các bài học sẽ vào PR. File có ký tự ẩn thì nơi gọi không đưa vào sẵn. */
  taken: ReadonlySet<string>;
  onTake(noteId: string, on: boolean): void;
  openId: string;
  onOpen(noteId: string): void;
  /** Các ghi nhớ còn thiếu, đã viết thành câu. */
  problems: readonly Problem[];
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1, -'.md'.length);

function FileRow({ file, p }: { file: PreviewFile; p: LessonPreviewProps }) {
  const { t } = useTranslation('f15');
  const note = file.noteIds[0];
  const key = note ?? file.path;
  return (
    <li className="nt-row" data-open={key === p.openId || undefined}>
      {note === undefined ? <span className="nt-auto" aria-hidden="true" /> : <input type="checkbox" aria-label={t('notes.take', { file: nameOf(file.path) })} checked={p.taken.has(note)} onChange={(e) => p.onTake(note, e.target.checked)} />}
      <button type="button" className="nt-open" aria-current={key === p.openId ? 'true' : undefined} onClick={() => p.onOpen(key)}>
        <bdi className="nt-title">{nameOf(file.path)}</bdi>
        <span className="nt-badges">
          <span className="sh-badge">{t(`notes.change.${file.change}`)}</span>
          {note === undefined && <span className="sh-badge">{t('notes.index')}</span>}
          {file.hidden && <span className="sh-badge" data-tone="danger">{t('notes.hidden')}</span>}
        </span>
      </button>
    </li>
  );
}

function Missing({ p }: { p: LessonPreviewProps }) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  if (p.problems.length === 0) return null;
  return (
    <section className="nt-group" aria-label={t('notes.notReady', { count: p.problems.length })}>
      <h3>{t('notes.notReady', { count: p.problems.length })}</h3>
      <ul>
        {p.problems.map(({ noteId, text }) => {
          const item = p.notes.find((n) => n.note.id === noteId);
          return (
            <li key={noteId} className="nt-row" data-open={noteId === p.openId || undefined}>
              <span className="nt-auto" aria-hidden="true" />
              <button type="button" className="nt-open" aria-current={noteId === p.openId ? 'true' : undefined} onClick={() => p.onOpen(noteId)}>
                <bdi className="nt-title">{item ? shown(textOf(item.note).title) : noteId}</bdi>
                <span className="sh-warn-line">{text}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LessonPreview(p: LessonPreviewProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const file = p.preview.files.find((f) => (f.noteIds[0] ?? f.path) === p.openId);
  const item = p.notes.find((n) => n.note.id === p.openId);
  return (
    <div className="nt-panes">
      <div className="nt-list">
        <section className="nt-group" aria-label={t('notes.files', { count: p.preview.files.length })}>
          <h3>{t('notes.files', { count: p.preview.files.length })}</h3>
          <ul>{p.preview.files.map((f) => <FileRow key={f.path} file={f} p={p} />)}</ul>
        </section>
        <Missing p={p} />
      </div>
      <div className="nt-detail">
        {item && <h2><bdi>{shown(textOf(item.note).title)}</bdi></h2>}
        {item && !file && <Parts note={item.note} />}
        {item && <LessonFields key={item.note.id} item={item} file={file?.path} p={p} />}
        {file && (
          <section className="nt-file">
            <h3><code><bdi>{file.path}</bdi></code></h3>
            <Body text={file.text} />
          </section>
        )}
      </div>
    </div>
  );
}
