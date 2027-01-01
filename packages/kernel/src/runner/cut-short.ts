// App đóng lúc bước phụ (`on_fail: ignore`, 02 §3.7) đang chạy, mà mọi bước chính đã xong: session vẫn xong (T-15-45). `recover()` nhận ra trường hợp này,
// runner kết thúc session sau khi so cấu hình git của lượt dở (git chạy bất đồng bộ, `recover()` thì không). Không gọi AI lại.
import { isAgentStep, WorkspaceInfoSchema, type WorkflowStep } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { readSessionRow, type SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import { openStepRun } from './flow.ts';
import { createGitConfigGuard, type GitConfigFailure, settleGitConfigFailure } from './git-config-guard.ts';
import { readSnapshot } from './snapshot.ts';
import { finishStepRun, latestStepRun } from './step-runs.ts';

const isExtra = (s: WorkflowStep): boolean => isAgentStep(s) && s.on_fail === 'ignore';

/** Từ bước `stepId` trở đi chỉ còn bước phụ, và trước đó có bước chính. Workflow chỉ gồm bước phụ → `false`: chưa có gì xong. */
export function onlyExtrasLeft(steps: readonly WorkflowStep[], stepId: string | null): boolean {
  const at = steps.findIndex((s) => s.id === stepId);
  return at > 0 && steps.slice(at).every(isExtra) && !steps.slice(0, at).every(isExtra);
}

/** Ảnh chụp cấu hình git của lượt dở: so và khôi phục trước khi session kết thúc, vì sau đó không còn bước nào làm việc này (INV-21). */
async function unsettledConfig(services: KernelServices, rt: KernelRuntime, row: SessionRow): Promise<GitConfigFailure | null> {
  if (row.workspaceJson === null) return null;
  const ws = WorkspaceInfoSchema.parse(JSON.parse(row.workspaceJson));
  if (ws.gitConfig === undefined) return null;
  if (!rt.worktrees) return { cause: 'git_config_unchecked', message: 'Engine chưa nối worktree: không so được cấu hình git sau lượt agent' };
  return createGitConfigGuard({ services, port: rt.worktrees, sessionId: row.id, ws }).pending();
}

/** Kết thúc session mà `recover()` giao. `stopped`: session bị huỷ hoặc engine tắt giữa chừng → không ghi gì, lần mở sau làm lại. */
export async function finishCutShort(d: { services: KernelServices; rt: KernelRuntime }, id: string, stopped: () => boolean): Promise<void> {
  const { services, rt } = d;
  // `recover()` chạy trong vòng đăng ký handler: chờ để nơi nghe event nối xong rồi mới kết thúc session.
  await new Promise<void>((r) => void setImmediate(r));
  if (stopped()) return;
  const row = readSessionRow(services.db, id);
  const step = row ? readSnapshot(services.db, row.snapshot).workflow.steps.find((s) => s.id === row.currentStepId) : undefined;
  if (row?.state !== 'running' || !step) return;
  const failure = await unsettledConfig(services, rt, row);
  if (stopped()) return;
  services.events.transact((emit) => {
    if (readSessionRow(services.db, id)?.state !== 'running') return;
    const last = latestStepRun(services.db, id, step.id);
    const open = last?.state === 'running' ? last : undefined;
    if (failure) {
      settleGitConfigFailure(services, emit, { sessionId: id, sr: open ?? openStepRun(services, row, step), loop: false, output: undefined, failure });
      return;
    }
    if (open) finishStepRun(services, emit, open, 'failed', { reason: 'interrupted' });
    transitionIn(services, emit, id, 'succeeded', { from: ['running'], detail: { cause: 'recover' } });
  });
}
