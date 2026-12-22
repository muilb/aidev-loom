// Cổng tạo session theo project (T-12-18; port `ProjectGate` của lõi, engine-host nối). Có tiền kiểm workspace (T-10-08)
// thì trước hết chốt base (fetch, base = commit cấu hình, Q-F10-1), namespace, `git lfs` → `base_unavailable` /
// `namespace_missing` / `lfs_missing`. Mỗi lần tạo session đọc lại commit
// cấu hình (F12 R2b), rồi chặn theo thứ tự 02 §13: `trust_required` (cần tin cậy lại; chưa tin cậy + bước `check`,
// AC-12-02; workflow của project chưa tin cậy đúng nội dung, F12 R2d) → `requires_unmet` (`requires` không thoả hoặc file ràng buộc có major lạ, 02 §3.9b, AC-12-27) → file ràng buộc
// sai schema (`constraints_invalid`) → `identity_missing` (bước ghi file, F02 R7, AC-12-31) → `fieldErrors` của bước `check` (F08 R6).
// Chỉ chặn project đang tạo session; project khác không bị ảnh hưởng.
import { ApiFailure, apiError, type Workflow, type WorkflowSource, type WorkspacePin } from '@aidev/contracts';
import type { KernelServices, ProjectGate, ProjectGatePrepared, ProjectGateRequest } from '@aidev/kernel';
import {
  type TeamConfigProblem, readChecks, readPolicy, readProjectGuards, readTeamConstraints, workflowChecksErrors,
} from '@aidev/service-config';
import { freshIdentity } from './manage.ts';
import type { RepoInspector } from './repo-port.ts';
import { type ProjectRow, createProjectStore, reviewMeta, teamRefOf, trustOf } from './store.ts';
import { type ConfigGitPort, trustDiff } from './trust-config.ts';
import { refreshTrust } from './trust-flow.ts';
import { readTrustReview } from './trust-read.ts';
import { type WorkflowFilesPort, workflowTrustGate } from './workflow-trust.ts';
import { type WorkspacePrecheckPort, precheckWorkspace } from './workspace-precheck.ts';

export type { ProjectGatePrepared, ProjectGateRequest } from '@aidev/kernel';

export interface ProjectGateDeps {
  /** Vắng = engine chưa nối đọc `.aidev/` → chỉ kiểm tin cậy (theo trạng thái đã lưu) và danh tính. */
  config?: ConfigGitPort | undefined;
  /** Đọc lại danh tính git khi workflow có bước ghi file (dev vừa sửa `git config`); vắng → giá trị đã lưu. */
  repo?: Pick<RepoInspector, 'identity'> | undefined;
  /** Phiên bản app cho `requires` (T-12-44); vắng → `requires` có khai coi là không thoả. */
  appVersion?: string | undefined;
  /**
   * Tiền kiểm F10 (T-10-08): chốt base, namespace, `git lfs`. Vắng = engine chưa nối workspace → không chốt base, cấu hình
   * đọc ở commit cấu hình của project như trước.
   */
  workspace?: WorkspacePrecheckPort | undefined;
  /** Đọc file workflow của project để so với tập đã tin cậy (F12 R2d); vắng → workflow của project bị chặn. */
  workflows?: WorkflowFilesPort | undefined;
}

/**
 * Nguồn của `workflow` và commit đã tra nó (F12 R2d). Lõi chưa truyền vì chỉ chạy built-in; T-05-12 truyền từ `WorkflowEntry`
 * cùng lúc với việc tra workflow của project. `configAt` chỉ dùng khi không có base đã chốt.
 */
export interface WorkflowOrigin {
  source?: WorkflowSource;
  configAt?: string;
}

export interface ProjectGateFull extends ProjectGate {
  /**
   * Như `check`, kèm tiền kiểm workspace và base đã chốt để lõi lưu cho lúc tạo worktree (F10 R1, Q-F10-1). Lõi chỉ gọi
   * cho workflow có worktree; `check` (workflow không worktree, vd. chat) không fetch, không chốt base.
   */
  prepare(req: ProjectGateRequest & WorkflowOrigin): Promise<ProjectGatePrepared>;
  check(req: Parameters<ProjectGate['check']>[0] & WorkflowOrigin): Promise<ApiFailure | null>;
}

const failure = (code: 'trust_required' | 'validation_failed' | 'not_found', message: string, details: Record<string, unknown>) =>
  new ApiFailure(apiError(code, message, details));

const hasCheck = (w: Workflow): boolean => w.steps.some((s) => s.uses === 'check');

function trustGate(row: ProjectRow, workflow: Workflow): ApiFailure | null {
  const { state } = trustOf(row);
  if (state === 'trusted' || (state === 'untrusted' && !hasCheck(workflow))) return null;
  const message = state === 'untrusted' ? 'Project chưa được tin cậy, không chạy được bước check' : 'Project cần tin cậy lại trước khi tạo session';
  return failure('trust_required', message, { trust: trustDiff(row.id, row.meta.trustedCommands, row.meta.currentCommands) });
}

