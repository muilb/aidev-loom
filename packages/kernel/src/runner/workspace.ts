// Worktree của session (F10 R1, §6; T-10-08): khi session `running` lần đầu, tạo worktree từ đúng `baseSha` đã chốt lúc
// tạo (`workspace_pin_json`), rồi ghi `workspace_json` + event `workspace_created` cùng transaction (INV-03). Có
// `workspace_json` nghĩa là có worktree; lần chạy sau (resume) dùng lại. `ctx.workspace` dựng từ `workspace_json`.
import { redactSecrets, WorkspaceInfoSchema, WorkspacePinSchema, pinStartSha, type WorkspaceInfo } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { readSnapshotBrief, type SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import type { SessionWorktreePort } from '../session/worktree-port.ts';
import { transition } from '../session/transition.ts';
import type { SessionWorkspace } from './step-type.ts';

class WorkspaceFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceFailure';
  }
}

const isConfigError = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'config_error';

function failWorkspace(services: KernelServices, id: string, err: unknown): void {
  const reason = isConfigError(err) ? 'config_error' : 'workspace_error';
  // Gọi lại được: `create` đã dọn phần vừa tạo, `workspace_json` chưa ghi → resume tạo lại từ cùng `baseSha`.
  transition(services, id, 'failed', { reason, resumable: true, from: ['running'], detail: { cause: 'workspace_create' } });
}

/**
 * Worktree của session đang `running`: đã có → đọc `workspace_json`; có base đã chốt mà chưa có worktree → tạo; không có
 * base đã chốt → `null` (session không dùng worktree). Tạo lỗi → session `failed` (`workspace_error` / `config_error`),
 * trả `'stop'`. Bị huỷ / tắt engine giữa chừng → `'stop'`, không đổi trạng thái (lệnh đó quyết định).
 */
export async function ensureWorkspace(
  d: { services: KernelServices; rt: KernelRuntime; onError?: ((err: unknown) => void) | undefined },
  row: SessionRow,
  signal: AbortSignal,
): Promise<WorkspaceInfo | null | 'stop'> {
  const { services, rt } = d;
  if (row.workspaceJson !== null) return WorkspaceInfoSchema.parse(JSON.parse(row.workspaceJson));
  if (row.workspacePinJson === null) return null;
  let info: WorkspaceInfo;
  let durationMs: number;
  try {
    const pin = WorkspacePinSchema.parse(JSON.parse(row.workspacePinJson));
    const project = row.projectId === null ? undefined : rt.projects.get(row.projectId);
    if (!rt.worktrees) throw new WorkspaceFailure('engine chưa nối worktree (adapters/git)');
    if (!project) throw new WorkspaceFailure(`không còn project ${row.projectId ?? '-'}`);
    const workflowId = readSnapshotBrief(services.db, row.snapshot).workflowId;
    const wt = await rt.worktrees.create({ repo: project.path, sessionId: row.id, seq: row.seq, title: row.title, workflowId, pin, signal });
    // Worktree phải ở đúng commit đã chốt lúc tạo session (Q-F10-1, AC-10-15): không lấy base mới hơn khi chạy.
    const start = pinStartSha(pin);
    if (wt.headSha !== start) throw new WorkspaceFailure(`worktree ở ${wt.headSha}, không phải commit đã chốt ${start}`);
    durationMs = wt.durationMs;
    info = WorkspaceInfoSchema.parse({
      path: wt.path, gitDir: wt.gitDir, branch: wt.branch, baseSha: pin.baseSha, baseBranch: pin.baseBranch, baseRef: pin.baseRef,
      ...(pin.fetchedAt !== undefined ? { fetchedAt: pin.fetchedAt } : {}),
      ...(pin.fetchStale ? { fetchStale: true } : {}),
      ...(pin.sparse ? { sparse: pin.sparse } : {}),
      lfs: pin.lfs, submodules: pin.submodules,
    });
  } catch (err) {
    if (signal.aborted) return 'stop';
    d.onError?.(err);
    failWorkspace(services, row.id, err);
    return 'stop';
  }
  // Ghi cả khi vừa bị huỷ: worktree đã có trên đĩa, dọn dẹp (R9) cần biết.
  services.events.transact((emit) => {
    const r = services.db
      .prepare('UPDATE sessions SET workspace_json = ?, updated_at = ? WHERE id = ? AND workspace_json IS NULL')
      .run(JSON.stringify(info), services.now(), row.id);
    if (r.changes !== 1) return;
    emit({
      type: 'workspace_created', actor: 'system', sessionId: row.id,
      payload: {
        path: redactSecrets(info.path), branch: info.branch, baseSha: info.baseSha, baseBranch: info.baseBranch, baseRef: info.baseRef,
        ...(info.fetchStale ? { fetchStale: true } : {}), durationMs,
      },
    });
  });
  return signal.aborted ? 'stop' : info;
}

/** Đường dẫn → băm nội dung (`null` = đã xoá). */
export type FileStates = Readonly<Record<string, string | null>>;

/** Worktree với `gitDir` đã ghim; thiếu → lỗi, không tin file `.git` trong cây. */
function pinned(info: WorkspaceInfo): { path: string; gitDir: string } {
  if (info.gitDir === undefined) throw new Error('kernel: workspace_json thiếu gitDir');
  return { path: info.path, gitDir: info.gitDir };
}

/** File đổi so với commit `baseSha`; port không có `fileStates` → băm rỗng (chỉ so được đường dẫn). */
async function statesSince(port: SessionWorktreePort, info: WorkspaceInfo, baseSha: string): Promise<FileStates> {
  const req = { ...pinned(info), baseSha };
  if (port.fileStates) return port.fileStates(req);
  return Object.fromEntries((await port.changedFiles(req)).map((f) => [f, '']));
}

/** File chưa commit: đổi so với `lastHead` = commit cuối engine đã ghi nhận (02 §2.5). */
export const pendingStates = async (port: SessionWorktreePort, info: WorkspaceInfo, lastHead: string): Promise<FileStates> =>
  statesSince(port, info, lastHead);

/** `ctx.workspace` từ `workspace_json`; `pendingFiles` do người gọi dựng (việc dở thuộc về từng bước, `step-files.ts`). */
export function workspaceHandle(port: SessionWorktreePort, info: WorkspaceInfo, pendingFiles: () => Promise<readonly string[]>): SessionWorkspace {
  return {
    path: info.path,
    branch: info.branch,
    baseSha: info.baseSha,
    head: () => port.readHead(pinned(info)),
    changedFiles: () => port.changedFiles({ ...pinned(info), baseSha: info.baseSha }),
    pendingFiles,
    changedSince: (sha) => port.changedFiles({ ...pinned(info), baseSha: sha }),
    fileStates: () => statesSince(port, info, info.baseSha),
  };
}
