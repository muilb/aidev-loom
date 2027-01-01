// Nối phần cấu hình của session (T-08-12): snapshot ghi ràng buộc nhóm đã áp + `teamConfigSha` (port lõi `TeamConstraintsPort`
// → `teamConstraints(projectId)` của service-config, T-12-16), policy đã hợp (khe `policy`) và tập lệnh đã tin cậy của project
// (`service-project` lưu); lúc chạy `ctx.checks` so lại từng lệnh với tập đã tin cậy của snapshot (INV-21, F08 R1c).
import type { StepGatewayAt, StepGateways } from '@aidev/contracts';
import { type GuardTrust, type KernelRuntime, type KernelServices, type SnapshotSlot, type SnapshotSources, readSnapshot } from '@aidev/kernel';
import { type ConfigGitPort, type RuntimeTrust, createRuntimeTrust, guardCommand, sessionConfigSources, trustedChecksRunner } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import type { GuardTestSource } from './guard-test.ts';
import { sessionGuardSource } from './guards.ts';
import { type PluginSlotDeps, pluginSnapshotSlot, sessionPluginOpener } from './plugin-snapshot.ts';
import { unsupportedStepGateways } from './step-gateways.ts';

export interface SessionConfigWiring {
  snapshotSources: SnapshotSources;
  snapshotSlots: SnapshotSlot[];
  /** Mở plugin snapshot của session cho lượt agent (T-06-27); vắng khi chưa nối git. */
  openPlugin?: KernelRuntime['openPlugin'];
  trust: RuntimeTrust;
  /** So guard `.aidev/` với tập đã tin cậy của snapshot trước khi mở guard (INV-21, T-06-23). */
  guardTrust: GuardTrust;
  /** "Thử guard" (`guard.test`, T-12-26): cùng nguồn guard với snapshot, so với tập đang tin cậy của project. */
  guardTest: GuardTestSource;
  /** Gateway của step run, `checks` có kiểm tin cậy trước khi chạy (bọc `base`). */
  stepGateways(at: StepGatewayAt): StepGateways;
}

export function sessionConfigWiring(
  services: Pick<KernelServices, 'db' | 'events'>,
  config: ConfigGitPort,
  appVersion: string | undefined,
  base: (at: StepGatewayAt) => StepGateways = unsupportedStepGateways,
  /** Khe `plugin` (T-06-26); vắng → snapshot không có plugin. */
  plugins?: Omit<PluginSlotDeps, 'project'>,
): SessionConfigWiring {
  const store = createProjectStore(services.db);
  const settings = createSettingsStore(services);
  const project = (id: string) => {
    const row = store.getActive(id);
    if (!row) return undefined;
    const { remote, baseBranch, lastFetchAt, fetchedBase } = row.meta;
    return { path: row.path, remote, baseBranch, lastFetchAt, fetchedBase };
  };
  const src = sessionConfigSources({ git: config, appVersion, project, trustedCommands: (id) => store.getActive(id)?.meta.trustedCommands ?? null });
  const trust = createRuntimeTrust((hash) => readSnapshot(services.db, hash).trustedCommands);
  const snapshotOf = (sessionId: string): string =>
    services.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(sessionId)?.h ?? '';
  const guardDeps = { git: config, project, appGuards: () => settings.get().security.guards };
  const trustedNow = createRuntimeTrust((projectId) => store.getActive(projectId)?.meta.trustedCommands ?? null);
  return {
    snapshotSources: { team: src.team, trustedCommands: src.trustedCommands, guards: (scope) => sessionGuardSource(guardDeps, scope) },
    snapshotSlots: [src.policySlot, src.prSlot, ...(plugins ? [pluginSnapshotSlot({ ...plugins, project })] : [])],
    ...(plugins ? { openPlugin: sessionPluginOpener(plugins.store) } : {}),
    trust,
    guardTrust: (r) => trust.untrusted(r.snapshotHash, r.projectId, r.guards.map(guardCommand)),
    guardTest: {
      guards: (projectId) => sessionGuardSource(guardDeps, { projectId }),
      trust: (r) => trustedNow.untrusted(r.projectId, r.projectId, r.guards.map(guardCommand)),
    },
    stepGateways(at) {
      const g = base(at);
      // Snapshot không đọc được → hash rỗng → tập đã tin cậy rỗng → không chạy lệnh nào (fail-closed).
      return { ...g, checks: trustedChecksRunner(g.checks as Parameters<typeof trustedChecksRunner>[0], trust, snapshotOf(at.sessionId)) };
    },
  };
}
