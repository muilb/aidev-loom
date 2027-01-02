// Trạng thái của màn "Đóng sprint" (F17 R52; T-17-102): đang ở phần nào, chọn những gì, và các bước lúc bấm nút cuối.
// Thứ tự: đóng sprint → lưu phần sửa → chốt → tạo PR. Bước nào hỏng thì các bước trước vẫn giữ, bấm lại chỉ làm tiếp từ đó.
import type { BoardSnapshot, Sprint } from '@aidev/contracts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSeen } from '../../../components/notes/ChoosePanes.tsx';
import { draftToFill, pickState, review, startPick, type LessonEdits, type Pick, type PickNote } from '../../../components/notes/lesson-pick.ts';
import { createLessonsPr, type Made } from '../../../components/notes/MadeStep.tsx';
import { unsavedEdits, type PreviewAction } from '../../../components/notes/PreviewStep.tsx';
import { useNoteGroups } from '../../../components/notes/useNoteGroups.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { toNote, toRows } from '../notes/notes-model.ts';
import { useRefusalText } from '../notes/useRefusalText.ts';
import { useNoteCommands, useSprintNotes, useStationDrafts } from '../notes/useSprintNotes.ts';
import { decidedPick, decision, holdOpen } from './lessons-model.ts';
import { useClosing } from './useClosing.tsx';

/** `close`: đóng sprint. `choose`: chỉ chọn bài học. `pr`: tạo PR cho phần đã chốt. */
export type CloseWhat = 'close' | 'choose' | 'pr';
export interface CloseViewProps {
  projectId: string;
  board: BoardSnapshot;
  sprint: Sprint;
  what: CloseWhat;
  readOnly: boolean;
  onClose(): void;
}
export type ClosePart = 'cards' | 'lessons' | 'preview';
const NO_EDITS: LessonEdits = new Map();
const NOTE_ERRORS = ['note_changed', 'already_decided'] as const;
/** Trạm từ chối vì chính phần đang hiện đã cũ. */
class Stale extends Error {
  readonly reason = 'note_changed';
}

/** Lựa chọn bắt đầu khi đọc được ghi nhớ lần đầu. `start`: các ghi nhớ có lúc đó, để cái tới sau không bị bỏ nhầm. */
function useChoice(what: CloseViewProps['what'], rows: readonly PickNote[], stationNotes: Parameters<typeof decidedPick>[0] | undefined) {
  const [pick, setPick] = useState<Pick | null>(null);
  const [start, setStart] = useState<ReadonlySet<string>>(new Set());
  /** Các ghi nhớ đã chốt, đang chờ tạo PR. */
  const [held, setHeld] = useState<ReadonlySet<string> | null>(null);
  const hold = (notes: Parameters<typeof decidedPick>[0]) => {
    const d = decidedPick(notes);
    setPick(d.pick);
    setHeld(d.held);
  };
  if (pick === null && stationNotes !== undefined) {
    if (what === 'pr') hold(stationNotes);
    else {
      setPick(startPick(rows));
      setStart(new Set(rows.map((r) => r.note.id)));
    }
  }
  return { pick, setPick, start, held, hold };
}

function useWorking() {
  const [busy, setBusy] = useState(false);
  const working = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  return { busy, working };
}

export function useCloseView({ projectId, board, sprint, what, readOnly, onClose }: CloseViewProps) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const q = useSprintNotes(projectId, sprint.id, !readOnly);
  const all = toRows(q.data?.sprint?.notes ?? [], board, projectId, t('log.formerMember'));
  const { pick, setPick, start, held, hold } = useChoice(what, all, q.data?.sprint?.notes);
  /** Lúc đang chốt: bản mới của trạm có thể về trước câu trả lời, giữ danh sách cũ để màn không trống. */
  const [frozen, setFrozen] = useState<readonly PickNote[] | null>(null);
  const rows = frozen ?? (held ? holdOpen(all, held).filter((r) => held.has(r.note.id)) : all.filter((r) => r.note.state === 'open'));
  const [want, go] = useState<ClosePart>(what === 'close' ? 'cards' : what === 'choose' ? 'lessons' : 'preview');
  const [edits, setEdits] = useState(NO_EDITS);
  const [openId, setOpenId] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const { busy, working } = useWorking();
  const commands = useNoteCommands(projectId);
  const reviewed = (note: Parameters<typeof review>[1]) => setPick((old) => old && review(old, note));
  const refusal = useRefusalText(board);
  const editing = { ...useStationDrafts(projectId, sprint.id, commands, reviewed), explain: refusal };
  const ai = useNoteGroups({ projectId, sprintId: sprint.id, notes: rows, pick: held ? null : pick, setPick, save: commands.save, explain: refusal });
  const closing = useClosing(projectId, board, sprint, what === 'close');
  const onStation = q.data?.sprint?.notes;
  useSeen(useMemo(() => onStation?.map((n) => toNote(n, projectId)), [onStation, projectId]), setPick);

  const parts: ClosePart[] = [...(closing.todo ? (['cards'] as const) : []), ...(rows.length > 0 && !held ? (['lessons'] as const) : []), ...(rows.length > 0 ? (['preview'] as const) : [])];
  // Phần đang mở không còn (sprint vừa đóng, người khác vừa chốt) → phần đầu còn lại.
  const part = parts.includes(want) ? want : parts[0];
  const close = async () => (await closing.run()) || (go('cards'), false);

  const decide = (now: Parameters<PreviewAction['run']>[0], withPr: boolean) => working(async () => {
    const batch = now.batch;
    if (!(await close())) return;
    if (!held && pick) {
      const state = pickState(pick, rows, now.sendable);
      if (state.changed.length > 0) throw new Stale();
      let latest: readonly PickNote[] = rows;
      for (const { note, lesson } of unsavedEdits(rows, now.sendable)) {
        const saved = await commands.save(note.id, note.content, note.rev, lesson);
        reviewed(saved);
        latest = latest.map((r) => (r.note.id === saved.id ? { ...r, note: saved } : r));
      }
      const input = decision(sprint.id, { pick, rows: latest, state, taken: now.taken, start });
      if (input) {
        setFrozen(latest);
        try {
          hold((await commands.decide(input)).notes);
        } finally {
          setFrozen(null);
        }
      }
    }
    if (!withPr) return onClose();
    if (batch) setMade(await createLessonsPr(engine, projectId, batch));
    void commands.again();
  });

  return {
    parts, part, go, pick, setPick, rows, held, state: pick && pickState(pick, rows, edits), edits, setEdits, openId, setOpenId, editing, ai, closing, made, setMade, refusal, busy, readOnly,
    loading: q.isPending && q.fetchStatus !== 'idle',
    /** Sprint không có ghi nhớ nào: không có gì để chọn, cũng không có gì bị ai chốt mất. */
    empty: onStation?.length === 0,
    notesFailed: q.data === undefined && (q.isError || readOnly),
    closedAt: q.data?.sprint?.closedAt ?? null,
    blocked: busy || readOnly || closing.bad,
    again: commands.again,
    closeOnly: () => working(async () => void ((await close()) && onClose())),
    decide,
    back: () => (held ? onClose() : go('lessons')),
    editNote: (id: string) => {
      const note = rows.find((r) => r.note.id === id)?.note;
      if (note) editing.onDraft(id, draftToFill(note, editing.drafts[id]));
      setOpenId(id);
      go('lessons');
    },
    explain: (err: unknown) => {
      const reason = err instanceof Stale ? err.reason : toApiError(err).reason;
      const known = NOTE_ERRORS.find((r) => r === reason);
      return known ? t(`close.error.${known}`) : refusal(err, true);
    },
  };
}
