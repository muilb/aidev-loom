// Cổng Xem trước của `service-workflow-catalog` (F02 R6, R7; T-02-07): base, cảnh báo `.aidev/` chưa commit / chưa push,
// ràng buộc nhóm. Chỉ git cục bộ, không fetch (Q2-F02-4): `origin/<base>` của lần fetch gần nhất + `fetchedAt`; session
// fetch và chốt base thật lúc tạo. Project đọc từ `service-project`, ràng buộc nhóm qua `service-config` (ADR-014 §2).
import { aidevDiffers, commitOf, type GhLoginReader, type GitClient, uncommittedFiles } from '@aidev/adapter-git';
import { ApiFailure, apiError, type Db, DEFAULT_PROJECT_DECISIONS_SETTINGS, type PreviewBase } from '@aidev/contracts';
import { type ConfigGitPort, isBranchName, readTeamConstraints, remoteRef } from '@aidev/service-config';
import { createProjectStore, type WorkflowFilesPort, workflowTrustGate } from '@aidev/service-project';
import type { PreviewPorts, PreviewProjectInfo } from '@aidev/service-workflow-library';
import { pluginPreview } from './plugin-snapshot.ts';

export interface PreviewWiringDeps {
  git: GitClient;
  config: ConfigGitPort;
  db: Db;
  /** Phiên bản app cho `requires` (không ảnh hưởng `restrict`). */
  appVersion?: string | undefined;
  /** Đọc file workflow của project để biết đã tin cậy chưa; vắng → coi là chưa. */
  workflowFiles?: WorkflowFilesPort | undefined;
  /** Workflow của người dùng (F05 R2b); vắng → chưa tin cậy. */
  userTrusted?: PreviewPorts['trusted'] | undefined;
  /** Nội dung `prompt_file` của `entry` ở một commit, để biết prompt gọi lệnh nào; vắng → chỉ xét `prompt` viết thẳng. */
  promptText?: PreviewPorts['promptText'] | undefined;
  /** Xem trước một workflow có worktree → hỏi trước login `gh`, để lúc bấm Bắt đầu đã có tên branch (F10 R1). */
  ghLogin?: Pick<GhLoginReader, 'readAhead'> | undefined;
}

type Meta = NonNullable<ReturnType<ReturnType<typeof createProjectStore>['getActive']>>;

/**
 * Base mặc định `origin/<branch base>` (F10 R1); repo không có remote → base local (như `resolveBase`). Remote: `fetchedAt`
 * chỉ khi lần fetch được gần nhất là của branch này; chưa fetch được / lần fetch gần nhất lỗi → `stale` ("base có thể cũ").
 * `origin/<b>` chưa có ở máy → null (session fetch lúc tạo). Branch local không có → `not_found`.
 */
export async function previewBase(git: GitClient, row: Meta, base: { kind: 'remote' | 'local'; branch: string } | undefined): Promise<PreviewBase | null> {
  const m = row.meta;
  const branch = base?.branch ?? m.baseBranch;
  if (branch === null) return null;
  if (!isBranchName(branch)) throw new ApiFailure(apiError('invalid_input', `Tên branch base không hợp lệ: ${branch}`, { fieldErrors: { 'base.branch': 'invalid' } }));
  if ((base?.kind ?? 'remote') === 'remote' && m.remote !== null) {
    const sha = await commitOf(git, row.path, remoteRef(branch));
    if (sha === null) return null;
    const fetchedAt = m.fetchedBase === branch ? m.lastFetchAt : null;
    const stale = fetchedAt === null || (branch === m.baseBranch && m.fetchFailedAt !== null);
    return { kind: 'remote', ref: `origin/${branch}`, sha, fetchedAt, stale, configDiffersFromTeam: false };
  }
  const sha = await commitOf(git, row.path, `refs/heads/${branch}`);
  if (sha === null) throw new ApiFailure(apiError('not_found', `Không có branch local ${branch}`, { reason: 'branch_not_found' }));
  return { kind: 'local', ref: branch, sha, fetchedAt: null, stale: false, configDiffersFromTeam: false };
}

