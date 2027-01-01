// "Ghi nhớ" của một sprint (F17 R51, R52; T-17-101): xem, thêm, sửa, "Muốn giữ". Chọn bài học là việc lúc đóng sprint (T-17-102).
import { STATION_NOTE_LIMITS, type BoardSnapshot, type Sprint } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NoteDraft, PickNote } from '../../../components/notes/lesson-pick.ts';
import { NoteDetail } from '../../../components/notes/NoteDetail.tsx';
import { NoteForm, type NoteEditing } from '../../../components/notes/NoteForm.tsx';
import { NoteList } from '../../../components/notes/NoteList.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { blankNote, type Drafts, newKey, toRows } from './notes-model.ts';
import { NoteHistory } from './NoteHistory.tsx';
import { useNoteCommands, type useSprintNotes } from './useSprintNotes.ts';
import './notes-view.css';

export interface NotesViewProps {
  projectId: string;
  board: BoardSnapshot;
  sprint: Sprint;
  me: string | null;
  readOnly: boolean;
  q: ReturnType<typeof useSprintNotes>;
  /** Giữ ở màn Bảng việc: quay lại bảng rồi mở lại thì chữ đang gõ vẫn còn. */
  drafts: Drafts;
  setDrafts(next: (old: Drafts) => Drafts): void;
  onClose(): void;
}

/** Điều cần biết về cả danh sách. */
function Notices({ q }: Pick<NotesViewProps, 'q'>) {
  const { t } = useTranslation('f17');
  if (q.isError && !q.data) return <p className="sh-error-line" role="alert">{t('notes.loadError', { code: toApiError(q.error).code })}</p>;
  if (!q.data) return <p role="status">{q.isPending && q.fetchStatus === 'idle' ? t('notes.offline') : t('common:status.loading')}</p>;
  const { sprint } = q.data;
  if (sprint === null) return <p className="sh-warn-line">{t('notes.stationOld')}</p>;
  return (
    <>
      {sprint.refused > 0 && <p className="sh-warn-line">{t('notes.refused', { count: sprint.refused })}</p>}
      {sprint.closedAt !== null && <p className="sh-hint">{t('notes.closed', { days: STATION_NOTE_LIMITS.keepDays })}</p>}
      {sprint.notes.length === 0 && <p>{t('notes.empty')}</p>}
    </>
  );
}

function Want({ item, me, disabled, onWant }: { item: PickNote & { wantedIds: readonly string[] }; me: string | null; disabled: boolean; onWant(want: boolean): void }) {
  const { t } = useTranslation('f17');
  const mine = me !== null && item.wantedIds.includes(me);
  return <button type="button" className="sh-btn" disabled={disabled} onClick={() => onWant(!mine)}>{t(mine ? 'notes.unwant' : 'notes.want')}</button>;
}

export function NotesView({ projectId, board, sprint, me, readOnly, q, drafts, setDrafts, onClose }: NotesViewProps) {
  const { t } = useTranslation('f17');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  const adding = newKey(sprint.id);
  const [openId, setOpenId] = useState<string | null>(drafts.has(adding) ? adding : null);
  const { add, save, want, error } = useNoteCommands(projectId);
  const onStation = q.data?.sprint?.notes ?? [];
  const rows = toRows(onStation, board, projectId, t('log.formerMember'));
  const item = rows.find((r) => r.note.id === openId);
  const canWrite = !readOnly && q.data?.sprint != null;
  const onDraft = (noteId: string, draft: NoteDraft | null) => setDrafts((old) => {
    const now = new Map(old);
    if (draft === null) now.delete(noteId);
    else now.set(noteId, draft);
    return now;
  });
  const editing: NoteEditing = {
    drafts,
    onDraft,
    async onSave(noteId, content, rev) {
      if (noteId === adding) setOpenId((await add(sprint.id, content)).note.id);
      else await save(noteId, content, rev);
    },
  };
  const draft = drafts.get(adding);
  return (
    <section className="bd-notes" aria-labelledby="bd-notes-title">
      <div className="bd-notes-head">
        <h2 id="bd-notes-title" ref={title} tabIndex={-1}>{t('notes.title', { sprint: visibleName(sprint.name) })}</h2>
        <div className="bd-actions">
          <button type="button" className="sh-btn" disabled={!canWrite} onClick={() => (draft || onDraft(adding, { rev: 1, content: null }), setOpenId(adding))}>{t('notes.add')}</button>
          <button type="button" className="sh-btn" onClick={onClose}>{t('accept.back')}</button>
        </div>
      </div>
      <Notices q={q} />
      <div className="nt-panes bd-notes-panes">
        {rows.length > 0 && <NoteList notes={rows} openId={openId} onOpen={setOpenId} />}
        {openId === adding && draft ? (
          <article className="nt-detail" aria-label={t('notes.add')}>
            <h2>{t('notes.add')}</h2>
            <NoteForm note={blankNote(projectId, adding)} edit={draft} editing={editing} />
          </article>
        ) : item ? (
          <div className="bd-note-detail">
            <NoteDetail
              item={item}
              editing={canWrite && item.note.state === 'open' ? editing : undefined}
              actions={<Want item={{ ...item, wantedIds: onStation.find((n) => n.id === openId)?.wantedBy ?? [] }} me={me} disabled={!canWrite || item.note.state !== 'open'} onWant={(w) => want(item.note.id, w)} />}
            />
            {error !== null && <p className="sh-error-line" role="alert">{t('notes.failed', { code: error })}</p>}
            <NoteHistory key={item.note.id} projectId={projectId} noteId={item.note.id} members={board.members} />
          </div>
        ) : rows.length > 0 && <p className="sh-hint">{t('notes.pick')}</p>}
      </div>
    </section>
  );
}
