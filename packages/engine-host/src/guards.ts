// Nguồn guard của snapshot (02 §7.3, F12 R17; T-06-23): guard cấp app đang bật, rồi `.aidev/guards.yaml` đã hợp bản nhóm
// (`service-config`), đọc ở commit cấu hình đã chốt của session. File sai → không tạo session (02 §3.9b).
import { ApiFailure, type AppGuard, apiError } from '@aidev/contracts';
import type { SnapshotGuard, SnapshotScope } from '@aidev/kernel';
import { type ConfigGitPort, readProjectGuards, type TeamProjectRef } from '@aidev/service-config';

/** Guard cấp app đang bật, bỏ cờ `enabled`, đánh dấu nguồn (không cần tin cậy, INV-21). */
export function enabledAppGuards(guards: readonly AppGuard[]): SnapshotGuard[] {
  return guards.filter((g) => g.enabled).map(({ enabled: _on, ...g }) => ({ ...g, source: 'app' }));
}

export interface GuardSourceDeps {
  git: ConfigGitPort;
  project(id: string): TeamProjectRef | undefined;
  /** `security.guards` của Settings, đọc mỗi lần tạo session. */
  appGuards(): readonly AppGuard[];
}

export async function sessionGuardSource(d: GuardSourceDeps, scope: Pick<SnapshotScope, 'projectId' | 'configAt'>): Promise<readonly SnapshotGuard[]> {
  const app = enabledAppGuards(d.appGuards());
  if (scope.projectId === null) return app;
  const p = d.project(scope.projectId);
  if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const { items, issues } = await readProjectGuards(d.git, scope.configAt === undefined ? p : { ...p, configAt: scope.configAt });
  if (issues.problems.length > 0) {
    const list = issues.problems.slice(0, 5).map((x) => `${x.source} ${x.file}: ${x.message}`).join('; ');
    throw new ApiFailure(apiError('validation_failed', `File ràng buộc trong .aidev/ không đọc được: ${list}`.slice(0, 4000)));
  }
  return [...app, ...items.map(({ source: _side, ...g }) => g)];
}
