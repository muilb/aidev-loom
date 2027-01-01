// Màn xem trước (F15 R39): đúng chữ sẽ ghi vào từng file, chỗ còn thiếu, và phần sửa được của từng bài học. Nơi gọi dựng lại bản xem trước sau mỗi thay đổi.
import { useTranslation } from 'react-i18next';
import { Body } from '../HiddenText.tsx';
import { LessonFields, type LessonEditing } from './LessonFields.tsx';
import { Parts } from './NoteDetail.tsx';
import { filesInPr, fixInNote, notReady, type LessonProblem, type LessonsPreview, type Pick, type PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import './notes.css';

type PreviewFile = LessonsPreview['files'][number];

export interface LessonPreviewProps extends LessonEditing {
  preview: LessonsPreview;
  notes: readonly PickNote[];
  pick: Pick;
  /** Các bài học sẽ vào PR. File có ký tự ẩn thì nơi gọi không đưa vào sẵn. */
  taken: ReadonlySet<string>;
  onTake(noteId: string, on: boolean): void;
  openId: string;
  onOpen(noteId: string): void;
  /** Về danh sách, mở đúng ghi nhớ này với ô sửa mở sẵn. Giữ nguyên `pick`, `edits`, `taken`. */
  onEditNote(noteId: string): void;
}

/** Mục cũ có thể nằm trong thư mục con: giữ phần đó để không lẫn hai file cùng tên. */
const nameOf = (path: string): string => path.slice('.aidev/memory/'.length, -'.md'.length);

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
          {note !== undefined && p.preview.cuts?.some((c) => c.noteId === note) && <span className="sh-badge" data-tone="warn">{t('notes.cut.badge')}</span>}
          {file.hidden && <span className="sh-badge" data-tone="danger">{t('notes.hidden')}</span>}
        </span>
      </button>
    </li>
  );
}

function useReasons() {
  const { t } = useTranslation('f15');
  return (codes: readonly LessonProblem[]): string => codes.map((c) => t(`notes.problem.${c}`)).join(' · ');
}

function Missing({ p, rows }: { p: LessonPreviewProps; rows: ReturnType<typeof notReady> }) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const reasons = useReasons();
  if (rows.length === 0) return null;
  return (
    <section className="nt-group" aria-label={t('notes.notReady', { count: rows.length })}>
      <h3>{t('notes.notReady', { count: rows.length })}</h3>
      <ul>
        {rows.map(({ noteId, codes }) => {
          const item = p.notes.find((n) => n.note.id === noteId);
          return (
            <li key={noteId} className="nt-row" data-open={noteId === p.openId || undefined}>
              <span className="nt-auto" aria-hidden="true" />
              <button type="button" className="nt-open" aria-current={noteId === p.openId ? 'true' : undefined} onClick={() => p.onOpen(noteId)}>
                <bdi className="nt-title">{item ? shown(textOf(item.note).title) : noteId}</bdi>
                <span className="sh-warn-line">{reasons(codes)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Dòng cạnh nút "Tạo PR": bao nhiêu file vào PR, bao nhiêu ghi nhớ chưa vào được và chúng đi đâu. */
export function LessonSummary({ preview, notes, pick, taken }: Omit<LessonPreviewProps, Exclude<keyof LessonPreviewProps, 'preview' | 'notes' | 'pick' | 'taken'>>) {
  const { t } = useTranslation('f15');
  const waiting = notReady(pick, notes, preview).length;
  return (
    <p className="nt-summary sh-hint" role="status">
      {t('notes.inPr', { count: filesInPr(preview, taken).length })}
      {waiting > 0 && ` · ${t('notes.waiting', { count: waiting })}`}
      {waiting > 0 && <span>{t('notes.stays')}</span>}
    </p>
  );
}

export function LessonPreview(p: LessonPreviewProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const reasons = useReasons();
  const file = p.preview.files.find((f) => (f.noteIds[0] ?? f.path) === p.openId);
  const item = p.notes.find((n) => n.note.id === p.openId);
  const cuts = (p.preview.cuts ?? []).filter((c) => c.noteId === p.openId);
  const rows = notReady(p.pick, p.notes, p.preview);
  const codes = rows.find((r) => r.noteId === p.openId)?.codes ?? [];
  const going = filesInPr(p.preview, p.taken).length;
  return (
    <div className="nt-panes">
      <div className="nt-list">
        <section className="nt-group" aria-label={t('notes.files', { count: going })}>
          <h3>{t('notes.files', { count: going })}</h3>
          <ul>{p.preview.files.map((f) => <FileRow key={f.path} file={f} p={p} />)}</ul>
        </section>
        <Missing p={p} rows={rows} />
      </div>
      <div className="nt-detail">
        {item && <h2><bdi>{shown(textOf(item.note).title)}</bdi></h2>}
        {item && codes.length > 0 && <p className="sh-warn-line">{reasons(codes)}</p>}
        {cuts.length > 0 && <p className="sh-warn-line">{t('notes.cut.line', { items: cuts.map((c) => t(`notes.cut.${c.field}`, { count: c.count })).join(', ') })}</p>}
        {item && !file && <Parts note={item.note} />}
        {item && fixInNote(codes) && <div className="nt-actions"><button type="button" className="sh-btn" onClick={() => p.onEditNote(item.note.id)}>{t('notes.editThis')}</button></div>}
        {item && <LessonFields key={item.note.id} item={item} file={file?.path} codes={codes} p={p} />}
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
