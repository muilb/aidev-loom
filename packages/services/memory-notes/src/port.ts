// Cổng ghi nhớ của runner (F15 R34–R36): bước nào bỏ qua, lưu `notes` của bước, và một ghi nhớ khi session thất bại. Không gọi AI.
import { evalWhen, isAgentStep, MEMORY_NOTE_LIMITS, type NOTES_OFF_REASONS, parseWhen, StepRunReasonSchema, stepTakesNotes, type WorkflowStep } from '@aidev/contracts';
import { type KernelServices, type NotesPort, pinOf, readSnapshot, requireSessionRow, rowBudget, rowUsage, type SessionRow, type Snapshot } from '@aidev/kernel';
import { agentNotes } from './clean.ts';
import { usableNotePaths } from '@aidev/service-memory-lessons';
import type { NoteStore } from './store.ts';

/** Commit hiện tại của session và mọi file ở đó. null = session không có worktree. */
export type SessionFiles = (sessionId: string) => Promise<{ commit: string; files: readonly string[] } | null>;

export interface NotesPortDeps {
  services: Pick<KernelServices, 'db' | 'events'>;
  store: NoteStore;
  files: SessionFiles;
  onError(err: unknown): void;
}

type NotSaved = (typeof NOTES_OFF_REASONS)[number];

/** Còn ít hơn phần này của budget thì bước ghi nhớ không chạy (R36). */
const BUDGET_LEFT = 0.05;

/** Vì sao session này không có ghi nhớ nào của app; null = có. Chưa biết ràng buộc nhóm → coi như cấm, như Jev (02 §12.1). */
function offReason(row: SessionRow, snap: Snapshot): NotSaved | null {
  if (row.projectId === null) return 'no_project';
  if (snap.team === null || snap.team.restrict.memoryProposals === 'deny') return 'team';
  if ((snap.slots.memoryConfig as { consolidate?: string } | null | undefined)?.consolidate === 'off') return 'project';
  return pinOf(row)?.fromPr ? 'from_pr' : null;
}

function lowBudget(row: SessionRow): boolean {
  const [budget, usage] = [rowBudget(row), rowUsage(row)];
  return (['tokens', 'turns', 'minutes'] as const).some((k) => {
    const max = budget[k];
    return max !== null && max - usage[k] < BUDGET_LEFT * max;
  });
}

/** Bước có trả ghi nhớ mà app không lưu: chỉ ghi mã lý do, màn Hội thoại nói với người dùng. */
const notSaved = (sessionId: string, stepRunId: string, reason: NotSaved) => (emit: Parameters<NotesPort['ended']>[0]): void =>
  void emit({ type: 'memory_consolidate_skipped', actor: 'system', sessionId, payload: { reason, stepRunId } });

const takesNotes = (step: WorkflowStep): boolean => isAgentStep(step) && stepTakesNotes(step.with);

/** Có bước ghi nhớ đang bật không (R35). `when` chỉ xét theo tham số: các bước sau chỗ dừng chưa chạy, nên điều kiện dựa vào chúng là sai. */
function notesOn(row: SessionRow, snap: Snapshot): boolean {
  const root = { params: JSON.parse(row.paramsJson) as unknown, steps: {} };
  return snap.workflow.steps.some((step) => {
    const when = step.when === undefined ? undefined : parseWhen(step.when);
    return takesNotes(step) && (when === undefined || (when !== null && evalWhen(when, root)));
  });
}

/** Bước dừng, lý do và số lần quay lại: chỉ mã và số đếm (R35). */
function stopOf(db: NotesPortDeps['services']['db'], row: SessionRow) {
  const run = row.currentStepId === null ? undefined
    : db.prepare('SELECT state, reason FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY id DESC LIMIT 1').get<{ state: string; reason: string | null }>(row.id, row.currentStepId);
  const reason = StepRunReasonSchema.safeParse(run?.state === 'failed' ? run.reason : null);
  const loops = db.prepare('SELECT TOTAL(count) AS n FROM loop_counters WHERE session_id = ?').get<{ n: number }>(row.id)?.n ?? 0;
  return { stepId: row.currentStepId, reason: reason.success ? reason.data : (row.stateReason ?? 'internal_error'), loops };
}

