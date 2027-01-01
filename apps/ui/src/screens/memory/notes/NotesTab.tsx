// Tab "Ghi nhớ tạm" của màn Memory (F15 R37, R38, R56; T-15-39): ghi nhớ của máy này theo trạng thái, "Đưa lên trạm", và "Chọn bài học" không cần
// trạm hay sprint.
import { MEMORY_NOTE_LIMITS, MEMORY_NOTE_STATES, type MemoryNote } from '@aidev/contracts';
import { useId, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { draftToFill, NEW_NOTE, pickState, review, startPick, type LessonEdits, type Pick, type PickNote } from '../../../components/notes/lesson-pick.ts';
import { ChoosePanes, useSeen } from '../../../components/notes/ChoosePanes.tsx';
import { createLessonsPr, MadeStep, type Made } from '../../../components/notes/MadeStep.tsx';
import { NoteDetail } from '../../../components/notes/NoteDetail.tsx';
import { NoteList } from '../../../components/notes/NoteList.tsx';
import { PreviewStep, unsavedEdits } from '../../../components/notes/PreviewStep.tsx';
import { typingIn, useFocusPane, useFocusStep } from '../../../components/notes/useFocus.ts';
import type { NoteEditing } from '../../../components/notes/NoteForm.tsx';
import { useNoteDrafts } from '../../../components/notes/useNoteDrafts.ts';
import { useNoteGroups } from '../../../components/notes/useNoteGroups.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useShell } from '../../../shell/context.tsx';
import { NewNote } from './NewNote.tsx';
import { StationLine } from './Station.tsx';
import { useNoteCommands, useNotes } from './useNotes.ts';

const NO_EDITS: LessonEdits = new Map();

function States({ value, onChange }: { value: MemoryNote['state']; onChange(next: MemoryNote['state']): void }) {
  const { t } = useTranslation('f15');
  const name = useId();
  return (
    <div className="sh-seg" role="radiogroup" aria-label={t('filter.status')}>
      {MEMORY_NOTE_STATES.map((s) => <label key={s}><input type="radio" name={name} checked={value === s} onChange={() => onChange(s)} />{t(`notes.show.${s}`)}</label>)}
    </div>
  );
}

/** Nút riêng của màn này trong khung chi tiết. `onGone`: ghi nhớ vừa được chọn hay bỏ ở nơi khác. Nó rời danh sách đang mở cùng khung này, nên câu báo nằm ở màn. */
function Actions({ note, commands, onDone, onGone }: { note: MemoryNote; commands: ReturnType<typeof useNoteCommands>; onDone(): void; onGone(): void }) {
  const { t } = useTranslation('f15');
  const { navigate } = useShell();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { sessionId } = note.source;
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      const { code, reason } = toApiError(err);
      if (reason === 'not_open') onGone();
      else setError(reason === 'no_open_sprint' ? t('notes.station.noOpenSprint') : t('notes.actionFailed', { code }));
    } finally {
      setBusy(false);
    }
  };
  const move = (to: 'drop' | 'restore') => run(async () => (await commands[to](note.id), onDone()));
  return (
    <>
      {note.state === 'open' && <button type="button" className="sh-btn" disabled={busy} onClick={() => void move('drop')}>{t('notes.drop')}</button>}
      {note.state === 'dropped' && <button type="button" className="sh-btn" disabled={busy} onClick={() => void move('restore')}>{t('notes.restore')}</button>}
      {sessionId !== null && <button type="button" className="sh-btn" onClick={() => navigate('sessions', sessionId)}>{t('notes.openSession')}</button>}
      {error !== null && <span className="mm-error" role="alert">{error}</span>}
      <StationLine note={note} busy={busy} onSend={() => void run(() => commands.toStation(note.id, note.rev))} />
    </>
  );
}

function ListState({ q, state }: { q: ReturnType<typeof useNotes>; state: MemoryNote['state'] }) {
  const { t } = useTranslation('f15');
  if (q.isError) return <p className="mm-error" role="alert">{t('notes.loadFailed', { code: toApiError(q.error).code })} <button type="button" className="sh-btn" onClick={() => void q.refetch()}>{t('list.retry')}</button></p>;
  if (q.data === undefined) return <p role="status">{t('common:status.loading')}</p>;
  if (q.data.length === 0) return <p className="mm-hint">{t(`notes.nothing.${state}`)}</p>;
  return null;
}

