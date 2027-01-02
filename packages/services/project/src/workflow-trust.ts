// Tin cậy workflow của project theo nội dung (F12 R2d, INV-21; T-05-11): tập cặp (file, mã nội dung) trong meta của project, và
// phần kiểm ở cổng tạo session. File đọc qua cổng do engine-host nối; không đọc được đủ thì chặn.
import { createHash } from 'node:crypto';
import {
  ApiFailure, apiError, isRepoTrustKind, UserWorkflowPathSchema, WORKFLOW_CHANGED, workflowFilesHashInput, type WorkflowTrustFile, type WorkflowTrustRequired,
} from '@aidev/contracts';
import type { KernelServices, WorkflowEntry } from '@aidev/kernel';
import { createProjectStore, type ProjectMeta, type ProjectRow, type ProjectStore } from './store.ts';

/** Số mục giữ lại (F12 R2d). Đầy thì bỏ mục được tin cậy lâu nhất: file đó phải tin cậy lại. */
const MAX_FILES = 500;

/** Một file của workflow ở một commit; `sha256` null = không đọc được đủ. */
export type WorkflowFileRead = Omit<WorkflowTrustFile, 'sha256'> & { sha256: string | null };

export interface WorkflowFilesPort {
  /** File của đúng workflow này, mọi `prompt_file` nó dùng, file lệnh mà prompt gọi và file hướng dẫn của vai trò, ở commit `sha` (object git, không fetch). Lỗi đọc thì ném. */
  read(req: { projectId: string; entry: WorkflowEntry; sha: string }): Promise<readonly WorkflowFileRead[]>;
}

/** So với tập đã tin cậy: `changed` = file đã được tin cậy với nội dung khác, `new` = chưa từng. */
export function workflowFileTrust(meta: Pick<ProjectMeta, 'trustedWorkflowFiles'>, f: WorkflowFileRead): 'trusted' | 'changed' | 'new' | 'unreadable' {
  if (f.sha256 === null) return 'unreadable';
  const known = meta.trustedWorkflowFiles.filter((t) => t.kind === f.kind && t.path === f.path);
  if (known.length === 0) return 'new';
  return known.some((t) => t.sha256 === f.sha256) ? 'trusted' : 'changed';
}

/** Chặn session dùng workflow của project khi có file chưa tin cậy đúng nội dung hoặc không đọc được; null = cho qua. */
export async function workflowTrustGate(
  store: ProjectStore, port: WorkflowFilesPort | undefined, row: ProjectRow, entry: WorkflowEntry, sha: string | undefined,
): Promise<ApiFailure | null> {
  if (sha === undefined) throw new Error('service-project: thiếu commit đã tra workflow của project');
  const read = port ? await port.read({ projectId: row.id, entry, sha }).catch(() => []) : [];
  const files: readonly WorkflowFileRead[] = read.some((f) => f.kind === 'workflow') ? read : [{ kind: 'workflow', path: '.aidev/workflows', sha256: null }];
  // Dòng đọc lại sau khi chờ git: project vừa gỡ, hay đăng ký lại (tập tin cậy về rỗng), thì theo trạng thái mới.
  const now = store.getActive(row.id);
  if (now?.path !== row.path) return new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const bad = files.flatMap((f): WorkflowTrustRequired['files'] => {
    const reason = workflowFileTrust(now.meta, f);
    return reason === 'trusted' ? [] : [{ kind: f.kind, path: f.path, reason }];
  });
  if (bad.length === 0) return null;
  const why = bad.some((f) => f.reason === 'unreadable') ? 'có file không đọc được đủ' : 'chưa được tin cậy đúng nội dung này';
  return new ApiFailure(apiError('trust_required', `Workflow ${entry.workflow.id} của project ${why}`, {
    trust: { projectId: row.id, added: [], changed: [], removed: [], workflow: { id: entry.workflow.id, configSha: sha, files: bad } },
  }));
}

/**
 * Ghi các file dev vừa xem vào tập đã tin cậy kèm event `trust_granted`, cùng transaction (INV-03). Bên gọi đã đọc lại và so
 * `files` với commit `configSha` của repo `root`; ở đây cộng vào dòng đọc lại, nên hai lần bấm chồng nhau không mất của nhau.
 */
export function grantWorkflowTrust(
  services: Pick<KernelServices, 'db' | 'events'>, req: { projectId: string; root: string; id: string; configSha: string; files: readonly WorkflowTrustFile[] },
): void {
  const store = createProjectStore(services.db);
  const { projectId, configSha, files } = req;
  services.events.transact((emit) => {
    const row = store.getActive(projectId);
    if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    const main = files.find((f) => f.kind === 'workflow');
    if (row.path !== req.root || !main) throw new ApiFailure(apiError('conflict', 'Project đã đổi từ lúc xem workflow', { reason: WORKFLOW_CHANGED }));
    const kept = row.meta.trustedWorkflowFiles.filter((t) => !files.some((f) => f.kind === t.kind && f.path === t.path && f.sha256 === t.sha256));
    // Workflow của người dùng (F05 R2b): project chỉ giữ file lệnh và file hướng dẫn của repo, phần còn lại app nhớ riêng.
    const own = files.filter((f) => isRepoTrustKind(f.kind) || !UserWorkflowPathSchema.safeParse(f.path).success);
    store.patch(projectId, () => ({ trustedWorkflowFiles: [...kept, ...own].slice(-MAX_FILES) }));
    const count = (kind: WorkflowTrustFile['kind']) => files.filter((f) => f.kind === kind).length;
    const [commands, roles] = [count('command'), count('role')];
    const filesHash = createHash('sha256').update(workflowFilesHashInput(files)).digest('hex');
    emit({ type: 'trust_granted', actor: 'user', payload: { projectId, configSha, workflow: { id: req.id, file: main.path, hash: main.sha256, prompts: count('prompt'), ...(commands > 0 ? { commands } : {}), ...(roles > 0 ? { roles } : {}), filesHash } } });
  });
}
