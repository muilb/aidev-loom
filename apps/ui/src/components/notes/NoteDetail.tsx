// Khung chi tiết một ghi nhớ tạm (F15 R36, R38, §5): đọc, sửa, gộp. Nơi gọi lưu và thêm nút riêng qua `actions`.
import type { MemoryNote } from '@aidev/contracts';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../PrLink.tsx';
import { justChanged, LESSON_PARTS, missingParts, prNumber, type Pick, type PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import { NoteForm, type NoteEditing } from './NoteForm.tsx';
import './notes.css';

export interface NoteDetailProps {
  item: PickNote;
  /** Các ghi nhớ đang nằm trong cái này (`mergedNotes`). */
  merged?: readonly PickNote[];
  onUnmerge?(id: string): void;
  /** Các ghi nhớ có thể nhận cái này (`mergeTargets`); vắng = không gộp được ở màn này. */
  targets?: readonly PickNote[];
  onMerge?(target: string): void;
  /** Để biết ghi nhớ nào người khác vừa sửa, kể cả cái đã gộp: phải đọc lại mới xem trước được (F17 R52). Vắng = không hỏi. */
  pick?: Pick | undefined;
  onReviewed?(note: MemoryNote): void;
  /** Vắng = chỉ đọc. */
  editing?: NoteEditing | undefined;
  actions?: ReactNode;
}

export function Parts({ note }: { note: MemoryNote }) {
  const { t } = useTranslation('f15');
  const what = useNoteText()(note).what;
  const missing = missingParts(note);
  return (
    <dl className="nt-parts">
      {LESSON_PARTS.map((p) => (
        <div key={p}>
          <dt>{t(`notes.part.${p}`)}</dt>
          <dd>{missing.includes(p) ? <span className="sh-warn-line">{t('notes.empty')}</span> : <bdi>{shown(p === 'what' ? what : note.content[p])}</bdi>}</dd>
        </div>
      ))}
    </dl>
  );
}

function From({ item }: { item: PickNote }) {
  const { t } = useTranslation('f15');
  const { content, source } = item.note;
  const from = item.from ?? [];
  const pr = source.prUrl === null ? null : prNumber(source.prUrl);
  return (
    <dl className="nt-from">
      {content.paths.length > 0 && <div><dt>{t('detail.paths')}</dt><dd>{content.paths.map((p) => <code key={p}><bdi>{shown(p)}</bdi></code>)}</dd></div>}
      {content.tags.length > 0 && <div><dt>{t('detail.tags')}</dt><dd>{content.tags.map((g) => <span key={g}>#<bdi>{shown(g)}</bdi></span>)}</dd></div>}
      <div>
        <dt>{t('notes.from')}</dt>
        <dd>
          {from.map((f) => <bdi key={f}>{shown(f)}</bdi>)}
          {source.prUrl !== null && <PrLink url={source.prUrl} label={pr === null ? undefined : t('notes.pr', { number: pr })} />}
          {from.length === 0 && source.prUrl === null && t(`notes.origin.${item.note.origin}`)}
          {item.note.lesson?.source !== undefined && <bdi>{shown(item.note.lesson.source)}</bdi>}
        </dd>
      </div>
      {(item.wanted ?? []).length > 0 && <div><dt>{t('notes.wantedBy')}</dt><dd>{item.wanted?.map((w) => <bdi key={w}>{shown(w)}</bdi>)}</dd></div>}
    </dl>
  );
}

function Merge({ targets, onMerge }: { targets: readonly PickNote[]; onMerge(target: string): void }) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  if (targets.length === 0) return null;
  return (
    <select className="sh-input" aria-label={t('notes.merge')} value="" onChange={(e) => onMerge(e.target.value)}>
      <option value="" disabled>{t('notes.merge')}</option>
      {targets.map((n) => <option key={n.note.id} value={n.note.id}>{shown(textOf(n.note).title)}</option>)}
    </select>
  );
}

function Changed({ note, pick, onReviewed }: { note: MemoryNote; pick: Pick | undefined; onReviewed: ((note: MemoryNote) => void) | undefined }) {
  const { t } = useTranslation('f15');
  if (pick === undefined || !justChanged(pick, note)) return null;
  return (
    <p className="sh-warn-line nt-changed" role="status">
      {t('notes.changedHint')} {onReviewed && <button type="button" className="sh-btn" onClick={() => onReviewed(note)}>{t('notes.reviewed')}</button>}
    </p>
  );
}

function Merged({ merged, onUnmerge, pick, onReviewed }: { merged: readonly PickNote[]; onUnmerge: ((id: string) => void) | undefined; pick: Pick | undefined; onReviewed: ((note: MemoryNote) => void) | undefined }) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  if (merged.length === 0) return null;
  return (
    <section className="nt-merged">
      <h3>{t('notes.mergedTitle')}</h3>
      {merged.map(({ note }) => (
        <div key={note.id} className="sh-card">
          <p><bdi className="nt-title">{shown(textOf(note).title)}</bdi>{onUnmerge && <button type="button" className="sh-btn" onClick={() => onUnmerge(note.id)}>{t('notes.unmerge')}</button>}</p>
          <Changed note={note} pick={pick} onReviewed={onReviewed} />
          <Parts note={note} />
        </div>
      ))}
    </section>
  );
}

/** Mỗi ghi nhớ một khung riêng: lỗi lưu và chỗ đặt con trỏ của ghi nhớ trước không theo sang. */
export const NoteDetail = (props: NoteDetailProps) => <Detail key={props.item.note.id} {...props} />;

function Detail({ item, merged = [], onUnmerge, targets = [], onMerge, pick, onReviewed, editing, actions }: NoteDetailProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const { note } = item;
  const text = textOf(note);
  const edit = editing?.drafts[note.id];
  const box = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(edit !== undefined);
  useEffect(() => {
    // Ô sửa vừa mở hay vừa đóng: nút vừa bấm đã mất (NFR-09). Con trỏ đã ở chỗ khác thì không kéo về.
    const now = edit !== undefined;
    if (was.current !== now && document.activeElement === document.body) (now ? box.current?.querySelector<HTMLElement>('[name="title"]') : (button.current ?? box.current))?.focus();
    was.current = now;
  }, [edit]);
  /** Nút biến mất sau khi bấm: đưa con trỏ về khung trước. */
  const leaving = <T,>(fn: ((x: T) => void) | undefined) => fn && ((x: T) => (box.current?.focus(), fn(x)));
  return (
    <article ref={box} className="nt-detail" aria-label={shown(text.title)} tabIndex={-1}>
      <h2><bdi>{shown(text.title)}</bdi> <span className="sh-badge">{t(`notes.outcome.${note.content.outcome}`)}</span></h2>
      <Changed note={note} pick={pick} onReviewed={edit ? undefined : leaving(onReviewed)} />
      {edit && editing ? (
        <NoteForm note={note} edit={edit} editing={editing} />
      ) : (
        <>
          <div className="nt-facts">
            <Parts note={note} />
            <From item={item} />
          </div>
          <div className="nt-actions">
            {editing && editing.locked === undefined && <button ref={button} type="button" className="sh-btn" onClick={() => editing.onDraft(note.id, { rev: note.rev, content: null })}>{t('notes.edit')}</button>}
            {onMerge && <Merge targets={targets} onMerge={onMerge} />}
            {actions}
          </div>
        </>
      )}
      <Merged merged={merged} onUnmerge={leaving(onUnmerge)} pick={pick} onReviewed={leaving(onReviewed)} />
    </article>
  );
}
