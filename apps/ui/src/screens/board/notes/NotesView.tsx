// "Ghi nhớ" của một sprint (F17 R51, R52; T-17-101): xem, thêm, sửa, "Muốn giữ". Chọn bài học là việc lúc đóng sprint (T-17-102).
import { STATION_NOTE_LIMITS, type BoardSnapshot, type Sprint } from '@aidev/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PickNote } from '../../../components/notes/lesson-pick.ts';
import { NoteDetail } from '../../../components/notes/NoteDetail.tsx';
import { NoteForm, type NoteEditing } from '../../../components/notes/NoteForm.tsx';
import { NoteList } from '../../../components/notes/NoteList.tsx';
import { useFocusPane } from '../../../components/notes/useFocus.ts';
import { useNoteDrafts } from '../../../components/notes/useNoteDrafts.ts';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { blankNote, newKey, toNote, toRows } from './notes-model.ts';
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

/** Ô chữ đang gõ trong khung; '' = con trỏ không ở ô nào nhưng cũng chưa đi đâu khác; null = người dùng đã sang chỗ khác. */
function typingIn(box: HTMLElement | null): string | null {
  const at = document.activeElement;
  if (at !== document.body && !box?.querySelector('.nt-detail')?.contains(at)) return null;
  return at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === 'text') ? at.name : '';
}

export function NotesView({ projectId, board, sprint, me, readOnly, q, onClose }: NotesViewProps) {
  const { t } = useTranslation('f17');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  const adding = newKey(sprint.id);
  const { add, save, want, error } = useNoteCommands(projectId);
  const box = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const made = useRef<{ id: string; part: string | null } | null>(null);
  const editing = useNoteDrafts(`board/${projectId}/notes`, async (noteId, content, { rev }) => {
    const { note } = noteId === adding ? await add(sprint.id, content) : await save(noteId, content, rev);
    if (noteId === adding) {
      made.current = { id: note.id, part: typingIn(box.current) };
      setOpenId((old) => (old === adding ? note.id : old));
    }
    return toNote(note, projectId);
  });
  const draft = editing.drafts[adding];
  const [openId, setOpenId] = useState<string | null>(draft ? adding : null);
  const onStation = q.data?.sprint?.notes;
  const gone = t('log.formerMember');
  const rows = useMemo(() => toRows(onStation ?? [], board, projectId, gone), [onStation, board, projectId, gone]);
  const item = rows.find((r) => r.note.id === openId);
  const canWrite = !readOnly && q.data?.sprint != null;
  const focusPane = useFocusPane(box, openId === adding && draft ? adding : (item?.note.id ?? null));
  /** Ô thêm đóng thì con trỏ về nút "Thêm ghi nhớ"; lưu xong thì vào ghi nhớ vừa thêm, đang gõ dở ô nào thì ở nguyên ô đó. */
  const addingForm: NoteEditing = {
    ...editing,
    onDraft(id, next) {
      editing.onDraft(id, next);
      if (next === null) (addButton.current?.disabled ? title : addButton).current?.focus();
    },
    async onSave(...sent) {
      await editing.onSave(...sent);
      const { id, part = null } = made.current ?? {};
      if (id !== undefined && part !== null) focusPane(id, part || undefined);
    },
  };
  const startAdding = () => {
    if (!draft) editing.onDraft(adding, { rev: 1, content: null });
    setOpenId(adding);
    focusPane(adding, 'title');
  };
  const offline = readOnly ? t('form.offline') : undefined;
  return (
    <section ref={box} className="bd-notes" aria-labelledby="bd-notes-title">
      <div className="bd-notes-head">
        <h2 id="bd-notes-title" ref={title} tabIndex={-1}>{t('notes.title', { sprint: visibleName(sprint.name) })}</h2>
        <div className="bd-actions">
          <button ref={addButton} type="button" className="sh-btn" disabled={!canWrite} onClick={startAdding}>{t('notes.add')}</button>
          <button type="button" className="sh-btn" onClick={onClose}>{t('accept.back')}</button>
        </div>
      </div>
      <Notices q={q} />
      <div className="nt-panes bd-notes-panes">
        {rows.length > 0 && <NoteList notes={rows} openId={openId} onOpen={setOpenId} />}
        {openId === adding && draft ? (
          <article className="nt-detail" aria-label={t('notes.add')} tabIndex={-1}>
            <h2>{t('notes.add')}</h2>
            <NoteForm note={blankNote(projectId, adding)} edit={draft} editing={{ ...addingForm, locked: offline }} />
          </article>
        ) : item ? (
          <div className="bd-note-detail">
            <NoteDetail
              item={item}
              editing={{ ...editing, locked: item.note.state === 'open' ? offline : t('notes.decided') }}
              actions={<Want item={{ ...item, wantedIds: onStation?.find((n) => n.id === openId)?.wantedBy ?? [] }} me={me} disabled={!canWrite || item.note.state !== 'open'} onWant={(w) => want(item.note.id, w)} />}
            />
            {error?.noteId === openId && <p className="sh-error-line" role="alert">{t('notes.failed', { code: error?.code })}</p>}
            <NoteHistory key={item.note.id} projectId={projectId} noteId={item.note.id} members={board.members} />
          </div>
        ) : rows.length > 0 && <p className="sh-hint">{t('notes.pick')}</p>}
      </div>
    </section>
  );
}