async function configGate(config: ConfigGitPort, row: ProjectRow, workflow: Workflow, appVersion: string | undefined, at: string | undefined): Promise<{
  constraints: ApiFailure | null;
  checks: ApiFailure | null;
}> {
  // Base đã chốt = commit cấu hình của session (02 §3.9): mọi file `.aidev/` đọc ở đó; bản nhóm vẫn là `origin/<base>`.
  const ref = at !== undefined ? { ...teamRefOf(row), configAt: at } : teamRefOf(row);
  const [team, policy, guards, checks] = await Promise.all([
    readTeamConstraints(config, ref, appVersion),
    readPolicy(config, ref),
    readProjectGuards(config, ref),
    hasCheck(workflow) ? readChecks(config, ref) : Promise.resolve(null),
  ]);
  const problems: TeamConfigProblem[] = [...team.problems, ...policy.problems, ...guards.issues.problems].slice(0, 50);
  const unmet = team.constraints.requires?.satisfied === false || problems.some((p) => p.reason === 'unsupported_major');
  let constraints: ApiFailure | null = null;
  if (unmet) {
    constraints = failure('validation_failed', 'Project cần bản aidev mới hơn', { reason: 'requires_unmet', requires: team.constraints.requires, problems });
  } else if (problems.length > 0) {
    // Không âm thầm bỏ một ràng buộc mình không hiểu (02 §3.9b): file ràng buộc sai schema cũng chặn.
    constraints = failure('validation_failed', 'File ràng buộc trong .aidev/ không hợp lệ', { reason: 'constraints_invalid', problems });
  }
  const fieldErrors = checks ? workflowChecksErrors(checks, workflow.steps) : {};
  const checkFail = Object.keys(fieldErrors).length > 0 ? failure('validation_failed', 'Bước check không có trong .aidev/checks.yaml', { fieldErrors }) : null;
  return { constraints, checks: checkFail };
}

/**
 * Tập lệnh ở commit cấu hình của session khi nó không phải base mặc định của project (base khác, base local): so với tập đã
 * tin cậy mà không ghi vào project (trạng thái tin cậy của project gắn với commit cấu hình ngoài session).
 */
async function trustAt(config: ConfigGitPort, row: ProjectRow, at: string): Promise<ProjectRow> {
  return { ...row, meta: { ...row.meta, ...reviewMeta(await readTrustReview(config, teamRefOf(row), at)) } };
}

export function createProjectGate(services: Pick<KernelServices, 'db' | 'events' | 'now'>, deps: ProjectGateDeps = {}): ProjectGateFull {
  const store = createProjectStore(services.db);
  async function gate({ projectId, workflow, writes, base, forkSha, source, configAt }: ProjectGateRequest & WorkflowOrigin, precheck: boolean): Promise<ProjectGatePrepared> {
    const row = store.getActive(projectId);
    if (!row) return { blocked: failure('not_found', 'Không có project', { reason: 'project_not_found' }) };
    let pin: WorkspacePin | null = null;
    let current = row;
    if (precheck && deps.workspace) {
      const pre = await precheckWorkspace(services, store, deps.workspace, row, base, forkSha);
      if (!pre.ok) return { blocked: pre.failure };
      pin = pre.pin;
      current = pre.row;
    }
    // "Mỗi lần đọc commit cấu hình … tạo session" (F12 R2b): đổi tập lệnh → needs_retrust + event, rồi mới kiểm. Base mặc
    // định vừa fetch → tin cậy lại ở đúng commit đã chốt (ghi vào project); base khác → chỉ so, không ghi.
    const fresh = pin === null || pin.projectBase
      ? await refreshTrust(services, store, deps.config, current, pin?.baseSha)
      : deps.config ? await trustAt(deps.config, current, pin.baseSha) : current;
    const trust = trustGate(fresh, workflow);
    // Không đọc được bản nhóm: vẫn chặn, nhưng báo đúng nguyên nhân (`constraints_invalid`) trước; diff lệnh khi đó không đủ.
    if (trust && fresh.meta.teamUnreadable === null) return { blocked: trust };
    const content = source === 'project' ? await workflowTrustGate(store, deps.workflows, fresh, workflow, pin?.baseSha ?? configAt) : null;
    if (content) return { blocked: content };
    const cfg = deps.config
      ? await configGate(deps.config, fresh, workflow, deps.appVersion, pin?.baseSha)
      : { constraints: null, checks: null };
    const denied = cfg.constraints ?? trust;
    if (denied) return { blocked: denied };
    if (writes && (await freshIdentity(deps.repo, fresh)) === null) {
      return { blocked: failure('validation_failed', 'Thiếu danh tính git (user.name / user.email) cho bước ghi file', { reason: 'identity_missing' }) };
    }
    return cfg.checks ? { blocked: cfg.checks } : { blocked: null, pin };
  }
  return {
    prepare: (req) => gate(req, true),
    async check(req) {
      return (await gate(req, false)).blocked;
    },
  };
}
