// `session.resume` (02 §2.5, F03 R1 "Chạy tiếp…", F04 R9; T-06-13): session `failed` + `resumable` hoặc `paused` →
// `queued` (đi qua scheduler); `budget` chỉ tăng, ≤ trần đang đặt, ghi `budget_changed`. `fromStepId` = bước đang dở (mặc
// định) hoặc một bước đứng trước nó; `note` chờ bước agent kế tiếp (cột `resume_note`, runner đưa vào `ctx.resumeNote`).
// Session có worktree: HEAD phải trùng commit cuối engine đã ghi (`step_runs.head_after` mới nhất, chưa có → commit lúc tạo worktree),
// khác → `conflict` (dev chọn chạy lại từ đầu = session mới). Ảnh chụp cấu hình git còn chờ (`workspace_json.gitConfig`,
// T-10-08) → không chạy git ở đây: bước sau so ảnh chụp trước mọi lệnh git. Session chạy tiếp theo snapshot đã lưu.
// Chat chạm trần: "Tăng budget và tiếp tục" gọi lệnh này; lượt bị dừng không chạy lại — runner thấy bước hội thoại
// không có tin chờ nên đưa session về `waiting(input)`.
import { ApiFailure, WorkspaceInfoSchema, apiError, pinStartSha, type ApiParsedInput, type Db, type WorkspaceInfo } from '@aidev/contracts';
import { applyBudget, budgetSettings, raiseBudget, rowBudget } from '../budget/index.ts';
import type { Emit } from '@aidev/event-log';
import { readSnapshot } from '../runner/snapshot.ts';
import { finishStepRun, type StepRunRow } from '../runner/step-runs.ts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow, type SessionRow } from './repo.ts';
import { pinOf } from './pr-start.ts';
import type { KernelRuntime } from './runtime.ts';
import type { SessionWorktreePort } from './worktree-port.ts';
import { transitionIn } from './transition.ts';

function assertResumable(row: SessionRow): void {
  if (row.state === 'paused' || (row.state === 'failed' && row.resumable === 1)) return;
  throw new ApiFailure(apiError('conflict', `session ${row.id} không resume được (đang ${row.state})`, { reason: 'state' }));
}

/** Bước chạy tiếp: `fromStepId` (bước đang dở hoặc đứng trước nó), mặc định bước đang dở. Sai → `validation_failed`. */
function targetStep(services: KernelServices, row: SessionRow, fromStepId: string | undefined): string | null {
  const steps = readSnapshot(services.db, row.snapshot).workflow.steps;
  const current = row.currentStepId ?? steps[0]?.id ?? null;
  if (fromStepId === undefined || fromStepId === current) return current;
  const idx = steps.findIndex((s) => s.id === fromStepId);
  const cur = steps.findIndex((s) => s.id === current);
  if (idx < 0 || idx > cur) {
    const why = idx < 0 ? 'unknown_step' : 'after_current';
    throw new ApiFailure(apiError('validation_failed', `không chạy tiếp được từ bước ${fromStepId}`, { fieldErrors: { fromStepId: why } }));
  }
  return fromStepId;
}

/** Commit cuối engine đã ghi nhận cho worktree của session: `head_after` mới nhất, chưa có → commit lúc tạo worktree. */
export function recordedHead(db: Db, sessionId: string, ws: Pick<WorkspaceInfo, 'baseSha'>): string {
  const last = db
    .prepare('SELECT head_after AS h FROM step_runs WHERE session_id = ? AND head_after IS NOT NULL ORDER BY id DESC LIMIT 1')
    .get<{ h: string }>(sessionId)?.h;
  if (last !== undefined) return last;
  const pin = pinOf(requireSessionRow(db, sessionId));
  return pin ? pinStartSha(pin) : ws.baseSha;
}

