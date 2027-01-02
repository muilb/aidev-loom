// Màn xem trước (F15 R39): đúng chữ sẽ ghi vào từng file, chỗ còn thiếu, và phần sửa được của từng bài học. Nơi gọi dựng lại bản xem trước sau mỗi thay đổi.
import { useTranslation } from 'react-i18next';
import { Body } from '../HiddenText.tsx';
import { LessonFields, type LessonEditing } from './LessonFields.tsx';
import { Parts } from './NoteDetail.tsx';
import { fileRows, filesInPr, fixInNote, notReady, type FileRow, type LessonProblem, type LessonsPreview, type Pick, type PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import './notes.css';

export interface LessonPreviewProps extends LessonEditing {
  preview: LessonsPreview;
  notes: readonly PickNote[];
  pick: Pick;
  /** Các bài học sẽ vào PR. Lúc đầu là `startTaken(preview)`. */
  taken: ReadonlySet<string>;
  onTake(noteId: string, on: boolean): void;
  /** Mã của bài học hoặc đường dẫn của file (`FileRow.key`). */
  openId: string;
  onOpen(key: string): void;
  /** Về danh sách, mở đúng ghi nhớ này với ô sửa mở sẵn (`draftToFill`). Giữ nguyên `pick`, `edits`, `taken`. */
  onEditNote?: ((noteId: string) => void) | undefined;
}

/** Mục cũ có thể nằm trong thư mục con: giữ phần đó để không lẫn hai file cùng tên. */
const nameOf = (path: string): string => shown(path.slice('.aidev/memory/'.length, -'.md'.length));

function FileLine({ row: { key, file, noteId }, p }: { row: FileRow; p: LessonPreviewProps }) {
  const { t } = useTranslation('f15');
  const name = nameOf(file.path);
  return (
    <li className="nt-row" data-open={key === p.openId || undefined}>
      {noteId === undefined ? <span className="nt-auto" aria-hidden="true" /> : <input type="checkbox" aria-label={t('notes.take', { file: name })} checked={p.taken.has(noteId)} onChange={(e) => p.onTake(noteId, e.target.checked)} />}
      <button type="button" className="nt-open" aria-current={key === p.openId ? 'true' : undefined} onClick={() => p.onOpen(key)}>
        <bdi className="nt-title">{name}</bdi>
        <span className="nt-badges">
          <span className="sh-badge">{t(`notes.change.${file.change}`)}</span>
          {file.noteIds.length === 0 && <span className="sh-badge">{t('notes.index')}</span>}
          {noteId !== undefined && p.preview.cuts?.some((c) => c.noteId === noteId) && <span className="sh-badge" data-tone="warn">{t('notes.cut.badge')}</span>}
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

type SummaryProps = { [K in 'preview' | 'notes' | 'pick' | 'taken' | 'edits']: LessonPreviewProps[K] };
/** Dòng cạnh nút "Tạo PR": bao nhiêu file vào PR, bao nhiêu ghi nhớ chưa vào được và chúng đi đâu. */
export function LessonSummary({ preview, notes, pick, taken, edits }: SummaryProps) {
  const { t } = useTranslation('f15');
  const waiting = notReady(pick, notes, preview, edits).length;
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
  const all = fileRows(p.preview);
  const file = all.find((r) => r.key === p.openId)?.file;
  const item = p.notes.find((n) => n.note.id === p.openId);
  const cuts = (p.preview.cuts ?? []).filter((c) => c.noteId === p.openId);
  const rows = notReady(p.pick, p.notes, p.preview, p.edits);
  const codes = rows.find((r) => r.noteId === p.openId)?.codes ?? [];
  const going = filesInPr(p.preview, p.taken).length;
  return (
    <div className="nt-panes">
      <div className="nt-list">
        <section className="nt-group" aria-label={t('notes.files', { count: going })}>
          <h3>{t('notes.files', { count: going })}</h3>
          <ul>{all.map((r) => <FileLine key={r.key} row={r} p={p} />)}</ul>
          {going > 0 && <p className="sh-hint">{t('notes.unsigned')}</p>}
        </section>
        <Missing p={p} rows={rows} />
      </div>
      <div className="nt-detail">
        {item && <h2><bdi>{shown(textOf(item.note).title)}</bdi></h2>}
        {item && codes.length > 0 && <p className="sh-warn-line">{reasons(codes)}</p>}
        {cuts.length > 0 && <p className="sh-warn-line">{t('notes.cut.line', { items: cuts.map((c) => t(`notes.cut.${c.field}`, { count: c.count })).join(', ') })}</p>}
        {item && !file && <Parts note={item.note} />}
        {item && p.onEditNote && (fixInNote(codes) || file?.hidden === true) && <div className="nt-actions"><button type="button" className="sh-btn" onClick={() => p.onEditNote?.(item.note.id)}>{t('notes.editThis')}</button></div>}
        {item && <LessonFields key={item.note.id} item={item} file={file?.path} codes={codes} p={p} />}
        {file && (
          <section className="nt-file">
            <h3><code><bdi>{shown(file.path)}</bdi></code></h3>
            <Body text={file.text} />
          </section>
        )}
      </div>
    </div>
  );
}
