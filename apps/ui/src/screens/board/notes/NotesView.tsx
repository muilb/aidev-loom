// "Ghi nhớ" của một sprint (F17 R51, R52; T-17-101): xem, thêm, sửa, "Muốn giữ". Chọn bài học là việc lúc đóng sprint (T-17-102).
import { STATION_NOTE_LIMITS, type BoardSnapshot, type Sprint } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PickNote } from '../../../components/notes/lesson-pick.ts';
import { NoteDetail } from '../../../components/notes/NoteDetail.tsx';
import { NoteForm } from '../../../components/notes/NoteForm.tsx';
import { NoteList } from '../../../components/notes/NoteList.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { blankNote, newKey, toRows } from './notes-model.ts';
import { NoteHistory } from './NoteHistory.tsx';
import { LessonLine } from './LessonLine.tsx';
import { useNoteCommands, useStationDrafts, type useSprintNotes } from './useSprintNotes.ts';
import './notes-view.css';

export interface NotesViewProps {
  projectId: string;
  board: BoardSnapshot;
  sprint: Sprint;
  me: string | null;
  readOnly: boolean;
  q: ReturnType<typeof useSprintNotes>;
  /** Mở màn chọn bài học, hoặc tạo PR cho phần đã chốt. */
  onLessons(what: 'choose' | 'pr'): void;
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

export function NotesView({ projectId, board, sprint, me, readOnly, q, onLessons, onClose }: NotesViewProps) {
  const { t } = useTranslation('f17');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  const adding = newKey(sprint.id);
  const commands = useNoteCommands(projectId);
  const { want, error } = commands;
  const editing = useStationDrafts(projectId, sprint.id, commands, (note, added) => added && setOpenId(note.id));
  const { onDraft } = editing;
  const draft = editing.drafts[adding];
  const [openId, setOpenId] = useState<string | null>(draft ? adding : null);
  const onStation = q.data?.sprint?.notes ?? [];
  const rows = toRows(onStation, board, projectId, t('log.formerMember'));
  const item = rows.find((r) => r.note.id === openId);
  const canWrite = !readOnly && q.data?.sprint != null;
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
      {q.data?.sprint && <LessonLine sprint={q.data.sprint} disabled={!canWrite} onLessons={onLessons} />}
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
