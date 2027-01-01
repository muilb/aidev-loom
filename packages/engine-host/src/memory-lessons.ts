// Git của PR bài học (F15 R39, R40, T-15-37): đọc kho ở commit base vừa fetch, dựng một commit thẳng trong kho git, cho policy của base kiểm, rồi
// đẩy và tạo PR theo F10 R6. Không có session và worktree nào; thư mục project đang mở không bị đụng.
import path from 'node:path';
import {
  assertTreePaths, existingPrOf, type GhLoginReader, type GitClient, type GitWorkspace, hasOrigin, listPathsAt, memoryBranchName, readDiff, readOrigin, readTreeFiles, withCleanCopy, WorkspaceError,
} from '@aidev/adapter-git';
import { createProcessRunner, runPrCommand } from '@aidev/adapter-process';
import { ApiFailure, apiError, type GitIdentity, type PrConfig, type SessionCreateBlockReason } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { type ConfigGitPort, createRuntimeTrust, createTeamConstraints, prCommand, readPolicy } from '@aidev/service-config';
import { MEMORY_DIR, MEMORY_STORE_LIMITS } from '@aidev/service-memory';
import { filesHash, type LessonBase, type LessonCommit, type LessonGit, type LessonPr } from '@aidev/service-memory-notes';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import { evaluatePolicy } from '@aidev/steps';
import { gitMemoryTree } from './memory-tree.ts';
import { lessonOriginExpect, projectOriginCheck } from './origin-expect.ts';
import { PR_COPY_DIR } from './pr-clean-copy.ts';
import { runDeclared, webOf } from './pr-command.ts';
import type { EngineGit } from './runtime.ts';
import { workspacePrecheckPort } from './workspace-precheck.ts';

export interface LessonGitDeps {
  git: EngineGit;
  workspace: GitWorkspace;
  config: ConfigGitPort;
  ghLogin?: Pick<GhLoginReader, 'read'> | undefined;
  aidevHome: string;
  appVersion: string | undefined;
  /** Khoá của các hãng AI và Jev: không bao giờ truyền cho lệnh tạo PR. */
  neverPassEnv(): readonly string[];
  /** Huỷ khi tắt engine. */
  signal: AbortSignal;
}

const refuse = (reason: SessionCreateBlockReason | 'policy_violation' | 'memory_store_unreadable', message: string): ApiFailure =>
  new ApiFailure(apiError('validation_failed', message.slice(0, 4000), { reason }));

/** Mọi file `.md` dưới kho, kể cả file app không đọc được (chữ rỗng): tên của chúng cũng đã bị chiếm. */
async function storeAt(git: GitClient, repo: string, sha: string): Promise<Pick<LessonBase, 'files' | 'store'>> {
  // `.aidev` hay kho là liên kết, submodule → báo ngay từ lúc xem trước.
  await assertTreePaths(git, repo, sha, [`${MEMORY_DIR}/lesson-moc.md`]);
  const [files, tree] = [await listPathsAt(git, repo, sha), await gitMemoryTree(git).read(repo, sha)];
  if ('tooLarge' in tree) throw refuse('memory_store_unreadable', `Kho memory quá lớn: ${tree.tooLarge.files} file, ${tree.tooLarge.bytes} byte`);
  const read = new Set(tree.files.map((f) => f.path));
  const others = files.filter((p) => p.startsWith(`${MEMORY_DIR}/`) && /\.md$/i.test(p) && !read.has(p)).map((p) => ({ path: p, text: '' }));
  return { files, store: [...tree.files, ...others] };
}

