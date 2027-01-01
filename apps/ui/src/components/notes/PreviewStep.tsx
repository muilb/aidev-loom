// Bước xem trước của "Chọn bài học" (F15 R38, R39), cho tab Ghi nhớ tạm và màn Đóng sprint: bản xem trước, và hai nút do nơi gọi định.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LessonPreview, LessonSummary } from './LessonPreview.tsx';
import { editOf, notReady, openRow, pickState, sendableEdit, type LessonEdits, type Pick, type PickNote } from './lesson-pick.ts';
import type { Explain, NoteEditing } from './NoteForm.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useEntries, usePreview, type Batch } from './usePreview.ts';

export interface PreviewAction {
  label: string;
  run(now: { batch: Batch | null; sendable: LessonEdits; taken: ReadonlySet<string> }): Promise<void>;
}

export interface PreviewStepProps {
  projectId: string;
  /** Ghi nhớ của sprint này trên trạm; vắng = ghi nhớ của máy này. */
  sprintId?: string;
  notes: readonly PickNote[];
  pick: Pick;
  edits: LessonEdits;
  onEdits(next: LessonEdits): void;
  /** Chữ đang gõ dở ở các ghi nhớ; bản xem trước chỉ dùng chữ đã lưu. */
  drafts: NoteEditing['drafts'];
  /** Vắng = chữ của ghi nhớ không sửa được nữa. */
  onEditNote?: ((noteId: string) => void) | undefined;
  onBack(): void;
  /** Vắng = không có nút này. */
  later?: PreviewAction | undefined;
  create: PreviewAction;
  /** Câu cho lỗi của riêng nơi gọi; undefined = dùng câu chung. */
  explain?: Explain;
  /** Đọc lại ghi nhớ sau khi lệnh hỏng. */
  again(): Promise<unknown>;
  /** Không gửi được gì lúc này. */
  locked?: boolean;
}

/** Các phần sửa chưa lưu cùng ghi nhớ; null = bỏ phần đã lưu. */
export const unsavedEdits = (notes: readonly PickNote[], sendable: LessonEdits) => notes.flatMap(({ note }) => {
  const edit = sendable.get(note.id);
  return edit && note.state === 'open' && JSON.stringify(edit) !== JSON.stringify(note.lesson ?? {}) ? [{ note, lesson: Object.keys(edit).length === 0 ? null : edit }] : [];
});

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

export function PreviewStep({ projectId, sprintId, notes, pick, edits, onEdits, drafts, onEditNote, onBack, later, create, explain, again, locked = false }: PreviewStepProps) {
  const { t } = useTranslation('f15');
  const entries = useEntries(projectId);
  const { sendable, bad } = useSendable(edits);
  const state = pickState(pick, notes, sendable);
  const used = new Set(state.lessons.flatMap((l) => [l.noteId, ...(l.merged ?? [])]));
  const p = usePreview(projectId, sprintId, state.lessons, notes.filter((n) => used.has(n.note.id)).map((n) => n.note.rev).join('.'));
  const [open, setOpen] = useState<string | null>(null);
  const [working, setWorking] = useState<'later' | 'pr' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void box.current?.focus(), []);
  // Ô sửa hiện cả phần đã lưu cùng ghi nhớ.
  const shownEdits = new Map(notes.flatMap(({ note }) => { const e = editOf(note, edits); return e ? [[note.id, e] as const] : []; }));
  const run = async (kind: 'later' | 'pr', action: PreviewAction) => {
    setWorking(kind);
    setError(null);
    try {
      // Chưa dựng được bản xem trước thì chưa bỏ dấu cái nào.
      await action.run({ batch: p.batch, sendable, taken: p.preview ? p.taken : new Set(state.lessons.map((l) => l.noteId)) });
    } catch (err) {
      const { code, reason } = toApiError(err);
      setError(explain?.(err) ?? (reason === 'lessons_changed' || reason === 'not_decided' ? t('notes.make.changed') : t(kind === 'pr' ? 'notes.make.failed' : 'notes.saveFailed', { code })));
      await again();
      p.again();
    } finally {
      setWorking(null);
    }
  };
  const shared = p.preview && { preview: p.preview, notes, pick, taken: p.taken, edits: shownEdits };
  const some = p.preview && (p.preview.files.length > 0 || notReady(pick, notes, p.preview, shownEdits).length > 0);
  const unsaved = notes.filter(({ note }) => used.has(note.id) && drafts[note.id]?.content).length;
  const blocked = locked || working !== null || bad.length > 0;
  return (
    <div ref={box} className="nt-step" tabIndex={-1} role="group" aria-label={t('notes.previewTitle')}>
      {shared && some ? (
        <LessonPreview {...shared} openId={openRow(shared.preview, notReady(pick, notes, shared.preview, shownEdits), open)} onOpen={setOpen} onTake={p.take} onEditNote={onEditNote} onEdit={(id, e) => onEdits(new Map(edits).set(id, e))} entries={entries} />
      ) : (
        <div className="nt-wait">{!p.error && !p.nothing && <p role="status">{t('notes.make.building')}</p>}</div>
      )}
      <footer className="nt-foot">
        {p.error && <p className="sh-error-line" role="alert">{t('notes.make.previewFailed', { code: toApiError(p.error).code })} <button type="button" className="sh-btn" onClick={p.again}>{t('list.retry')}</button></p>}
        {error !== null && <p className="sh-error-line" role="alert">{error}</p>}
        {p.nothing && <p role="status">{t('notes.make.nothing')}</p>}
        {unsaved > 0 && <p className="sh-warn-line" role="status">{t('notes.make.unsaved', { count: unsaved })}</p>}
        {state.changed.length > 0 && <p className="sh-warn-line" role="status">{t('notes.make.noteChanged')}</p>}
        <div className="nt-foot-row">
          <button type="button" className="sh-btn" disabled={working !== null} onClick={onBack}>{t('notes.back')}</button>
          {shared && some && <LessonSummary {...shared} />}
          {shared && p.busy && <span className="sh-hint" role="status">{t('notes.make.building')}</span>}
          {later && <button type="button" className="sh-btn" disabled={blocked} onClick={() => void run('later', later)}>{later.label}</button>}
          <button type="button" className="sh-btn sh-btn-primary" disabled={blocked || p.batch === null || state.changed.length > 0} onClick={() => void run('pr', create)}>{working === 'pr' ? t('notes.make.creating') : create.label}</button>
        </div>
      </footer>
    </div>
  );
}
