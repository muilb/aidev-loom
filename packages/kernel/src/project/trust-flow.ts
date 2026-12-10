// Luồng tin cậy (F12 R2b, INV-21): đọc lại commit cấu hình, chuyển "cần tin cậy lại", `project.trust`, chặn tạo session.
import { ApiFailure, apiError, type Project } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { type ProjectRow, type ProjectStore, createProjectStore, toProject } from './store.ts';
import { type ConfigReader, configRef, reviewOf, trustDiff } from './trust-config.ts';

type Services = Pick<KernelServices, 'events' | 'now'>;

/**
 * Đọc lại tập lệnh ở commit cấu hình (sau fetch / trước khi tạo session). Hash đổi và khác tập đã tin cậy
 * → ghi event `trust_required` kèm diff cùng transaction với state (INV-03). Không có cổng đọc cấu hình → giữ nguyên.
 */
export async function refreshTrust(services: Services, store: ProjectStore, config: ConfigReader | undefined, row: ProjectRow): Promise<ProjectRow> {
  if (!config) return row;
  const review = reviewOf(await config.read(row.path, configRef(row.meta)));
  const next: ProjectRow = {
    ...row,
    meta: { ...row.meta, currentCommands: review.commands, currentCommandsHash: review.commandsHash, configSha: review.configSha },
  };
  const { trustedCommandsHash, currentCommandsHash } = row.meta;
  const becameUntrusted = trustedCommandsHash !== null && review.commandsHash !== trustedCommandsHash && review.commandsHash !== currentCommandsHash;
  services.events.transact((emit) => {
    store.save(next);
    if (becameUntrusted) {
      emit({ type: 'trust_required', actor: 'system', payload: trustDiff(row.id, row.meta.trustedCommands, review.commands) });
    }
  });
  return next;
}

/** `project.trust` (F12 R2 / R2b): chỉ tin cậy đúng tập dev đã xem — hash gửi lên phải khớp tập lệnh hiện tại. */
export async function grantTrust(
  services: Services,
  store: ProjectStore,
  config: ConfigReader | undefined,
  row: ProjectRow,
  configSha: string | null,
  commandsHash: string,
): Promise<Project> {
  const fresh = await refreshTrust(services, store, config, row);
  // Hai hash phải khớp bản dev đã xem (`project.trustInfo`); lệch → `conflict`, không ghi đè (AC-12-38).
  if (fresh.meta.currentCommandsHash !== commandsHash || fresh.meta.configSha !== configSha) {
    throw new ApiFailure(
      apiError('conflict', 'Tập lệnh đã đổi từ lúc xem — xem lại trước khi tin cậy', {
        reason: 'commands_changed',
        details: { commandsHash: fresh.meta.currentCommandsHash, configSha: fresh.meta.configSha },
      }),
    );
  }
  const next: ProjectRow = {
    ...fresh,
    meta: { ...fresh.meta, trustedCommandsHash: commandsHash, trustedCommands: fresh.meta.currentCommands },
  };
  services.events.transact((emit) => {
    store.save(next);
    emit({ type: 'trust_granted', actor: 'user', payload: { projectId: next.id, commandsHash, configSha: next.meta.configSha } });
  });
  return toProject(next);
}

/**
 * Chặn tạo session cho project chưa / cần tin cậy lại (F12 R2b): ném `trust_required` kèm diff.
 * Dùng bởi luồng tạo session (F02) sau khi đã đọc lại commit cấu hình bằng `refreshTrust`.
 */
export function assertTrusted(services: Pick<KernelServices, 'db'>, projectId: string): void {
  const row = createProjectStore(services.db).getActive(projectId);
  if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const { trustedCommandsHash, currentCommandsHash } = row.meta;
  if (trustedCommandsHash !== null && trustedCommandsHash === currentCommandsHash) return;
  throw new ApiFailure(
    apiError('trust_required', 'Project cần tin cậy lại trước khi tạo session', {
      trust: trustDiff(row.id, row.meta.trustedCommands, row.meta.currentCommands),
    }),
  );
}
