// `project.register` (F12 R1): kiểm gốc repo, commit, trùng; cảnh báo danh tính / remote / LFS / submodule; fetch một lần.
import path from 'node:path';
import { ApiFailure, apiError, type ApiOutput, type ApiErrorCode, type REGISTER_WARNINGS } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import type { RepoInspection, RepoInspector } from './repo-port.ts';
import { type ProjectMeta, type ProjectRow, type ProjectStore, newUlid, redactRemote, toProject } from './store.ts';
import { commandsHash } from './trust.ts';

type RegisterWarning = (typeof REGISTER_WARNINGS)[number];
type OkInspection = Extract<RepoInspection, { kind: 'ok' }>;

export const projectFail = (code: ApiErrorCode, message: string, extra: Parameters<typeof apiError>[2] = {}) =>
  new ApiFailure(apiError(code, message, extra));

/** Lỗi R1 có lý do + đường dẫn gốc đúng (AC-12-01); trả thông tin repo khi hợp lệ. */
function assertRegistrable(info: RepoInspection, dir: string): OkInspection {
  if (info.kind === 'not_repo') throw projectFail('invalid_input', 'Thư mục không phải repo git', { reason: 'not_repo', details: { path: dir } });
  if (info.kind === 'not_root') {
    throw projectFail('invalid_input', 'Không phải thư mục gốc repo', { reason: 'not_repo_root', details: { repoRoot: info.root } });
  }
  if (!info.hasCommit) throw projectFail('invalid_input', 'Repo chưa có commit nào', { reason: 'no_commits', details: { repoRoot: info.root } });
  return info;
}

function warningsOf(info: OkInspection): RegisterWarning[] {
  const w: RegisterWarning[] = [];
  if (info.identity === null) w.push('identity_missing');
  if (info.remote === null) w.push('no_remote');
  else if (info.remoteDefaultBranch === null) w.push('no_remote_default_branch');
  if (info.usesLfs && !info.lfsAvailable) w.push('lfs_missing');
  if (info.hasSubmodules) w.push('submodules');
  return w;
}

export async function registerProject(
  services: Pick<KernelServices, 'events' | 'now'>,
  store: ProjectStore,
  repo: RepoInspector,
  input: { path: string; name?: string | undefined },
): Promise<ApiOutput<'project.register'>> {
  const dir = path.resolve(input.path);
  const info = assertRegistrable(await repo.inspect(dir), dir);
  const existing = store.findByPath(info.root);
  if (existing && existing.meta.removedAt === null) {
    throw projectFail('conflict', 'Project đã có trong app', { reason: 'duplicate', details: { projectId: existing.id, path: existing.path } });
  }
  const warnings = warningsOf(info);

  // Fetch branch mặc định một lần để đọc cấu hình nhóm (F12 R1, 02 §3.9).
  let lastFetchAt: number | null = null;
  if (info.remote !== null && info.remoteDefaultBranch !== null) {
    if ((await repo.fetchBranch(info.root, info.remoteDefaultBranch)).ok) lastFetchAt = services.now();
    else warnings.push('fetch_failed');
  }

  // Tập lệnh cần tin cậy: T-12-12 đọc `.aidev/` ở commit cấu hình; tới lúc đó là tập rỗng.
  const trust = { configSha: null, files: [], commands: [], commandsHash: commandsHash([]) };
  const name = input.name ?? (path.basename(info.root) || info.root);
  const meta: ProjectMeta = {
    remote: redactRemote(info.remote),
    baseBranch: info.remoteDefaultBranch ?? info.headBranch,
    lastFetchAt,
    identity: info.identity,
    trustedCommandsHash: null,
    currentCommandsHash: trust.commandsHash,
    removedAt: null,
  };

  const row = services.events.transact((emit): ProjectRow => {
    // Đăng ký lại project đã gỡ (F12 R4): giữ id cũ để session cũ gắn lại đúng thư mục.
    const r: ProjectRow = existing
      ? { ...existing, name, path: info.root, meta }
      : { id: newUlid(services.now()), name, path: info.root, createdAt: services.now(), meta };
    if (existing) store.save(r);
    else store.insert(r);
    emit({ type: 'project_registered', actor: 'user', payload: { projectId: r.id, name: r.name, path: r.path, warnings } });
    return r;
  });
  return { project: toProject(row), warnings, trust };
}