function OpenButtons({ some, addRef, onAdd, onStart }: { some: boolean; addRef: RefObject<HTMLButtonElement | null>; onAdd(): void; onStart(): void }) {
  const { t } = useTranslation('f15');
  return (
    <div className="nt-actions">
      <button ref={addRef} type="button" className="sh-btn" onClick={onAdd}>{t('notes.add')}</button>
      {some && <button type="button" className="sh-btn" onClick={onStart}>{t('notes.start')}</button>}
    </div>
  );
}

function ChooseFoot({ state, onStop, onPreview }: { state: ReturnType<typeof pickState>; onStop(): void; onPreview(): void }) {
  const { t } = useTranslation('f15');
  return (
    <footer className="nt-foot">
      <div className="nt-foot-row">
        <button type="button" className="sh-btn" onClick={onStop}>{t('notes.stop')}</button>
        <p className="nt-summary sh-hint" role="status">{t('notes.sum', { count: state.chosen, left: state.left })}</p>
        <button type="button" className="sh-btn sh-btn-primary" disabled={!state.canPreview} onClick={onPreview}>{t('notes.preview')}</button>
      </div>
    </footer>
  );
}

/** Chữ đang gõ ở tab này, kể cả ghi nhớ đang thêm. */
function useTabDrafts(projectId: string, commands: ReturnType<typeof useNoteCommands>, setPick: Dispatch<SetStateAction<Pick | null>>, onAdded: (id: string) => void) {
  return useNoteDrafts(`memory/${projectId}/notes`, async (id, content, { rev, source = '' }) => {
    if (id === NEW_NOTE) {
      const added = await commands.add(content, source.trim());
      onAdded(added.id);
      return added;
    }
    const note = await commands.save(id, content, rev);
    setPick((old) => old && review(old, note)); // chính mình vừa sửa thì không phải đọc lại
    return note;
  });
}

/** Mở ghi nhớ vừa thêm. Đang gõ tiếp thì con trỏ ở nguyên ô; đã sang chỗ khác thì không kéo về. */
const showAdded = (box: RefObject<HTMLDivElement | null>, setOpenId: Dispatch<SetStateAction<string | null>>, focusDetail: ReturnType<typeof useFocusPane>) => (id: string) => {
  const part = typingIn(box.current);
  setOpenId((old) => (old === NEW_NOTE ? id : old));
  if (part !== null) focusDetail(id, part);
};

interface TabPreviewProps {
  projectId: string;
  notes: readonly PickNote[];
  pick: Pick;
  setPick: Dispatch<SetStateAction<Pick | null>>;
  edits: LessonEdits;
  onEdits(next: LessonEdits): void;
  commands: ReturnType<typeof useNoteCommands>;
  editing: NoteEditing;
  onBack(): void;
  onEditNote(noteId: string): void;
  /** Đã lưu phần sửa để tạo PR sau. */
  onKept(): void;
  onMade(made: Made): void;
}

/** Bước xem trước của tab này: "Tạo PR sau" lưu phần sửa cùng ghi nhớ, "Tạo PR" chốt đúng bản đang hiện. */
function TabPreview({ projectId, notes, pick, setPick, edits, onEdits, commands, editing, onBack, onEditNote, onKept, onMade }: TabPreviewProps) {
  const { t } = useTranslation('f15');
  const engine = useEngine();
  return (
    <PreviewStep
      projectId={projectId} notes={notes} pick={pick} edits={edits} onEdits={onEdits} drafts={editing.drafts} again={commands.again} onBack={onBack}
      onEditNote={(id) => {
        const note = notes.find((n) => n.note.id === id)?.note;
        if (note) editing.onDraft(id, draftToFill(note, editing.drafts[id]));
        onEditNote(id);
      }}
      later={{ label: t('notes.make.later'), run: async ({ sendable }) => {
        for (const { note, lesson } of unsavedEdits(notes, sendable)) {
          const saved = await commands.save(note.id, note.content, note.rev, lesson);
          setPick((old) => old && review(old, saved)); // chính mình vừa lưu nên không phải đọc lại
        }
        onKept();
      } }}
      create={{ label: t('notes.make.create'), run: async ({ batch }) => {
        if (!batch) return;
        const made = await createLessonsPr(engine, projectId, batch);
        void commands.again();
        onMade(made);
      } }}
    />
  );
}

type Step = { at: 'view' } | { at: 'choose' } | { at: 'preview' } | { at: 'made'; made: Made };