/** 02 §2.5: worktree giữ nguyên, HEAD phải trùng commit cuối engine đã ghi; không đọc được worktree cũng là `conflict`. */
async function assertHead(services: KernelServices, port: SessionWorktreePort | undefined, row: SessionRow): Promise<void> {
  if (row.workspaceJson === null || !port) return;
  const ws = WorkspaceInfoSchema.parse(JSON.parse(row.workspaceJson));
  // Ảnh chụp chờ so (engine dừng giữa lượt agent): chưa được chạy git nào trước khi so (T-10-08); thiếu gitDir: không
  // chạy git trên file `.git` trong cây. Cả hai → bỏ kiểm ở đây (xem "Chưa làm" của PR).
  if (ws.gitConfig !== undefined || ws.gitDir === undefined) return;
  let head: string;
  try {
    head = (await port.readHead({ path: ws.path, gitDir: ws.gitDir })).trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ApiFailure(apiError('conflict', `không đọc được HEAD của worktree ${ws.path}: ${msg}`.slice(0, 2000), { reason: 'workspace_missing' }));
  }
  const expected = recordedHead(services.db, row.id, ws);
  if (head !== expected) {
    throw new ApiFailure(apiError('conflict', `HEAD của worktree (${head}) khác commit cuối engine đã ghi (${expected})`, {
      reason: 'head_moved', details: { expected, actual: head },
    }));
  }
}

/** Lùi về bước trước: `current_step_id` = bước đích; step run còn mở của bước khác (chat, crash) → `cancelled`. */
function rewind(services: KernelServices, emit: Emit, row: SessionRow, target: string): void {
  const db = services.db;
  db.prepare('UPDATE sessions SET current_step_id = ?, updated_at = ? WHERE id = ?').run(target, services.now(), row.id);
  const open = db
    .prepare(`SELECT id, session_id AS sessionId, step_id AS stepId, attempt, iteration, cause, state, output_json AS outputJson, reason
      FROM step_runs WHERE session_id = ? AND step_id <> ? AND state IN ('pending', 'running')`)
    .all<StepRunRow>(row.id, target);
  for (const sr of open) finishStepRun(services, emit, sr, 'cancelled');
}

export async function resumeSession(
  services: KernelServices, input: ApiParsedInput<'session.resume'>, rt: Pick<KernelRuntime, 'settings' | 'worktrees'>,
): Promise<void> {
  const pre = requireSessionRow(services.db, input.sessionId);
  assertResumable(pre);
  targetStep(services, pre, input.fromStepId);
  await assertHead(services, rt.worktrees, pre);
  const note = input.note?.trim() ? input.note : null;
  services.events.transact((emit) => {
    const row = requireSessionRow(services.db, input.sessionId);
    assertResumable(row);
    const target = targetStep(services, row, input.fromStepId);
    if (input.budget) {
      const next = raiseBudget(rowBudget(row), input.budget, budgetSettings(rt.settings).session);
      if (next) applyBudget(services, emit, row, next, row.stateReason === 'budget_exceeded' ? 'ask' : 'resume');
    }
    const back = target !== null && target !== (row.currentStepId ?? target);
    if (back) rewind(services, emit, row, target);
    // "Mở PR mới" (F10 R8b): từ đây session đẩy lên branch riêng của nó, không đụng PR cũ nữa.
    if (input.newPr) services.db.prepare("UPDATE sessions SET workspace_pin_json = json_remove(workspace_pin_json, '$.continues') WHERE id = ?").run(row.id);
    // Ghi chú mới thay ghi chú chưa dùng; resume không ghi chú giữ ghi chú cũ (bước agent chưa nhận).
    if (note !== null) services.db.prepare('UPDATE sessions SET resume_note = ? WHERE id = ?').run(note, row.id);
    transitionIn(services, emit, row.id, 'queued', {
      actor: 'user', from: ['failed', 'paused'],
      detail: { cause: 'resume', ...(back ? { fromStepId: target } : {}), ...(note !== null ? { note: true } : {}) },
    });
  });
}

/** Ghi chú resume đang chờ bước agent kế tiếp (runner đọc khi dựng `ctx`). */
export function readResumeNote(db: Db, sessionId: string): string | null {
  return db.prepare('SELECT resume_note AS n FROM sessions WHERE id = ?').get<{ n: string | null }>(sessionId)?.n ?? null;
}

/** Bước agent đã chạy lượt với ghi chú → xoá (bước agent sau không nhận lại). */
export function clearResumeNote(db: Db, sessionId: string): void {
  db.prepare('UPDATE sessions SET resume_note = NULL WHERE id = ? AND resume_note IS NOT NULL').run(sessionId);
}
