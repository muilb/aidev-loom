// Tin cậy workflow của project (F12 R2d, INV-21, INV-10; T-05-11): nối danh mục (`service-workflow-catalog`), git
// (`adapters/git`) và tập đã tin cậy (`service-project`) cho `workflow.trustInfo`, `workflow.trust` và cổng tạo session.
// Mọi thứ đọc ở một commit từ object git: không fetch, không đọc working tree.
import { AIDEV_DIR, commitOf, lastCommitOf, readPathsAt } from '@aidev/adapter-git';
import {
  ApiFailure, apiError, PREVIEW_NOTICE_LIMITS, TERMINAL_STATES, WORKFLOW_CHANGED, WORKFLOW_TRUST_LIMITS, WorkflowTrustPathSchema, WorkspacePinSchema,
  type ApiParsedInput, type Db, type WorkflowTrustInfo,
} from '@aidev/contracts';
import { forkBase, type KernelRouter, type KernelServices, requireSessionRow, type SnapshotSources, type WorkflowEntry } from '@aidev/kernel';
import { createProjectStore, grantWorkflowTrust, workflowFileTrust, type WorkflowFilesPort } from '@aidev/service-project';
import { type LayeredCatalog, type PreviewPorts, type PromptBlob, staticNotices, workflowContent, type WorkflowPromptPort } from '@aidev/service-workflow-catalog';
import { assertCheckedCommands, type CheckedCommands, commandBlob } from './command-files.ts';
import { type PluginSlotDeps, readPlugin } from './plugin-snapshot.ts';
import { previewBase } from './preview.ts';
import { engineCatalog, projectWorkflowSource } from './project-workflows.ts';
import { badSegment } from './prompt-files.ts';
import type { EngineGit } from './runtime.ts';

/**
 * `prompt_file` (tương đối với thư mục workflow) → đường dẫn trong repo; null = khai sai. Cùng luật với prompt built-in và lõi,
 * thêm: tên phải hiện được đúng (không ký tự điều khiển, ký tự ẩn).
 */
export function promptRepoPath(promptFile: string): string | null {
  const segments = promptFile.split(/[\\/]/);
  if (promptFile.startsWith('~') || segments.some(badSegment)) return null;
  const file = `${AIDEV_DIR}/workflows/${segments.join('/')}`;
  return WorkflowTrustPathSchema.safeParse(file).success ? file : null;
}

