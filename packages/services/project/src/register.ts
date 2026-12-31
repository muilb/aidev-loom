// `project.register` (F12 R1): kiểm gốc repo, commit, trùng; cảnh báo danh tính / remote / LFS / submodule; fetch một lần.
import path from 'node:path';
import { ApiFailure, apiError, DEFAULT_PROJECT_SETTINGS, IdSchema, type ApiOutput, type ApiErrorCode, type REGISTER_WARNINGS } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { RepoInspection, RepoInspector } from './repo-port.ts';
import { type ProjectMeta, type ProjectRow, type ProjectStore, isUsable, newUlid, redactRemote, reviewMeta, teamRefOf, toProject } from './store.ts';
import type { ConfigGitPort } from './trust-config.ts';
import { readTrustReview } from './trust-read.ts';
import { usableBranch } from './branch.ts';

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

/**
 * Tên branch lấy từ repo không phải tên branch hợp lệ (`git check-ref-format --branch`; ví dụ `origin/HEAD` trỏ tới
 * tên lạ do ai đó `symbolic-ref` tay) → coi như không có: không fetch, không làm base (review #261: tên như `main~1`
 * là biểu thức git, đọc ra commit khác). Tên quá 255 ký tự cũng vậy. Remote vắng branch mặc định hợp lệ → cảnh báo `no_remote_default_branch`.
 */
function validBranches(info: OkInspection): OkInspection {
  return { ...info, remoteDefaultBranch: usableBranch(info.remoteDefaultBranch), headBranch: usableBranch(info.headBranch) };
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
  config: ConfigGitPort | undefined,
  input: { path: string; name?: string | undefined },
): Promise<ApiOutput<'project.register'>> {
  const dir = path.resolve(input.path);
  const info = validBranches(assertRegistrable(await repo.inspect(dir), dir));
  const existing = store.findByPath(info.root);
  /** Đúng thư mục này đã có nhưng bị ẩn vì dữ liệu hỏng: dùng lại dòng đó, không báo trùng cho một project người dùng không thấy. */
  const hidden = existing && existing.meta.removedAt === null && !isUsable(existing) ? existing : undefined;
  if (existing && !hidden && existing.meta.removedAt === null) {
    throw projectFail('conflict', 'Project đã có trong app', { reason: 'duplicate', details: { projectId: existing.id, path: existing.path } });
  }
  const warnings = warningsOf(info);

  // Fetch branch mặc định một lần để đọc cấu hình nhóm (F12 R1, 02 §3.9). `origin` vừa không trả lời thì không fetch: chỉ chờ thêm tới hết hạn
  // mạng rồi cũng lỗi; coi như fetch lỗi để người dùng thấy và bấm "Fetch lại" (T-12-64).
  let lastFetchAt: number | null = null;
  let fetchFailedAt: number | null = null;
  if (info.remote !== null && (info.remoteDefaultBranch !== null || !info.remoteReachable)) {
    if (info.remoteReachable && info.remoteDefaultBranch !== null && (await repo.fetchBranch(info.root, info.remoteDefaultBranch)).ok) lastFetchAt = services.now();
    else {
      warnings.push('fetch_failed');
      fetchFailedAt = services.now();
    }
  }

  const name = input.name ?? hidden?.name ?? (path.basename(info.root) || info.root);
  const base: ProjectMeta = hidden?.meta ?? {
    remote: redactRemote(info.remote),
    baseBranch: info.remoteDefaultBranch ?? info.headBranch,
    lastFetchAt,
    fetchedBase: lastFetchAt !== null ? info.remoteDefaultBranch : null,
    identity: info.identity,
    trustedCommandsHash: null,
    currentCommandsHash: null,
    trustedCommands: [],
    currentCommands: [],
    configSha: null,
    currentTeamGuards: [],
    trustedTeamGuards: [],
    teamUnreadable: null,
    trustedWorkflowFiles: [],
    removedAt: null,
    fetchFailedAt,
    configHealth: null,
    // Đăng ký lại sau khi gỡ cũng về mặc định: không lặng lẽ khôi phục ghi đè bảo mật cũ (`readScope`, `allowUnscopedProviders`).
    settings: structuredClone(DEFAULT_PROJECT_SETTINGS),
  };
  // Màn xác nhận R2: cấu hình + toàn bộ lệnh ở commit cấu hình (không có cổng đọc cấu hình → tập rỗng).
  const review = await readTrustReview(config, teamRefOf({ path: info.root, meta: base }));
  const meta: ProjectMeta = { ...base, ...reviewMeta(review) };
  const trust = { configSha: review.configSha, files: review.files, commands: review.commands, commandsHash: review.commandsHash };

  const row = services.events.transact((emit): ProjectRow => {
    // Kiểm trùng lại trên bảng hiện tại: hai lần đăng ký cùng thư mục chạy song song (cùng chờ git) chỉ một lần thắng.
    const current = store.findByPath(info.root);
    if (current && current.meta.removedAt === null && isUsable(current)) {
      throw projectFail('conflict', 'Project đã có trong app', { reason: 'duplicate', details: { projectId: current.id, path: current.path } });
    }
    // Đăng ký lại project đã gỡ (F12 R4): giữ id cũ để session cũ gắn lại đúng thư mục.
    const id = current && IdSchema.safeParse(current.id).success ? current.id : newUlid(services.now());
    if (current && current.id !== id) store.replaceId(current.id, id);
    const r: ProjectRow = current
      ? { ...current, id, name, path: info.root, meta }
      : { id, name, path: info.root, createdAt: services.now(), meta };
    if (current) store.save(r);
    else store.insert(r);
    emit({ type: 'project_registered', actor: 'user', payload: { projectId: r.id, name: r.name, path: r.path, warnings } });
    return r;
  });
  return { project: toProject(row), warnings, trust };
}
