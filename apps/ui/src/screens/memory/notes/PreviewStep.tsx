// Bước xem trước của "Chọn bài học" ở màn Memory (F15 R38, R39): bản xem trước, "Tạo PR sau", "Tạo PR".
import type { MemoryNote } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LessonPreview, LessonSummary } from '../../../components/notes/LessonPreview.tsx';
import { editOf, notReady, openRow, pickState, sendableEdit, type LessonEdits, type Pick, type PickNote } from '../../../components/notes/lesson-pick.ts';
import type { NoteEditing } from '../../../components/notes/NoteForm.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import type { Made } from './MadeStep.tsx';
import { useEntries, type useNoteCommands } from './useNotes.ts';
import { usePreview } from './usePreview.ts';

export interface PreviewStepProps {
  projectId: string;
  notes: readonly PickNote[];
  pick: Pick;
  edits: LessonEdits;
  onEdits(next: LessonEdits): void;
  commands: ReturnType<typeof useNoteCommands>;
  /** Chữ đang gõ dở ở các ghi nhớ; bản xem trước chỉ dùng chữ đã lưu. */
  drafts: NoteEditing['drafts'];
  /** Vừa lưu một ghi nhớ: chính mình sửa nên không phải đọc lại. */
  onSaved(note: MemoryNote): void;
  onEditNote(noteId: string): void;
  onBack(): void;
  /** Đã lưu phần sửa cùng ghi nhớ. */
  onLater(): void;
  onMade(made: Made): void;
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Phần gửi được lên engine. Ô đang sai khuôn thì giữ bản gửi được gần nhất, và chưa cho chốt. */
function useSendable(edits: LessonEdits) {
  const last = useRef(new Map<string, NonNullable<ReturnType<typeof sendableEdit>>>());
  const bad: string[] = [];
  for (const [id, edit] of edits) {
    const ok = sendableEdit(edit);
    if (ok) last.current.set(id, ok);
    else bad.push(id);
  }
  return { sendable: new Map(last.current), bad };
}

export function PreviewStep({ projectId, notes, pick, edits, onEdits, commands, drafts, onSaved, onEditNote, onBack, onLater, onMade }: PreviewStepProps) {
  const { t } = useTranslation('f15');
  const engine = useEngine();
  const entries = useEntries(projectId);
  const { sendable, bad } = useSendable(edits);
  const state = pickState(pick, notes, sendable);
  const used = new Set(state.lessons.flatMap((l) => [l.noteId, ...(l.merged ?? [])]));
  const p = usePreview(projectId, state.lessons, notes.filter((n) => used.has(n.note.id)).map((n) => n.note.rev).join('.'));
  const [open, setOpen] = useState<string | null>(null);
  const [working, setWorking] = useState<'later' | 'pr' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void box.current?.focus(), []);
  // Ô sửa hiện cả phần đã lưu cùng ghi nhớ.
  const shownEdits = new Map(notes.flatMap(({ note }) => { const e = editOf(note, edits); return e ? [[note.id, e] as const] : []; }));
  const run = async (kind: 'later' | 'pr', work: () => Promise<void>) => {
    setWorking(kind);
    setError(null);
    try {
      await work();
    } catch (err) {
      const { code, reason } = toApiError(err);
      setError(reason === 'lessons_changed' ? t('notes.make.changed') : t(kind === 'pr' ? 'notes.make.failed' : 'notes.saveFailed', { code }));
      await commands.again();
      p.again();
    } finally {
      setWorking(null);
    }
  };
  const later = () => run('later', async () => {
    for (const { note } of notes) {
      const edit = sendable.get(note.id);
      if (edit && note.state === 'open' && !equal(edit, note.lesson ?? {})) onSaved(await commands.save(note.id, note.content, note.rev, Object.keys(edit).length === 0 ? null : edit));
    }
    onLater();
  });
  const create = () => run('pr', async () => {
    const { batch } = p;
    if (!batch) return;
    try {
      const out = await engine.call('memory.lessons.createPr', { projectId, ...batch });
      onMade({ batch, out });
    } catch (err) {
      const { reason, details } = toApiError(err);
      if (reason !== 'push_failed') throw err;
      const branch = details?.['branch'];
      onMade({ batch, unpushed: typeof branch === 'string' ? branch : '' });
    }
  });
  const shared = p.preview && { preview: p.preview, notes, pick, taken: p.taken, edits: shownEdits };
  const some = p.preview && (p.preview.files.length > 0 || notReady(pick, notes, p.preview, shownEdits).length > 0);
  const unsaved = notes.filter(({ note }) => used.has(note.id) && drafts[note.id]?.content).length;
  const blocked = working !== null || bad.length > 0;
  return (
    <div ref={box} className="mm-step" tabIndex={-1} role="group" aria-label={t('notes.previewTitle')}>
      {shared && some ? (
        <LessonPreview {...shared} openId={openRow(shared.preview, notReady(pick, notes, shared.preview, shownEdits), open)} onOpen={setOpen} onTake={p.take} onEditNote={onEditNote} onEdit={(id, e) => onEdits(new Map(edits).set(id, e))} entries={entries} />
      ) : (
        <div className="mm-wait">{!p.error && !p.nothing && <p role="status">{t('notes.make.building')}</p>}</div>
      )}
      <footer className="mm-foot">
        {p.error && <p className="mm-error" role="alert">{t('notes.make.previewFailed', { code: toApiError(p.error).code })} <button type="button" className="sh-btn" onClick={p.again}>{t('list.retry')}</button></p>}
        {error !== null && <p className="mm-error" role="alert">{error}</p>}
        {p.nothing && <p role="status">{t('notes.make.nothing')}</p>}
        {unsaved > 0 && <p className="sh-warn-line" role="status">{t('notes.make.unsaved', { count: unsaved })}</p>}
        {state.changed.length > 0 && <p className="sh-warn-line" role="status">{t('notes.make.noteChanged')}</p>}
        <div className="mm-foot-row">
          <button type="button" className="sh-btn" disabled={working !== null} onClick={onBack}>{t('notes.back')}</button>
          {shared && some && <LessonSummary {...shared} />}
          {shared && p.busy && <span className="sh-hint" role="status">{t('notes.make.building')}</span>}
          <button type="button" className="sh-btn" disabled={blocked} onClick={() => void later()}>{t('notes.make.later')}</button>
          <button type="button" className="sh-btn sh-btn-primary" disabled={blocked || p.batch === null || state.changed.length > 0} onClick={() => void create()}>{t(working === 'pr' ? 'notes.make.creating' : 'notes.make.create')}</button>
        </div>
      </footer>
    </div>
  );
}
