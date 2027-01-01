// Danh sách ghi nhớ tạm, hai nhóm Thành công / Thất bại (F15 R38, §5). Không biết mình ở màn nào: nơi gọi đưa dữ liệu vào. `pick` vắng = chỉ xem.
import { MEMORY_NOTE_OUTCOMES, type MemoryNoteOutcome } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { justChanged, mergedInto, missingParts, type Pick, type PickNote } from './lesson-pick.ts';
import { shown, useNoteText } from './note-text.ts';
import './notes.css';

export interface NoteListProps {
  notes: readonly PickNote[];
  openId: string | null;
  onOpen(id: string): void;
  pick?: Pick | undefined;
  onChoose?: ((id: string, on: boolean) => void) | undefined;
}

interface RowProps extends Omit<NoteListProps, 'notes'> {
  item: PickNote;
}

function Badges({ item, pick }: { item: PickNote; pick: Pick | undefined }) {
  const { t } = useTranslation('f15');
  const { note, wanted = [], late } = item;
  const missing = missingParts(note);
  const merged = pick ? mergedInto(pick, note.id).length : 0;
  return (
    <>
      {wanted.length > 0 && <span className="sh-badge">{t('notes.wanted', { count: wanted.length })}</span>}
      {merged > 0 && <span className="sh-badge">{t('notes.mergedCount', { count: merged })}</span>}
      {late && <span className="sh-badge">{t('notes.late')}</span>}
      {note.state !== 'open' && <span className="sh-badge">{t(`notes.state.${note.state}`)}</span>}
      {pick && justChanged(pick, note) && <span className="sh-badge" data-tone="warn">{t('notes.changed')}</span>}
      {note.state === 'open' && missing.length > 0 && <span className="sh-badge" data-tone="warn">{t('notes.missing', { parts: missing.map((p) => t(`notes.part.${p}`)).join(', ') })}</span>}
    </>
  );
}

function Row({ item, openId, onOpen, pick, onChoose }: RowProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const { id, state } = item.note;
  const title = shown(textOf(item.note).title);
  return (
    <li className="nt-row" data-open={id === openId || undefined}>
      {pick && <input type="checkbox" aria-label={t('notes.choose', { title })} checked={pick.chosen.has(id)} disabled={state !== 'open'} onChange={(e) => onChoose?.(id, e.target.checked)} />}
      <button type="button" className="nt-open" aria-current={id === openId ? 'true' : undefined} onClick={() => onOpen(id)}>
        <bdi className="nt-title">{title}</bdi>
        <span className="nt-badges"><Badges item={item} pick={pick} /></span>
      </button>
    </li>
  );
}

function Group({ outcome, items, ...row }: { outcome: MemoryNoteOutcome; items: readonly PickNote[] } & Omit<NoteListProps, 'notes'>) {
  const { t } = useTranslation('f15');
  const id = useId();
  const { pick } = row;
  const remind = pick !== undefined && !items.some((n) => n.note.state === 'open' && pick.chosen.has(n.note.id));
  return (
    <section className="nt-group" aria-labelledby={id}>
      <h3 id={id}>{t(`notes.group.${outcome}`, { count: items.length })}</h3>
      {items.length > 0 && <ul>{items.map((n) => <Row key={n.note.id} item={n} {...row} />)}</ul>}
      {remind && <p className="sh-hint" role="note">{t(`notes.none.${outcome}`)}</p>}
    </section>
  );
}

export function NoteList({ notes, ...row }: NoteListProps) {
  // Ghi nhớ đã gộp hiện trong khung chi tiết của cái nhận nó.
  const shownNotes = notes.filter((n) => !row.pick?.into.has(n.note.id));
  return (
    <div className="nt-list">
      {MEMORY_NOTE_OUTCOMES.map((o) => <Group key={o} outcome={o} items={shownNotes.filter((n) => n.note.content.outcome === o)} {...row} />)}
    </div>
  );
}