/** Project, danh tính và ràng buộc nhóm của một lần chốt; thiếu hay sai thì ném lý do như khi tạo session. */
function lessonProject(services: KernelServices, d: LessonGitDeps) {
  const { git } = d.git;
  const projects = createProjectStore(services.db);
  const precheck = workspacePrecheckPort({ git, workspace: d.workspace, ghLogin: d.ghLogin });
  const trust = createRuntimeTrust((projectId) => projects.getActive(projectId)?.meta.trustedCommands ?? null);

  const project = (id: string, configAt?: string) => {
    const row = projects.getActive(id);
    if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    const { remote, origin, baseBranch, lastFetchAt, fetchedBase } = row.meta;
    if (baseBranch === null) throw refuse('base_unavailable', 'Project chưa có branch base');
    return { path: row.path, remote, origin, baseBranch, lastFetchAt, fetchedBase, namespace: row.meta.settings.namespace, ...(configAt === undefined ? {} : { configAt }) };
  };
  const user = async (p: { path: string; namespace: string | null }): Promise<string> => {
    const name = await precheck.namespace({ repo: p.path, configured: p.namespace });
    if (name === null) throw refuse('namespace_missing', 'Không xác định được namespace cho tên branch (đặt ở Projects › Tổng quan)');
    return name;
  };
  const identity = async (repo: string): Promise<GitIdentity> => {
    const read = async (key: string) => (await git.run(repo, ['config', '--get', key], { okCodes: [0, 1] })).stdout.trim();
    const [name, email] = [await read('user.name'), await read('user.email')];
    if (name === '' || email === '') throw refuse('identity_missing', 'Thiếu user.name hay user.email của git');
    return { name, email };
  };

  /** `.aidev/project.yaml` của nhóm và của commit base. File sai khuôn thì không tạo PR, như khi tạo session: khối `pr` trong đó cũng không tin được. */
  const teamAt = (projectId: string, sha: string) =>
    createTeamConstraints({ git: d.config, appVersion: d.appVersion, project: () => project(projectId, sha) }).teamConstraints(projectId);
  return { precheck, trust, project, user, identity, teamAt };
}
type Ctx = ReturnType<typeof lessonProject>;
type Project = ReturnType<Ctx['project']>;

/** R40: kiểm đúng commit vừa dựng, đọc lại từ kho git, bằng luật của commit base. */
async function checkPolicy(d: LessonGitDeps, { teamAt }: Ctx, p: Project, { projectId, baseSha, files }: LessonCommit, sha: string): Promise<void> {
  const [{ policy, problems: bad }, team] = [await readPolicy(d.config, { ...p, configAt: baseSha }), await teamAt(projectId, baseSha)];
  const problems = [...bad, ...(team?.problems ?? [])];
  if (team?.constraints.requires?.satisfied === false || problems.some((x) => x.reason === 'unsupported_major')) throw refuse('requires_unmet', 'Project cần bản aidev mới hơn');
  if (problems.length > 0) throw refuse('constraints_invalid', `File ràng buộc trong .aidev/ không đọc được: ${problems.slice(0, 5).map((x) => `${x.file}: ${x.message}`).join('; ')}`);
  const { git } = d.git;
  const diff = await readDiff(git, p.path, baseSha, sha, { signal: d.signal });
  const touched = diff.map((e) => e.path);
  const made = await readTreeFiles(git, p.path, sha, touched, { ...MEMORY_STORE_LIMITS });
  if ('tooLarge' in made) throw refuse('policy_violation', 'Commit bài học quá lớn');
  const now = made.files.map((f) => ({ path: f.path, content: Buffer.from(f.data).toString('utf8') }));
  const violations = evaluatePolicy({
    policy, diff, approvedMemory: new Map([[sha, filesHash(files)]]), memoryCommits: [{ sha, files: touched, contentHashAtChecked: filesHash(now) }],
  });
  if (violations.length > 0) throw refuse('policy_violation', `Policy của project chặn PR bài học: ${violations.slice(0, 5).map((v) => v.detail).join('; ')}`);
}

/** Lệnh tạo PR của project (F10 R6e): luôn chạy trong bản sạch, vì không có worktree nào của lần chốt này. */
function byCommand(d: LessonGitDeps, { trust }: Ctx, p: Project, pr: PrConfig & { create: string[] }, prFile: string | undefined, r: Parameters<LessonGit['openPr']>[0]) {
  const env = pr.env ?? [];
  const [{ git }, { signal }] = [d.git, d];
  return runDeclared({
    trusted: trust.isTrusted(r.projectId, prCommand(pr.create, prFile, env)),
    origin: () => readOrigin(git, p.path, { signal }), signal,
    async run(origin) {
      // Lệnh có nhận biến của máy: mọi nơi lấy về và đẩy lên của `origin` phải là địa chỉ project đã ghi nhận.
      if (env.length > 0 && projectOriginCheck(p)?.(origin) !== true) return { fallbackReason: 'remote_changed' };
      const commonDir = path.resolve(p.path, await git.out(p.path, ['rev-parse', '--git-common-dir']));
      const { branch, title, body, sha } = r;
      return withCleanCopy(git, { commonDir, sha, parent: path.join(d.aidevHome, PR_COPY_DIR), branch, baseBranch: p.baseBranch, origin, signal }, (worktree) =>
        runPrCommand(createProcessRunner(), { create: pr.create, worktree, branch, baseBranch: p.baseBranch, title, body, signal, passEnv: env, neverPassEnv: d.neverPassEnv(), origin: webOf(origin) ?? '' }));
    },
  });
}

