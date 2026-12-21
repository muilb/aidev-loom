// Phần snapshot của session do `service-config` cung cấp (02 §3.10, INV-04; T-08-12): ràng buộc nhóm đã áp + `teamConfigSha`
// (port lõi `TeamConstraintsPort`, đọc qua `teamConstraints(projectId)` của T-12-16), policy đã hợp (khe `policy`) và tập lệnh
// đã tin cậy (INV-21: so lại lúc chạy). `engine-host` nối vào `KernelRuntime.snapshotSources` / `snapshotSlots`.
// Không đọc được loại ràng buộc → không tạo session (02 §3.9b: không âm thầm bỏ ràng buộc mình không hiểu); cổng T-12-18
// thường đã chặn trước, ở đây chặn lại vì snapshot đọc git lần nữa.
import { ApiFailure, type AppGuard, DEFAULT_POLICY, type TrustCommand, apiError } from '@aidev/contracts';
import type { SnapshotGuard, SnapshotScope, SnapshotSlot, TeamConstraintsPort } from '@aidev/kernel';
import { readPolicy } from './checks-policy.ts';
import { readProjectGuards } from './project-config.ts';
import { type TeamConfigProblem, type TeamConstraintsDeps, type TeamProjectRef, createTeamConstraints } from './team.ts';

export interface SessionConfigDeps extends TeamConstraintsDeps {
  /** Tập lệnh dev đã tin cậy của project (`service-project` lưu); project không có → null. */
  trustedCommands(projectId: string): readonly TrustCommand[] | null;
  /** `security.guards` của Settings (F12 R17), đọc mỗi lần tạo session. */
  appGuards(): readonly AppGuard[];
}

export interface SessionConfigSources {
  team: TeamConstraintsPort;
  trustedCommands(projectId: string): Promise<readonly TrustCommand[]>;
  /** Guard áp cho session (02 §7.3; T-06-23): cấp app đang bật, rồi `.aidev/guards.yaml` đã hợp bản nhóm. */
  guards(scope: SnapshotScope): Promise<readonly SnapshotGuard[]>;
  /** Khe `policy`: `PolicyFile` đã hợp (mặc định ∪ bản nhóm ∪ commit cấu hình); session không project → mặc định. */
  policySlot: SnapshotSlot;
}

const notFound = () => new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));

function unreadable(problems: readonly TeamConfigProblem[]): ApiFailure {
  const list = problems.slice(0, 5).map((p) => `${p.source} ${p.file}: ${p.message}`).join('; ');
  const unsupported = problems.some((p) => p.reason === 'unsupported_major');
  return new ApiFailure(apiError('validation_failed', `File ràng buộc trong .aidev/ không đọc được: ${list}`.slice(0, 4000), unsupported ? { reason: 'requires_unmet' } : {}));
}

/** Guard cấp app đang bật, bỏ cờ `enabled`, đánh dấu nguồn (không cần tin cậy, INV-21). */
export function enabledAppGuards(guards: readonly AppGuard[]): SnapshotGuard[] {
  return guards.filter((g) => g.enabled).map(({ enabled: _on, ...g }) => ({ ...g, source: 'app' }));
}

/** Project đọc ở commit cấu hình đã chốt của session (`configAt`, T-10-08); vắng → như ngoài session. */
const at = <P extends TeamProjectRef | undefined>(p: P, configAt: string | undefined): P => (p === undefined || configAt === undefined ? p : { ...p, configAt });

export function sessionConfigSources(deps: SessionConfigDeps): SessionConfigSources {
  return {
    team: {
      async constraints(projectId, configAt) {
        // Cùng commit mà cổng tạo session đã kiểm (`ProjectGate.prepare` đọc ở `configAt`), không đọc lại ref hiện tại.
        const service = createTeamConstraints({ ...deps, project: (id) => at(deps.project(id), configAt) });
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
    async guards(scope) {
      const app = enabledAppGuards(deps.appGuards());
      if (scope.projectId === null) return app;
      const p = deps.project(scope.projectId);
      if (!p) throw notFound();
      const read = await readProjectGuards(deps.git, at(p, scope.configAt));
      if (read.issues.problems.length > 0) throw unreadable(read.issues.problems);
      return [...app, ...read.items.map(({ source: _side, ...g }) => g)];
    },
    policySlot: {
      key: 'policy',
      async build(scope) {
        if (scope.projectId === null) return DEFAULT_POLICY;
        const p = deps.project(scope.projectId);
        if (!p) throw notFound();
        const read = await readPolicy(deps.git, at(p, scope.configAt));
        if (read.problems.length > 0) throw unreadable(read.problems);
        return read.policy;
      },
    },
  };
}
