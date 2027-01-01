// Port worktree của lõi (T-10-08, F10 R1, R1d, R1e) nối bằng `adapters/git`: tên branch `aidev/<user>/<seq>-<slug>` (kiểm
// trùng local + remote), worktree `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt (khoá repo dùng chung của
// workspace, INV-19; sparse, submodule, LFS). HEAD và file đổi so với `baseSha` (commit + chưa commit) đọc bằng git ghim
// vào `gitDir` lấy lúc tạo (`pinGit`). Engine dừng sau khi tạo worktree mà trước khi lõi ghi `workspace_json` → lần chạy
// lại nhận lại worktree đã có khi kiểm kỹ khớp, hoặc gỡ phần tạo dở rồi tạo lại (`resumeSessionWorktree`). Chụp / so cấu hình git quanh lượt agent
// (`captureConfig` / `enforceConfig` của workspace, contracts `PinnedGitWorkspacePort`); lượt của nhiều session cùng repo
// chồng nhau dùng chung ảnh chụp gốc theo repo (T-10-18, `git-config-repo.ts`).
import { createHash } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import {
  type GitClient, type GitWorkspace, assertSubmodulesSafe, captureConfigFile, captureGitDirGroups, createSessionWorktree, enforceGitDirFiles,
  commitListing, filesWithoutGitDir, gitDirGroups, isPacked, markApplied, pinGit, resumeSessionWorktree, readOriginState, settleOrigin, uncommittedFiles,
} from '@aidev/adapter-git';
import { pinStartSha } from '@aidev/contracts';
import type { SessionWorktreePort } from '@aidev/kernel';
import { repoConfigCoordinator } from './git-config-repo.ts';
import { pendingConfigGate, type PendingConfigStore } from './pending-config.ts';

export interface WorktreePortDeps {
  git: GitClient;
  /** Workspace dùng chung của engine (cùng `RepoMutex`, cùng bộ gộp fetch với tiền kiểm). */
  workspace: Pick<
    GitWorkspace,
    'branchName' | 'addWorktree' | 'discardHalfWorktree' | 'dropHalfRecords' | 'commitAll' | 'pushChecked' | 'cleanTree' | 'headSha' | 'captureConfig' | 'enforceConfig'
  >;
  aidevHome: string;
  /** Ảnh chụp cấu hình git còn chờ trong DB; vắng (test) → không có. */
  pending?: PendingConfigStore;
  onError?(err: unknown): void;
}

export interface EngineWorktreePort extends SessionWorktreePort {
  /** Gọi trước mọi lệnh git của engine trên worktree `at` không đi qua port này (`PendingConfigGate.before`). */
  beforeGit(at: string): Promise<void>;
}

/** `<common>/worktrees/<tên>` → `<common>` (gitdir của worktree liên kết do engine tạo). */
const pinned = (git: GitClient, r: { path: string; gitDir: string }): GitClient => pinGit(git, r.path, r.gitDir, path.dirname(path.dirname(r.gitDir)));