async function openPr(d: LessonGitDeps, ctx: Ctx, r: Parameters<LessonGit['openPr']>[0]): Promise<LessonPr> {
  const [{ git }, { workspace, signal }] = [d.git, d];
  const p = ctx.project(r.projectId, r.baseSha);
  const read = await ctx.teamAt(r.projectId, r.baseSha);
  const pr = read?.pr ?? undefined;
  const had = r.again ? await existingPrOf(git, { repo: p.path, sha: r.sha, host: pr?.host, signal }).catch(() => null) : null;
  if (had !== null) return { url: had };
  const { branch, title, body } = r;
  const made = pr?.create ? await byCommand(d, ctx, p, { ...pr, create: pr.create }, read?.prFile, r) : undefined;
  if (made && 'url' in made) return { url: made.url };
  const res = await workspace.createPr({ worktree: p.path, branch, user: branch.split('/')[1] ?? '', baseBranch: p.baseBranch, title, body, pr, linkOnly: made !== undefined, signal });
  if (res.kind === 'pr' && res.url !== undefined) return { url: res.url };
  const fallbackReason = made?.fallbackReason ?? res.fallbackReason;
  return { url: null, ...(res.url === undefined ? {} : { compareUrl: res.url }), ...(fallbackReason === undefined ? {} : { fallbackReason }) };
}

export function lessonGit(services: KernelServices, d: LessonGitDeps): LessonGit {
  const { git } = d.git;
  const { workspace, signal } = d;
  const settings = createSettingsStore(services);
  const ctx = lessonProject(services, d);
  const { precheck, project, user, identity } = ctx;
  return {
    lang: () => settings.get().general.language,
    async decider(projectId) {
      const p = project(projectId);
      const { name } = await identity(p.path);
      // Có người đặt `user.name` là email: bài học vào repo cho mọi người đọc, nên dùng tên branch của họ.
      return name.includes('@') ? user(p) : name;
    },
    async base(projectId) {
      const p = project(projectId);
      const at = await precheck.resolveBase({ repo: p.path, baseBranch: p.baseBranch, mode: p.remote === null ? 'local' : 'remote' });
      if ('error' in at) throw refuse('base_unavailable', at.message);
      try {
        return { sha: at.baseSha, remote: p.remote, ...(await storeAt(git, p.path, at.baseSha)) };
      } catch (err) {
        throw err instanceof WorkspaceError ? refuse('memory_store_unreadable', err.message) : err;
      }
    },
    async commit(r) {
      const p = project(r.projectId);
      const [who, owner] = [await identity(p.path), await user(p)];
      const taken = await precheck.namespaceTaken({ repo: p.path, user: owner });
      if (taken) throw refuse('namespace_taken', `Branch "${taken.branch}" chiếm chỗ của aidev/${owner}/… Đổi tên branch đó rồi thử lại.`);
      const sha = await workspace.commitFiles({ repo: p.path, baseSha: r.baseSha, files: r.files, message: r.title, identity: who, signal });
      await checkPolicy(d, ctx, p, r, sha);
      const branch = await memoryBranchName(git, { repo: p.path, user: owner, from: r.from });
      await workspace.createBranchAt({ repo: p.path, branch, sha, signal });
      return { branch, sha };
    },
    async drop({ projectId, branch, sha }) {
      const p = project(projectId);
      // Người dùng có thể đã lấy chính branch đó làm base của project.
      return p.baseBranch !== branch && workspace.dropUnusedBranch({ repo: p.path, branch, sha, signal });
    },
    hasRemote: (projectId) => hasOrigin(git, project(projectId).path),
    async push({ projectId, branch, sha }) {
      const p = project(projectId);
      if (!(await hasOrigin(git, p.path))) return false;
      await workspace.pushCommit({ repo: p.path, remote: 'origin', branch, user: branch.split('/')[1] ?? '', checkedSha: sha, expectOrigin: lessonOriginExpect(p), signal });
      return true;
    },
    openPr: (r) => openPr(d, ctx, r),
  };
}
