// Cổng tạo session theo project (T-12-18; port `ProjectGate` của lõi, engine-host nối), hai bước vì lõi phải biết commit base
// mới tra được workflow (T-05-12). `pin`: chốt base (fetch, base = commit cấu hình, Q-F10-1). `workspace`: namespace, `git lfs`, chỉ
// cho session có worktree. `check`: đọc lại
// commit cấu hình của session (F12 R2b), rồi chặn theo thứ tự 02 §13: `trust_required` (cần tin cậy lại; chưa tin cậy + bước `check`,
// AC-12-02; workflow của project chưa tin cậy đúng nội dung, F12 R2d) → `requires_unmet` (`requires` không thoả hoặc file ràng buộc có major lạ, 02 §3.9b, AC-12-27) → file ràng buộc
// sai schema (`constraints_invalid`) → `identity_missing` (bước ghi file, F02 R7, AC-12-31) → `fieldErrors` của bước `check` (F08 R6).
// Chỉ chặn project đang tạo session; project khác không bị ảnh hưởng.
import { ApiFailure, apiError, pinConfigSha, type SessionBase, type Workflow } from '@aidev/contracts';
import type { KernelServices, ProjectGate, SessionBasePin } from '@aidev/kernel';
import {
  type ChecksRead, type TeamConfigProblem, readChecks, readPolicy, readProjectGuards, readTeamConstraints,
} from '@aidev/service-config';
import { workflowChecksErrors } from '@aidev/service-project-checks';
import { backgroundConfirm } from './confirm-base.ts';
import { freshIdentity, withNewRemote } from './manage.ts';
import type { RepoInspector } from './repo-port.ts';
import { pinPr } from './pr-pin.ts';
import { type ProjectRow, createProjectStore, reviewMeta, teamRefOf, trustOf } from './store.ts';
import { type ConfigGitPort, trustDiff } from './trust-config.ts';
import { refreshTrust } from './trust-flow.ts';
import { readTrustReview } from './trust-read.ts';
import { type WorkflowFilesPort, workflowTrustGate } from './workflow-trust.ts';
import { type NamespaceCheck, type WorkspacePrecheckPort, checkWorkspace, pinBase, readNamespace } from './workspace-precheck.ts';