/**
 * Cảnh báo R7 (02 §3.9): `.aidev/` ở working tree có thay đổi chưa commit (so HEAD), hoặc HEAD đi trước commit cấu hình mà
 * `.aidev/` khác (đã commit, chưa push / chưa vào base). Working tree cũ hơn base (base mới hơn HEAD) không tính.
 */
async function aidevUnsaved(git: GitClient, root: string, configSha: string): Promise<boolean> {
  const head = await commitOf(git, root, 'HEAD');
  if (head === null) return false;
  if (((await uncommittedFiles(git, root, head, '.aidev'))?.length ?? 0) > 0) return true;
  if (head === configSha || !(await aidevDiffers(git, root, configSha, head))) return false;
  return (await git.run(root, ['merge-base', '--is-ancestor', configSha, head], { okCodes: [0, 1, 128] })).exitCode === 0;
}

/** Slash command và skill của repo ở commit cấu hình (T-06-33), như khe `plugin` của `session.create`. */
export function projectPlugin(d: Pick<PreviewWiringDeps, 'git' | 'db'>): NonNullable<PreviewPorts['plugin']> {
  const store = createProjectStore(d.db);
  const project = (id: string) => {
    const row = store.getActive(id);
    return row ? { path: row.path, remote: row.meta.remote, baseBranch: row.meta.baseBranch, lastFetchAt: row.meta.lastFetchAt, fetchedBase: row.meta.fetchedBase } : undefined;
  };
  return pluginPreview({ git: d.git, project });
}

export function previewPorts(d: PreviewWiringDeps): PreviewPorts {
  const store = createProjectStore(d.db);
  return {
    plugin: projectPlugin(d),
    // Jev theo project (T-14-11); ràng buộc nhóm do catalog áp.
    decisions: (projectId) => store.getActive(projectId)?.meta.settings.decisions ?? DEFAULT_PROJECT_DECISIONS_SETTINGS,
    ...(d.promptText ? { promptText: d.promptText } : {}),
    async baseSha(projectId, base) {
      const row = store.getActive(projectId);
      return row ? ((await previewBase(d.git, row, base))?.sha ?? null) : null;
    },
    async trusted(req) {
      const { projectId, entry, sha } = req;
      if (entry.source === 'user') return (await d.userTrusted?.(req)) === true;
      if (projectId === undefined || sha === undefined) return false;
      const row = store.getActive(projectId);
      return row !== undefined && (await workflowTrustGate(store, d.workflowFiles, row, entry, sha)) === null;
    },
    async project({ projectId, workspace, base }): Promise<PreviewProjectInfo> {
      const row = store.getActive(projectId);
      if (!row) return { base: null, warnings: [], teamRestrictions: null };
      const m = row.meta;
      if (workspace && m.settings.namespace === null) d.ghLogin?.readAhead(row.path);
      let pb = workspace ? await previewBase(d.git, row, base) : null;
      // Commit cấu hình = base đã chọn (02 §3.9); bản nhóm vẫn là `origin/<branch base của project>`.
      const ref = { path: row.path, remote: m.remote, baseBranch: m.baseBranch, lastFetchAt: m.lastFetchAt, fetchedBase: m.fetchedBase };
      const [read, dirty] = await Promise.all([
        readTeamConstraints(d.config, pb ? { ...ref, configAt: pb.sha } : ref, d.appVersion, { compareLocal: pb?.kind === 'local' }),
        pb ? aidevUnsaved(d.git, row.path, pb.sha) : false,
      ]);
      if (pb?.kind === 'local') pb = { ...pb, configDiffersFromTeam: read.localDiffers };
      return { base: pb, warnings: dirty ? ['aidev_uncommitted'] : [], teamRestrictions: read.constraints.restrict };
    },
  };
}
