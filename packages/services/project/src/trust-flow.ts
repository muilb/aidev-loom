// Luồng tin cậy (F12 R2b, INV-21): đọc lại commit cấu hình, chuyển "cần tin cậy lại", `project.trust`, chặn tạo session.
import { ApiFailure, apiError, type Project, type TrustInfo } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { type ProjectRow, type ProjectStore, createProjectStore, toProject, trustOf } from './store.ts';
import { commandsHash as hashCommands, retrust, trustInfoDiff } from '@aidev/service-config';
import { type ConfigGitPort, configRef, reviewOf, trustDiff } from './trust-config.ts';

type Services = Pick<KernelServices, 'events' | 'now'>;

/**
 * Đọc lại tập lệnh ở commit cấu hình (sau fetch / trước khi tạo session). Phép so ở `service-config` (`retrust`, T-12-15):
 * hash đổi và khác tập đã tin cậy → ghi event `trust_required` kèm diff cùng transaction với state (INV-03).
 * Không có cổng đọc cấu hình → giữ nguyên.
 */
export async function refreshTrust(
  services: Services,
  store: ProjectStore,
  config: ConfigGitPort | undefined,
  row: ProjectRow,
  /** Commit cấu hình đã chốt khi nó là base mặc định của project vừa fetch (T-10-08); vắng = `configRef` của project. */
  at?: string,
): Promise<ProjectRow> {
  return (await refreshReview(services, store, config, row, at)).row;
}

async function refreshReview(
  services: Services,
  store: ProjectStore,
  config: ConfigGitPort | undefined,
  row: ProjectRow,
  at?: string,
): Promise<{ row: ProjectRow; files: string[] }> {
  if (!config) return { row, files: [] };
  const review = reviewOf(await config.read(row.path, at ?? configRef(row.meta)));
  // So và ghi trên dòng đọc lại trong transaction (sau `await`): chỉ đổi khoá tập lệnh hiện tại, giữ thay đổi xen giữa
  // (cấu hình, tin cậy vừa cấp); `trust_required` tính theo tập đã tin cậy mới nhất.
  const next = services.events.transact((emit): ProjectRow => {
    const current = store.get(row.id) ?? row;
    const { diff } = retrust(current.id, current.meta, review);
    const patched = store.patch(current.id, () => ({
      currentCommands: review.commands,
      currentCommandsHash: review.commandsHash,
      configSha: review.configSha,
    }));
    if (diff) emit({ type: 'trust_required', actor: 'system', payload: diff });
    return patched ?? current;
  });
  return { row: next, files: review.files };
}

/**
 * `project.trustInfo` (F12 R2, R2b): đọc commit cấu hình bằng git cục bộ (không fetch), cập nhật trạng thái như mọi lần
 * đọc (INV-21), trả toàn bộ lệnh + hai hash mà `project.trust` phải gửi lại; `needs_retrust` → thêm `diff` (thêm / đổi /
 * bỏ, mỗi mục kèm file và `lastCommit`, T-12-15).
 */
export async function trustInfo(services: Services, store: ProjectStore, config: ConfigGitPort | undefined, row: ProjectRow): Promise<TrustInfo> {
  const { row: fresh, files } = await refreshReview(services, store, config, row);
  const state = trustOf(fresh).state;
  const info: TrustInfo = {
    state,
    configSha: fresh.meta.configSha,
    commandsHash: fresh.meta.currentCommandsHash ?? hashCommands([]),
    files,
    commands: fresh.meta.currentCommands,
  };
  if (state !== 'needs_retrust' || !config || fresh.meta.configSha === null) return info;
  const diff = trustDiff(fresh.id, fresh.meta.trustedCommands, fresh.meta.currentCommands);
  return { ...info, diff: await trustInfoDiff(config, fresh.path, fresh.meta.configSha, diff) };
}

/** `project.trust` (F12 R2 / R2b): chỉ tin cậy đúng tập dev đã xem — hash gửi lên phải khớp tập lệnh hiện tại. */
export async function grantTrust(
  services: Services,
  store: ProjectStore,
  config: ConfigGitPort | undefined,
  row: ProjectRow,
  configSha: string | null,
  commandsHash: string,
): Promise<Project> {
  const fresh = await refreshTrust(services, store, config, row);
  const next = services.events.transact((emit): ProjectRow => {
    // So và ghi trên dòng đọc lại: hai hash phải khớp bản dev đã xem (`project.trustInfo`); lệch → `conflict`,
    // không ghi đè (AC-12-38). Chỉ ghi khoá tin cậy, giữ thay đổi xen giữa.
    const cur = store.get(fresh.id) ?? fresh;
    if (cur.meta.currentCommandsHash !== commandsHash || cur.meta.configSha !== configSha) {
      throw new ApiFailure(
        apiError('conflict', 'Tập lệnh đã đổi từ lúc xem — xem lại trước khi tin cậy', {
          reason: 'commands_changed',
          details: { commandsHash: cur.meta.currentCommandsHash, configSha: cur.meta.configSha },
        }),
      );
    }
    const patched = store.patch(cur.id, (c) => ({ trustedCommandsHash: commandsHash, trustedCommands: c.meta.currentCommands })) ?? cur;
    emit({ type: 'trust_granted', actor: 'user', payload: { projectId: patched.id, commandsHash, configSha: patched.meta.configSha } });
    return patched;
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