export interface WorkflowTrustDeps {
  git: EngineGit;
  db: Db;
  /** Danh mục của engine; vắng (test) → dựng riêng. */
  catalog?: LayeredCatalog | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

/** Đọc `prompt_file` và file lệnh của project từ object git. Lỗi git → `read_failed`, không coi như không có file. */
export function projectPromptPort({ git, db, onError }: WorkflowTrustDeps): WorkflowPromptPort {
  const store = createProjectStore(db);
  return {
    async read(projectId, sha, files) {
      const paths = new Map(files.map((f) => [f, promptRepoPath(f)]));
      const row = store.getActive(projectId);
      const wanted = [...new Set([...paths.values()].filter((p) => p !== null))];
      // File quá trần của cả workflow không đọc nội dung: chỉ cần biết cỡ.
      const read = row ? await readPathsAt(git.git, row.path, sha, wanted, WORKFLOW_TRUST_LIMITS.promptTotalBytes).catch((err: unknown) => void onError?.(err)) : undefined;
      const one = (path: string | null): PromptBlob => {
        if (path === null) return { path, problem: 'invalid_path' };
        const r = read?.get(path);
        if (!r) return { path, problem: 'read_failed' };
        if ('error' in r) return onError?.(r.error), { path, problem: 'read_failed' };
        if ('problem' in r) return { path, problem: r.problem };
        return { path, bytes: r.bytes, data: r.data ?? new Uint8Array() };
      };
      return new Map([...paths].map(([f, path]) => [f, one(path)]));
    },
    async commands(projectId, sha, tokens) {
      const row = store.getActive(projectId);
      const plugin = row ? await readPlugin(git.git, row.path, sha).catch((err: unknown) => void onError?.(err)) : undefined;
      return new Map(tokens.map((t) => [t, plugin === undefined ? { path: null, problem: 'read_failed' as const } : commandBlob(t, plugin)]));
    },
  };
}

function reader(d: WorkflowTrustDeps) {
  return { source: projectWorkflowSource(d), catalog: d.catalog ?? engineCatalog(d), prompts: projectPromptPort(d) };
}

export interface CheckedWorkflowFiles extends WorkflowFilesPort {
  /** Nguồn prompt của snapshot: nội dung `read` vừa băm cho đúng `scope.entry` này, không đọc lại git. Chưa qua `read` → null. */
  promptFile: NonNullable<SnapshotSources['promptFile']>;
  /** So file lệnh sắp ghi vào snapshot với bản `read` vừa băm cho đúng `entry` này; chưa qua `read` → ném. */
  assertCommands: NonNullable<PluginSlotDeps['assertCommands']>;
}

/** Cổng đọc file workflow của `createProjectGate`: mã nội dung tính trên đúng workflow sắp chạy, prompt đọc ở cùng commit. */
export function checkedWorkflowFiles(d: WorkflowTrustDeps): CheckedWorkflowFiles {
  const { catalog, prompts } = reader(d);
  const texts = new WeakMap<WorkflowEntry, ReadonlyMap<string, string>>();
  const commands = new WeakMap<WorkflowEntry, CheckedCommands>();
  return {
    async read({ projectId, entry, sha }) {
      try {
        const { file } = await catalog.find(entry.workflow.id, { projectId, source: 'project', at: sha });
        const c = await workflowContent(prompts, { projectId, sha, file }, entry.workflow);
        texts.set(entry, new Map(c.prompts.flatMap((p) => (p.status === 'complete' ? [[p.promptFile, p.text] as const] : []))));
        commands.set(entry, new Map(c.commands.flatMap((x) => (x.status === 'complete' ? [[x.path, x.sha256] as const] : []))));
        return c.files;
      } catch (err) {
        d.onError?.(err);
        throw err;
      }
    },
    promptFile: (scope, file) => Promise.resolve(texts.get(scope.entry)?.get(file) ?? null),
    assertCommands: (entry, calls, plugin) => assertCheckedCommands(calls, plugin, commands.get(entry)),
  };
}

/** `PreviewPorts.promptText`: nội dung `prompt_file` ở Xem trước, đọc như lúc tin cậy; `builtIn` cho nguồn khác project. */
export function previewPromptText(d: WorkflowTrustDeps, builtIn: NonNullable<SnapshotSources['promptFile']>): NonNullable<PreviewPorts['promptText']> {
  const port = projectPromptPort(d);
  return async ({ projectId, sha, entry, file }) => {
    if (entry.source !== 'project') return builtIn({ projectId, entry }, file);
    const blob = sha === undefined ? undefined : (await port.read(projectId, sha, [file])).get(file);
    return blob && 'data' in blob && blob.data.length === blob.bytes ? Buffer.from(blob.data).toString('utf8') : null;
  };
}

type At = Pick<ApiParsedInput<'workflow.trustInfo'>, 'id' | 'base' | 'forkFrom'> & { projectId: string };

/** Workflow của project; nguồn `user` (F05 R2b) do phần engine của T-05-25 nối, tới lúc đó là `unsupported`. */
function ofProject<T extends Pick<ApiParsedInput<'workflow.trustInfo'>, 'source' | 'projectId'>>(input: T): T & { projectId: string } {
  const { source, projectId } = input;
  if (source === 'user' || projectId === undefined) throw new ApiFailure(apiError('unsupported', 'Chưa xác nhận được workflow của người dùng'));
  return { ...input, projectId };
}

/** Commit fork của session nguồn, cùng điều kiện với `session.fork` (F10 R8). */
function forkCommit(db: Db, projectId: string, sessionId: string): string {
  const src = requireSessionRow(db, sessionId);
  if (src.projectId !== projectId) throw new ApiFailure(apiError('invalid_input', 'Session nguồn thuộc project khác', { fieldErrors: { forkFrom: 'other_project' } }));
  if (!TERMINAL_STATES.includes(src.state)) throw new ApiFailure(apiError('conflict', `session ${src.id} chưa kết thúc, chưa fork được`, { reason: 'state' }));
  if (src.workspacePinJson === null) throw new ApiFailure(apiError('validation_failed', 'Session nguồn không có worktree, không fork được', { reason: 'fork_needs_worktree' }));
  return forkBase(db, src, WorkspacePinSchema.parse(JSON.parse(src.workspacePinJson)).baseSha);
}

/** Workflow, branch hay commit đã xem không còn (khác với lỗi đọc git, vốn ném lỗi khác). */
const gone = (err: unknown): boolean => err instanceof ApiFailure && (err.error.code === 'not_found' || err.error.reason === 'workflow_invalid');

/** `workflow.trustInfo` (query), `workflow.trust` (command, chỉ UI gọi: INV-10). */
export function registerWorkflowTrustHandlers(router: KernelRouter, d: Omit<WorkflowTrustDeps, 'db'>): void {
  const services: Pick<KernelServices, 'db' | 'events'> = router.services;
  const { db } = services;
  const store = createProjectStore(db);
  const { source, catalog, prompts } = reader({ ...d, db });
  const active = (projectId: string) => {
    const row = store.getActive(projectId);
    if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    return row;
  };
  /** Worktree bị xoá thì commit thường vẫn còn trong repo; mất cả commit thì `session.fork` cũng từ chối với mã này. */
  const forkAt = async (projectId: string, root: string, forkFrom: string): Promise<string> => {
    const sha = forkCommit(db, projectId, forkFrom);
    if ((await commitOf(d.git.git, root, sha)) === null) throw new ApiFailure(apiError('validation_failed', 'Commit cuối của session nguồn không còn trong repo', { reason: 'base_unavailable' }));
    return sha;
  };
  const commitAt = async ({ projectId, base, forkFrom }: At): Promise<string> => {
    const row = active(projectId);
    const sha = forkFrom !== undefined ? await forkAt(projectId, row.path, forkFrom)
      : base !== undefined ? ((await previewBase(d.git.git, row, base))?.sha ?? null) : await source.configSha(projectId);
    if (sha === null) throw new ApiFailure(apiError('not_found', 'Không đọc được commit cấu hình của project (02 §3.9)', { reason: 'config_commit_not_found' }));
    return sha;
  };
  const contentAt = async ({ projectId, id }: At, sha: string) => {
    const { workflow, file } = await catalog.find(id, { projectId, source: 'project', at: sha });
    return { workflow, ...(await workflowContent(prompts, { projectId, sha, file }, workflow)) };
  };

  router.handle('workflow.trustInfo', async (raw): Promise<WorkflowTrustInfo> => {
    const input = ofProject(raw);
    const root = active(input.projectId).path;
    const configSha = await commitAt(input);
    const c = await contentAt(input, configSha);
    const lastOf = async (file: string) => (await lastCommitOf(d.git.git, root, configSha, file).catch(() => null)) ?? { sha: configSha, author: '' };
    const last = new Map(await Promise.all(c.files.flatMap((f) => (f.sha256 === null ? [] : [lastOf(f.path).then((l) => [f.path, l] as const)]))));
    // Tập tin cậy đọc sau cùng, một lần cho mọi file.
    const { meta } = active(input.projectId);
    const review = (kind: 'workflow' | 'prompt' | 'command', f: { path: string; sha256: string }) => {
      const trust = workflowFileTrust(meta, { kind, path: f.path, sha256: f.sha256 });
      return { trust: trust === 'unreadable' ? ('new' as const) : trust, lastCommit: last.get(f.path) ?? { sha: configSha, author: '' } };
    };
    return {
      state: c.files.every((f) => workflowFileTrust(meta, f) === 'trusted') ? 'trusted' : 'untrusted',
      configSha,
      file: { ...c.file, ...review('workflow', c.file) },
      workflow: c.workflow,
      prompts: c.prompts.map((p) => (p.status === 'complete' ? { ...p, ...review('prompt', p) } : p)),
      ...(c.commands.length > 0 ? { commands: c.commands.map((x) => (x.status === 'complete' ? { ...x, ...review('command', x) } : x)) } : {}),
      notices: staticNotices(c.workflow).slice(0, PREVIEW_NOTICE_LIMITS.notices),
    };
  });

  router.handle('workflow.trust', async (raw) => {
    const input = ofProject(raw);
    const { projectId, id, configSha, files } = input;
    const root = active(projectId).path;
    const same = async (sha: string): Promise<boolean> => {
      if ((await commitAt(input)) !== sha) return false;
      const now = (await contentAt(input, sha)).files;
      return now.length === files.length && now.every((n) => files.some((f) => f.kind === n.kind && f.path === n.path && f.sha256 === n.sha256));
    };
    const ok = configSha !== null && await same(configSha).catch((err: unknown) => {
      if (gone(err)) return false;
      throw err;
    });
    // Project gỡ giữa chừng thì báo đúng như vậy, không báo workflow đã đổi.
    active(projectId);
    if (!ok) throw new ApiFailure(apiError('conflict', 'Workflow đã đổi từ lúc xem, xem lại trước khi tin cậy', { reason: WORKFLOW_CHANGED }));
    grantWorkflowTrust(services, { projectId, root, id, configSha, files });
    return { ok: true as const };
  });
}
