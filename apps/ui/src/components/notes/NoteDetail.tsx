// Khung chi tiết một ghi nhớ tạm (F15 R36, R38, §5): đọc, sửa, gộp. Nơi gọi lưu và thêm nút riêng qua `actions`.
import type { MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../PrLink.tsx';
import { LESSON_PARTS, missingParts, prNumber, type PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import { NoteForm } from './NoteForm.tsx';
import './notes.css';

export interface NoteDetailProps {
  item: PickNote;
  /** Các ghi nhớ đã gộp vào cái này. */
  merged?: readonly PickNote[];
  onUnmerge?(id: string): void;
  /** Các ghi nhớ có thể nhận cái này; vắng = không gộp được ở màn này. */
  targets?: readonly PickNote[];
  onMerge?(target: string): void;
  /** Người khác vừa sửa: phải xem lại (F17 R52). */
  changed?: boolean;
  onReviewed?(): void;
  /** `rev`: bản người dùng đã thấy lúc bắt đầu sửa. Vắng = chỉ đọc. Trả lỗi thì chữ đang gõ vẫn còn. */
  onSave?(content: MemoryNoteContent, rev: number): Promise<void>;
  /** Tới từ "Sửa ghi nhớ này" ở màn xem trước: ô sửa mở sẵn. Nơi gọi đặt `key` theo ghi nhớ. */
  startEditing?: boolean;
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
          {from.length === 0 && source.prUrl === null && t('notes.byHand')}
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

function Merged({ merged, onUnmerge }: { merged: readonly PickNote[]; onUnmerge: ((id: string) => void) | undefined }) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  if (merged.length === 0) return null;
  return (
    <section className="nt-merged">
      <h3>{t('notes.mergedTitle')}</h3>
      {merged.map(({ note }) => (
        <div key={note.id} className="sh-card">
          <p><bdi className="nt-title">{shown(textOf(note).title)}</bdi>{onUnmerge && <button type="button" className="sh-btn" onClick={() => onUnmerge(note.id)}>{t('notes.unmerge')}</button>}</p>
          <Parts note={note} />
        </div>
      ))}
    </section>
  );
}

export function NoteDetail({ item, merged = [], onUnmerge, targets = [], onMerge, changed = false, onReviewed, onSave, startEditing = false, actions }: NoteDetailProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const [editing, setEditing] = useState(startEditing);
  const { note } = item;
  const text = textOf(note);
  return (
    <article className="nt-detail" aria-label={shown(text.title)}>
      <h2><bdi>{shown(text.title)}</bdi> <span className="sh-badge">{t(`notes.outcome.${note.content.outcome}`)}</span></h2>
      {changed && (
        <p className="sh-warn-line nt-changed" role="status">
          {t('notes.changedHint')} {onReviewed && !editing && <button type="button" className="sh-btn" onClick={onReviewed}>{t('notes.reviewed')}</button>}
        </p>
      )}
      {editing && onSave ? (
        <NoteForm note={note} start={{ ...note.content, ...text }} toMissing={startEditing} onCancel={() => setEditing(false)} onSave={async (c, rev) => { await onSave(c, rev); setEditing(false); }} />
      ) : (
        <>
          <Parts note={note} />
          <From item={item} />
          <div className="nt-actions">
            {onSave && <button type="button" className="sh-btn" onClick={() => setEditing(true)}>{t('notes.edit')}</button>}
            {onMerge && <Merge targets={targets} onMerge={onMerge} />}
            {actions}
          </div>
        </>
      )}
      <Merged merged={merged} onUnmerge={onUnmerge} />
    </article>
  );
}