export function NotesTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f15');
  const [filter, setFilter] = useState<MemoryNote['state']>('open');
  const [step, setStep] = useState<Step>({ at: 'view' });
  const [pick, setPick] = useState<Pick | null>(null);
  const [edits, setEdits] = useState<LessonEdits>(NO_EDITS);
  const [openId, setOpenId] = useState<string | null>(null);
  const [told, setTold] = useState<'kept' | 'gone' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const q = useNotes(projectId, filter);
  const notes: readonly PickNote[] = (q.data ?? []).map((note) => ({ note }));
  const commands = useNoteCommands(projectId);
  const ai = useNoteGroups({ projectId, notes, pick, setPick, save: commands.save });
  const choosing = step.at === 'choose' && pick !== null;
  const item = notes.find((n) => n.note.id === openId);
  const state = pick && pickState(pick, notes, edits);
  const focusDetail = useFocusPane(box, item ? item.note.id : openId === NEW_NOTE ? NEW_NOTE : null);
  useFocusStep(step.at, box);
  const added = showAdded(box, setOpenId, focusDetail);
  const editing = useTabDrafts(projectId, commands, setPick, added);
  const adding = openId === NEW_NOTE && filter === 'open' && !choosing ? editing.drafts[NEW_NOTE] : undefined;
  /** Đang gõ dở thì mở lại đúng chỗ đó. */
  const add = () => (editing.drafts[NEW_NOTE] ?? editing.onDraft(NEW_NOTE, { rev: 1, content: null }), setOpenId(NEW_NOTE), setTold(null), focusDetail(NEW_NOTE, 'title'));
  const close = () => (ai.api.clear(), setStep({ at: 'view' }), setPick(null), setEdits(NO_EDITS));
  useSeen(q.data, setPick);
  const show = (id: string | null) => (setOpenId(id), id !== null && setTold(null));
  const left = () => (setOpenId(null), focusDetail()); // ghi nhớ vừa rời danh sách

  if (step.at === 'made') return <MadeStep projectId={projectId} made={step.made} onMade={(made) => setStep({ at: 'made', made })} onDone={close} />;
  if (step.at === 'preview' && pick) {
    return (
      <TabPreview
        projectId={projectId} notes={notes} pick={pick} setPick={setPick} edits={edits} onEdits={setEdits} commands={commands} editing={editing}
        onBack={() => setStep({ at: 'choose' })} onEditNote={(id) => (setOpenId(id), setStep({ at: 'choose' }))}
        onKept={() => (close(), setTold('kept'))} onMade={(made) => setStep({ at: 'made', made })}
      />
    );
  }
  const more = q.hasNextPage && <button type="button" className="sh-btn" aria-disabled={q.isFetchingNextPage} onClick={() => !q.isFetchingNextPage && void q.fetchNextPage()}>{t('list.loadMore')}</button>;
  return (
    <div ref={box} className="nt-step" tabIndex={-1} role="group" aria-label={t(choosing ? 'notes.start' : 'notes.tab.notes')}>
      <div className="nt-foot-row">
        {choosing ? <h2 className="nt-step-title">{t('notes.start')}</h2> : <States value={filter} onChange={(s) => (setFilter(s), setOpenId(null), setTold(null))} />}
        {!choosing && filter === 'open' && <OpenButtons addRef={addButton} some={notes.length > 0} onAdd={add} onStart={() => (setPick(startPick(notes)), setStep({ at: 'choose' }), setTold(null))} />}
      </div>
      {!choosing && filter === 'dropped' && <p className="mm-hint">{t('notes.dropHint', { days: MEMORY_NOTE_LIMITS.droppedDays })}</p>}
      {told && <p role={told === 'gone' ? 'alert' : 'status'}>{t(told === 'gone' ? 'notes.station.notOpen' : 'notes.make.kept')}</p>}
      <ListState q={q} state={filter} />
      {choosing && notes.length > 0 ? (
        <ChoosePanes
          notes={notes} pick={pick} setPick={setPick} openId={openId} onOpen={show} editing={editing} ai={ai} more={more}
          actions={({ note }, done) => <Actions key={note.id} note={note} commands={commands} onDone={done} onGone={() => (setTold('gone'), done())} />}
        />
      ) : (notes.length > 0 || adding) && (
        <div className="nt-panes">
          <div>
            <NoteList notes={notes} openId={openId} onOpen={show} />
            {more}
          </div>
          {adding ? <NewNote projectId={projectId} draft={adding} editing={editing} onCancel={() => addButton.current?.focus()} /> : item ? (
            <NoteDetail item={item} editing={item.note.state === 'open' ? editing : undefined} actions={<Actions key={item.note.id} note={item.note} commands={commands} onDone={left} onGone={() => (setTold('gone'), left())} />} />
          ) : <p className="nt-detail mm-hint" tabIndex={-1}>{t('notes.pick')}</p>}
        </div>
      )}
      {choosing && state && <ChooseFoot state={state} onStop={close} onPreview={() => setStep({ at: 'preview' })} />}
    </div>
  );
}
