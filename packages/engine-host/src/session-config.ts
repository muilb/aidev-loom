// Nối phần cấu hình của session (T-08-12): snapshot ghi ràng buộc nhóm đã áp + `teamConfigSha` (port lõi `TeamConstraintsPort`
// → `teamConstraints(projectId)` của service-config, T-12-16), policy đã hợp (khe `policy`) và tập lệnh đã tin cậy của project
// (`service-project` lưu); lúc chạy `ctx.checks` so lại từng lệnh với tập đã tin cậy của snapshot (INV-21, F08 R1c).
import type { StepGatewayAt, StepGateways } from '@aidev/contracts';
import { type KernelServices, type SnapshotSlot, type SnapshotSources, readSnapshot } from '@aidev/kernel';
import { type ConfigGitPort, type RuntimeTrust, createRuntimeTrust, sessionConfigSources, trustedChecksRunner } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import { unsupportedStepGateways } from './step-gateways.ts';

export interface SessionConfigWiring {
  snapshotSources: SnapshotSources;
  snapshotSlots: SnapshotSlot[];
  trust: RuntimeTrust;
  /** Gateway của step run, `checks` có kiểm tin cậy trước khi chạy (bọc `base`). */
  stepGateways(at: StepGatewayAt): StepGateways;
}

export function sessionConfigWiring(
  services: Pick<KernelServices, 'db'>,
  config: ConfigGitPort,
  appVersion: string | undefined,
  base: (at: StepGatewayAt) => StepGateways = unsupportedStepGateways,
): SessionConfigWiring {
  const store = createProjectStore(services.db);
  const src = sessionConfigSources({
    git: config,
    appVersion,
    project(id) {
      const row = store.getActive(id);
      if (!row) return undefined;
      const { remote, baseBranch, lastFetchAt, fetchedBase } = row.meta;
      return { path: row.path, remote, baseBranch, lastFetchAt, fetchedBase };
    },
    trustedCommands: (id) => store.getActive(id)?.meta.trustedCommands ?? null,
  });
  const trust = createRuntimeTrust((hash) => readSnapshot(services.db, hash).trustedCommands);
  const snapshotOf = (sessionId: string): string =>
    services.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(sessionId)?.h ?? '';
  return {
    snapshotSources: { team: src.team, trustedCommands: src.trustedCommands },
    snapshotSlots: [src.policySlot],
    trust,
    stepGateways(at) {
      const g = base(at);
      // Snapshot không đọc được → hash rỗng → tập đã tin cậy rỗng → không chạy lệnh nào (fail-closed).
      return { ...g, checks: trustedChecksRunner(g.checks as Parameters<typeof trustedChecksRunner>[0], trust, snapshotOf(at.sessionId)) };
    },
  };
}
