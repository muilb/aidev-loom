// Phần snapshot của session do `service-config` cung cấp (02 §3.10, INV-04; T-08-12): ràng buộc nhóm đã áp + `teamConfigSha`
// (port lõi `TeamConstraintsPort`, đọc qua `teamConstraints(projectId)` của T-12-16), policy đã hợp (khe `policy`) và tập lệnh
// đã tin cậy (INV-21: so lại lúc chạy). `engine-host` nối vào `KernelRuntime.snapshotSources` / `snapshotSlots`.
// Không đọc được loại ràng buộc → không tạo session (02 §3.9b: không âm thầm bỏ ràng buộc mình không hiểu); cổng T-12-18
// thường đã chặn trước, ở đây chặn lại vì snapshot đọc git lần nữa.
import { ApiFailure, DEFAULT_POLICY, type TrustCommand, apiError } from '@aidev/contracts';
import type { SnapshotSlot, TeamConstraintsPort } from '@aidev/kernel';
import { readPolicy } from './checks-policy.ts';
import { type TeamConfigProblem, type TeamConstraintsDeps, createTeamConstraints } from './team.ts';

export interface SessionConfigDeps extends TeamConstraintsDeps {
  /** Tập lệnh dev đã tin cậy của project (`service-project` lưu); project không có → null. */
  trustedCommands(projectId: string): readonly TrustCommand[] | null;
}

export interface SessionConfigSources {
  team: TeamConstraintsPort;
  trustedCommands(projectId: string): Promise<readonly TrustCommand[]>;
  /** Khe `policy`: `PolicyFile` đã hợp (mặc định ∪ bản nhóm ∪ commit cấu hình); session không project → mặc định. */
  policySlot: SnapshotSlot;
}

const notFound = () => new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));

function unreadable(problems: readonly TeamConfigProblem[]): ApiFailure {
  const list = problems.slice(0, 5).map((p) => `${p.source} ${p.file}: ${p.message}`).join('; ');
  const unsupported = problems.some((p) => p.reason === 'unsupported_major');
  return new ApiFailure(apiError('validation_failed', `File ràng buộc trong .aidev/ không đọc được: ${list}`.slice(0, 4000), unsupported ? { reason: 'requires_unmet' } : {}));
}

export function sessionConfigSources(deps: SessionConfigDeps): SessionConfigSources {
  const service = createTeamConstraints(deps);
  return {
    team: {
      async constraints(projectId) {
        const read = await service.teamConstraints(projectId);
        if (!read) throw notFound();
        if (read.problems.length > 0) throw unreadable(read.problems);
        return read.constraints;
      },
    },
    async trustedCommands(projectId) {
      const list = deps.trustedCommands(projectId);
      if (!list) throw notFound();
      return list;
    },
    policySlot: {
      key: 'policy',
      async build(scope) {
        if (scope.projectId === null) return DEFAULT_POLICY;
        const p = deps.project(scope.projectId);
        if (!p) throw notFound();
        const read = await readPolicy(deps.git, p);
        if (read.problems.length > 0) throw unreadable(read.problems);
        return read.policy;
      },
    },
  };
}
