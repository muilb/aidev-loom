// Cổng tạo session theo project (T-12-18; port `ProjectGate` của lõi, engine-host nối). Mỗi lần tạo session đọc lại commit
// cấu hình (F12 R2b), rồi chặn theo thứ tự 02 §13: `trust_required` (cần tin cậy lại; chưa tin cậy + bước `check`,
// AC-12-02) → `requires_unmet` (`requires` không thoả hoặc file ràng buộc có major lạ, 02 §3.9b, AC-12-27) → file ràng buộc
// sai schema → `identity_missing` (bước ghi file, F02 R7, AC-12-31) → `fieldErrors` của bước `check` (F08 R6).
// Chỉ chặn project đang tạo session; project khác không bị ảnh hưởng.
import { ApiFailure, apiError, type Workflow } from '@aidev/contracts';
import type { KernelServices, ProjectGate } from '@aidev/kernel';
import {
  type TeamConfigProblem, readChecks, readPolicy, readProjectGuards, readTeamConstraints, workflowChecksErrors,
} from '@aidev/service-config';
import { type ProjectRow, createProjectStore, trustOf } from './store.ts';
import { type ConfigGitPort, trustDiff } from './trust-config.ts';
import { refreshTrust } from './trust-flow.ts';

export interface ProjectGateDeps {
  /** Vắng = engine chưa nối đọc `.aidev/` → chỉ kiểm tin cậy (theo trạng thái đã lưu) và danh tính. */
  config?: ConfigGitPort | undefined;
  /** Phiên bản app cho `requires` (T-12-44); vắng → `requires` có khai coi là không thoả. */
  appVersion?: string | undefined;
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

async function configGate(config: ConfigGitPort, row: ProjectRow, workflow: Workflow, appVersion: string | undefined): Promise<{
  constraints: ApiFailure | null;
  checks: ApiFailure | null;
}> {
  const ref = { path: row.path, remote: row.meta.remote, baseBranch: row.meta.baseBranch, lastFetchAt: row.meta.lastFetchAt };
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
    constraints = failure('validation_failed', 'File ràng buộc trong .aidev/ không hợp lệ', { problems });
  }
  const fieldErrors = checks ? workflowChecksErrors(checks, workflow.steps) : {};
  const checkFail = Object.keys(fieldErrors).length > 0 ? failure('validation_failed', 'Bước check không có trong .aidev/checks.yaml', { fieldErrors }) : null;
  return { constraints, checks: checkFail };
}

export function createProjectGate(services: Pick<KernelServices, 'db' | 'events' | 'now'>, deps: ProjectGateDeps = {}): ProjectGate {
  const store = createProjectStore(services.db);
  return {
    async check({ projectId, workflow, writes }) {
      const row = store.getActive(projectId);
      if (!row) return failure('not_found', 'Không có project', { reason: 'project_not_found' });
      // "Mỗi lần đọc commit cấu hình … tạo session" (F12 R2b): đổi tập lệnh → needs_retrust + event, rồi mới kiểm.
      const fresh = await refreshTrust(services, store, deps.config, row);
      const trust = trustGate(fresh, workflow);
      if (trust) return trust;
      const cfg = deps.config ? await configGate(deps.config, fresh, workflow, deps.appVersion) : { constraints: null, checks: null };
      if (cfg.constraints) return cfg.constraints;
      if (writes && fresh.meta.identity === null) {
        return failure('validation_failed', 'Thiếu danh tính git (user.name / user.email) cho bước ghi file', { reason: 'identity_missing' });
      }
      return cfg.checks;
    },
  };
}