export function createNotesPort({ services: { db }, store, files, onError }: NotesPortDeps): NotesPort {
  const open = (sessionId: string) => {
    const row = requireSessionRow(db, sessionId);
    return { row, snap: readSnapshot(db, row.snapshot) };
  };
  /** Ghi nhớ hỏng thì báo lỗi và thôi: bước vẫn đạt, session vẫn đi tiếp. */
  const orElse = <T>(instead: T, fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      onError(err);
      return instead;
    }
  };
  const prepare = async ({ sessionId, step, stepRunId, output }: Parameters<NotesPort['read']>[0]): ReturnType<NotesPort['read']> => {
    const { row, snap } = open(sessionId);
    const { projectId } = row;
    const notes = agentNotes(output);
    if (notes === null) return null;
    const off = offReason(row, snap);
    // Khuôn tự viết vẫn trả ghi nhớ khi ghi nhớ đang tắt: không lưu, và nói ra (bước `notes: true` đã `skipped` từ trước).
    if (off !== null || projectId === null) return notes.length > 0 ? notSaved(row.id, stepRunId, off ?? 'no_project') : null;
    const at = notes.length === 0 ? null : await files(row.id).catch((err: unknown) => {
      onError(err); // ghi nhớ vẫn đáng lưu khi thiếu commit và đường dẫn
      return null;
    });
    const ready = await Promise.all(notes.map(async (n) => ({ ...n, paths: n.paths.length > 0 ? await usableNotePaths(n.paths, at?.files ?? []) : [] })));
    const { notesAutoSend: autoSend, notesSawLessons } = (output ?? {}) as { notesAutoSend?: string; notesSawLessons?: boolean };
    return (emit) => {
      // Transaction lồng (SAVEPOINT): ghi dở thì chỉ bỏ phần ghi nhớ, không bỏ kết quả của bước.
      const count = orElse(null, () => db.tx(() => {
        const old = store.clearStep(row.id, step.id);
        const save = ready.slice(0, Math.max(0, MEMORY_NOTE_LIMITS.perSession - store.kept(row.id)));
        const from = { projectId, sessionId: row.id, stepRunId, origin: 'agent' as const, stepId: step.id, cardId: store.cardOf(row.id), commit: at?.commit ?? null, autoSend };
        save.forEach((n, i) => store.add({ ...from, content: n, id: old[i] }));
        return save.length;
      }));
      if (notes.length === 0) return;
      if (count === null) return notSaved(row.id, stepRunId, 'save_failed')(emit);
      const extra = notes.length - count;
      emit({ type: 'memory_noted', actor: 'system', sessionId: row.id, payload: { count, by: 'agent', stepRunId, ...(extra > 0 ? { extra } : {}), ...(notesSawLessons === true ? { sawLessons: true } : {}) } });
    };
  };
  return {
    skip: ({ sessionId, step }) => orElse(null, () => {
      if (!isAgentStep(step) || step.with.notes !== true) return null;
      const { row, snap } = open(sessionId);
      return offReason(row, snap) ?? (lowBudget(row) ? 'budget' : null);
    }),

    read: async (at) => {
      if (!takesNotes(at.step)) return null;
      return prepare(at).catch((err: unknown) => {
        onError(err);
        return agentNotes(at.output)?.length ? notSaved(at.sessionId, at.stepRunId, 'save_failed') : null;
      });
    },

    ended(emit, sessionId) {
      const saved = orElse(false, () => db.tx(() => {
        const { row, snap } = open(sessionId);
        // Chạy tiếp mà xong thì ghi nhớ thất bại tự bỏ; thất bại lần nữa thì bản mới thay bản cũ. Bản đã có người sửa hay bỏ thì giữ nguyên.
        const { free, id } = store.clearFailure(sessionId);
        if (row.state !== 'failed' || !free || row.projectId === null || row.prOutputJson !== null || offReason(row, snap) !== null || !notesOn(row, snap)) return false;
        const stop = stopOf(db, row);
        const content = { outcome: 'failure' as const, title: '', what: '', why: '', next: '', paths: [], tags: [] };
        store.add({ projectId: row.projectId, sessionId, origin: 'engine', content, stop, stepId: stop.stepId, cardId: store.cardOf(sessionId), id, autoSend: 'ok' });
        return true;
      }));
      if (saved) orElse(undefined, () => void emit({ type: 'memory_noted', actor: 'system', sessionId, payload: { count: 1, by: 'engine' } }));
    },
  };
}