export interface ProjectGateDeps {
  /** Vắng = engine chưa nối đọc `.aidev/` → chỉ kiểm tin cậy (theo trạng thái đã lưu) và danh tính. */
  config?: ConfigGitPort | undefined;
  /** Đọc lại danh tính git khi workflow có bước ghi file (dev vừa sửa `git config`), và remote vừa thêm; vắng → giá trị đã lưu. `remoteDefault`: vắng → không hỏi lại. */
  repo?: (Pick<RepoInspector, 'identity' | 'remote'> & Partial<Pick<RepoInspector, 'remoteDefault'>>) | undefined;
  /** App đang tắt: dừng việc hỏi ngầm branch mặc định. */
  closing?: AbortSignal | undefined;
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

const failure = (code: 'trust_required' | 'validation_failed' | 'not_found', message: string, details: Record<string, unknown>) =>
  new ApiFailure(apiError(code, message, details));

const hasCheck = (w: Workflow): boolean => w.steps.some((s) => s.uses === 'check');

function trustGate(row: ProjectRow, workflow: Workflow): ApiFailure | null {
  const { state } = trustOf(row);
  if (state === 'trusted' || (state === 'untrusted' && !hasCheck(workflow))) return null;
  const message = state === 'untrusted' ? 'Project chưa được tin cậy, không chạy được bước check' : 'Project cần tin cậy lại trước khi tạo session';
  return failure('trust_required', message, { trust: trustDiff(row.id, row.meta.trustedCommands, row.meta.currentCommands) });
}

/** Phần `.aidev/` của cổng; `workflow.validate` gọi cùng hàm (F05 R11). `checksRead`: `checks.yaml` đã đọc; null = không có bước `check`. */
export async function configGate(config: ConfigGitPort, row: ProjectRow, workflow: Workflow, appVersion: string | undefined, at: string | undefined): Promise<{
  constraints: ApiFailure | null;
  checks: ApiFailure | null;
  checksRead: ChecksRead | null;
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
  return { constraints, checks: checkFail, checksRead: checks };
}

/**
 * Tập lệnh ở commit cấu hình của session khi nó không phải base mặc định của project (base khác, base local): so với tập đã
 * tin cậy mà không ghi vào project (trạng thái tin cậy của project gắn với commit cấu hình ngoài session).
 */
async function trustAt(config: ConfigGitPort, row: ProjectRow, at: string): Promise<ProjectRow> {
  return { ...row, meta: { ...row.meta, ...reviewMeta(await readTrustReview(config, teamRefOf(row), at)) } };
}

export function createProjectGate(services: Pick<KernelServices, 'db' | 'events' | 'now'>, deps: ProjectGateDeps = {}): Required<ProjectGate> {
  const store = createProjectStore(services.db);
  const gone = () => failure('not_found', 'Không có project', { reason: 'project_not_found' });
  const confirmLater = backgroundConfirm(services, store, deps.repo, deps.closing);
  /** Lần đọc namespace bắt đầu cùng lúc chốt base, chờ `workspace` của đúng base đó lấy; dùng một lần. */
  const started = new WeakMap<SessionBasePin, Promise<NamespaceCheck>>();
  return {
    async pin({ projectId, base, forkSha, fromPr }) {
      const saved = store.getActive(projectId);
      if (!saved) return { blocked: gone() };
      if (!deps.workspace) return { blocked: null, pin: null };
      const port = deps.workspace;
      const row = await withNewRemote(services.db, store, deps.repo, saved);
      const namespace = readNamespace(port, row);
      // Lỗi để `workspace` báo; session bị chặn trước đó hoặc không có worktree thì không ai chờ.
      namespace.catch(() => undefined);
      const pinning = (b?: SessionBase, sha?: string) => pinBase(services, store, port, row, b, sha);
      const r = await (fromPr ? pinPr(port, row, fromPr, pinning) : pinning(base, forkSha));
      if (!r.blocked && r.pin) started.set(r.pin, namespace);
      // Vừa fetch được branch base: `origin` đang trả lời, hỏi lại luôn mà session không phải chờ (T-12-69).
      if (!r.blocked && r.pin?.projectBase && !r.pin.fetchStale) confirmLater(row);
      return r;
    },
    async workspace({ projectId, pin }) {
      const row = store.getActive(projectId);
      if (!row) return { blocked: gone() };
      if (!deps.workspace) throw new Error('service-project: chưa nối tiền kiểm workspace mà đã có base');
      const namespace = started.get(pin);
      started.delete(pin);
      return checkWorkspace(deps.workspace, row, pin, namespace);
    },
    async check({ projectId, entry, writes, pin }) {
      const { workflow, source } = entry;
      const row = store.getActive(projectId);
      if (!row) return gone();
      // Commit cấu hình của session: mọi file `.aidev/` dưới đây đọc ở đó.
      const pinned = pin ? pinConfigSha(pin) : undefined;
      const at = pinned ?? entry.configAt;
      // "Mỗi lần đọc commit cấu hình … tạo session" (F12 R2b): đổi tập lệnh → needs_retrust + event, rồi mới kiểm. Base mặc định
      // vừa fetch → tin cậy lại ở đúng commit đã chốt (ghi vào project); commit khác → chỉ so, không ghi.
      const own = pin === null || pin.projectBase;
      // Project không có remote thì không có lần fetch nào để ghi: đọc lại branch base trên máy ở đây, để Tổng quan hiện "cần tin cậy lại".
      const local = !own && row.meta.remote === null;
      const now = own || local ? await refreshTrust(services, store, deps.config, row, own ? pinned : undefined) : row;
      const fresh = deps.config && at !== undefined && ((!own && !local) || now.meta.configSha !== at) ? await trustAt(deps.config, now, at) : now;
      const trust = trustGate(fresh, workflow);
      // Không đọc được bản nhóm: vẫn chặn, nhưng báo đúng nguyên nhân (`constraints_invalid`) trước; diff lệnh khi đó không đủ.
      if (trust && fresh.meta.teamUnreadable === null) return trust;
      const content = source === 'project' ? await workflowTrustGate(store, deps.workflows, fresh, entry, at) : null;
      if (content) return content;
      const cfg = deps.config ? await configGate(deps.config, fresh, workflow, deps.appVersion, at) : { constraints: null, checks: null };
      const denied = cfg.constraints ?? trust;
      if (denied) return denied;
      if (writes && (await freshIdentity(deps.repo, fresh)) === null) {
        return failure('validation_failed', 'Thiếu danh tính git (user.name / user.email) cho bước ghi file', { reason: 'identity_missing' });
      }
      return cfg.checks;
    },
  };
}