export function sessionWorktreePort(d: WorktreePortDeps): EngineWorktreePort {
  const onError = d.onError ?? (() => {});
  const store: PendingConfigStore = d.pending ?? { list: () => [], replace: () => {} };
  // Lượt agent của nhiều session cùng repo chồng nhau: ảnh chụp gốc dùng chung, khoá theo repo (T-10-18).
  const config = repoConfigCoordinator({
    capture: (r) => d.workspace.captureConfig({ worktree: r.path, gitDir: r.gitDir, ...(r.salt !== undefined ? { salt: r.salt } : {}) }),
    enforce: (r) => d.workspace.enforceConfig({ snapshot: r.snapshot, gitDir: r.gitDir, ...(r.readOnly !== undefined ? { readOnly: r.readOnly } : {}) }),
    groups: gitDirGroups,
    captureGroups: (groups, salt) => captureGitDirGroups(d.git, groups, salt, onError),
    captureFile: (file, salt) => captureConfigFile(d.git, file, salt),
    enforceFiles: (r) => enforceGitDirFiles(d.git, r),
    withoutGitDir: filesWithoutGitDir,
    pending: store.list,
    refresh(gitDir, salt, others) {
      const p = store.list().find((x) => x.gitDir === gitDir && x.snapshot.salt === salt);
      if (p) store.replace(p, { ...p.snapshot, files: [...p.snapshot.files.filter((f) => !isPacked(f)), ...others] });
    },
    applied(gitDir, salt) {
      for (const p of store.list()) if (p.gitDir === gitDir && p.snapshot.salt === salt) store.replace(p, markApplied(p.snapshot));
    },
    onError,
    origin: (common) => ({ read: () => readOriginState(d.git, common), settle: (base) => settleOrigin(d.git, common, base) }),
  });
  const gate = pendingConfigGate(store, config, onError);
  const changedFiles = async (r: { path: string; gitDir: string; baseSha: string }): Promise<string[]> => {
    await gate.before(r.path);
    // `git diff` với working tree vào từng submodule, và hàm này chạy cả trước lượt agent đầu tiên sau khi resume.
    await assertSubmodulesSafe(d.git, r.path, r.gitDir);
    const git = pinned(d.git, r);
    // `git diff` không kiểm mã băm của cây base: base đọc sai thì báo, không thành "không đổi file nào".
    await commitListing(git, r.path, r.baseSha);
    const files = await uncommittedFiles(git, r.path, r.baseSha, '.');
    if (files === null) throw new Error(`không đọc được thay đổi của worktree ${r.path}`);
    return files;
  };
  return {
    async create({ repo, sessionId, seq, title, workflowId, pin, signal }) {
      await gate.ready;
      const startSha = pinStartSha(pin);
      const from = { startSha, signal, ...(pin.sparse ? { sparse: pin.sparse } : {}), ...(pin.fromPr ? { noExtras: true } : {}) };
      const adopted = await resumeSessionWorktree(d.git, d.workspace, {
        repo, aidevHome: d.aidevHome, sessionId, branchPrefix: `aidev/${pin.user}/${seq}-`, ...from,
      });
      if (adopted) return { path: adopted.path, branch: adopted.branch, headSha: adopted.headSha, gitDir: adopted.gitDir, durationMs: 0 };
      const branch = await d.workspace.branchName({ repo, user: pin.user, seq, title, workflowId });
      const common = realpathSync.native(path.resolve(repo, await d.git.out(repo, ['rev-parse', '--git-common-dir'])));
      const wt = await config.create(common, () => createSessionWorktree(d.git, d.workspace, {
        repo, aidevHome: d.aidevHome, sessionId, branch, ...from,
      }));
      return { path: wt.path, branch, headSha: wt.headSha, gitDir: wt.gitDir, durationMs: wt.durationMs };
    },
    readHead: (r) => pinned(d.git, r).out(r.path, ['rev-parse', 'HEAD']),
    changedFiles,
    fileStates: async (r) => worktreeFileStates(await changedFiles(r), r.path),
    captureConfig: (r) => gate.ready.then(() => config.capture(r)),
    enforceConfig: (r) => gate.ready.then(() => config.enforce(r)),
    watchOrigin: (r) => gate.ready.then(() => config.watchOrigin(r)),
    beforeGit: gate.before,
  };
}

/**
 * Băm nội dung một file của worktree (T-06-19, `fileStates`): SHA-256 theo luồng; không còn → `null`; thư mục
 * (submodule) / symlink → dấu theo loại + đích, không đọc nội dung ngoài cây.
 */
async function fileState(root: string, rel: string): Promise<string | null> {
  const abs = path.join(root, rel);
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(abs);
  } catch (err) {
    if ((err as { code?: unknown }).code === 'ENOENT') return null;
    throw err;
  }
  if (!st.isFile()) return `${st.isDirectory() ? 'dir' : 'other'}:${st.size}:${st.mtimeMs}`;
  const h = createHash('sha256');
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** `fileStates` của port: file đổi so với `baseSha` → băm nội dung hiện tại. */
export async function worktreeFileStates(
  changed: readonly string[], root: string,
): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const f of changed) out[f] = await fileState(root, f);
  return out;
}
