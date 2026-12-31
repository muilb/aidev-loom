// Xác nhận workflow của người dùng sửa ngoài app (F05 R2b, INV-21; T-05-25): `workflow.trustInfo` / `workflow.trust` với `source: user`,
// Xem trước và cổng tạo session. File workflow và prompt đọc trên đĩa rồi so với bản app đã chấp nhận (`service-workflow-library`); file
// lệnh mà prompt gọi (AC-05-20) và file hướng dẫn của vai trò (F12 R6d) là của repo nên vẫn so với tập đã tin cậy của project. Session chạy đúng chữ vừa kiểm, không đọc lại đĩa.
import { ApiFailure, apiError, isRepoTrustKind, type ApiParsedInput, type TrustRequired, type WorkflowTrustFile } from '@aidev/contracts';
import type { KernelRuntime, KernelServices, SnapshotSources, WorkflowEntry } from '@aidev/kernel';
import { grantWorkflowTrust, workflowFileTrust } from '@aidev/service-project';
import { checkWorkflow, type LayeredCatalog, workflowContent, type WorkflowPromptPort } from '@aidev/service-workflow-catalog';
import { acceptedFiles, acceptedTrust, acceptWorkflow, parseWorkflowText, type PreviewPorts } from '@aidev/service-workflow-library';
import { assertCheckedCommands, type CheckedCommands } from './command-files.ts';
import type { PluginSlotDeps } from './plugin-snapshot.ts';
import type { EngineGit } from './runtime.ts';
import type { UserWorkflows } from './user-workflows.ts';
import { goneIsFalse, projectCommits, projectPromptPort, reviewedInfo, roleTexts, sameFiles, type TrustHandlers, workflowChanged } from './workflow-trust.ts';
import { WORKFLOWS_DIR } from './workflows.ts';

export interface UserTrustDeps {
  services: Pick<KernelServices, 'db' | 'events'>;
  catalog: LayeredCatalog;
  files: UserWorkflows;
  /** Vắng → session có project không chạy được workflow gọi lệnh của repo. */
  git: EngineGit | null;
  onError: (err: unknown) => void;
}

export interface UserWorkflowTrust extends TrustHandlers<string | undefined> {
  gate: NonNullable<KernelRuntime['userWorkflowGate']>;
  trusted: NonNullable<PreviewPorts['trusted']>;
  /** Như `CheckedWorkflowFiles`: chữ và mã của đúng `entry` mà `gate` vừa kiểm; chưa kiểm → null / ném. */
  promptFile: NonNullable<SnapshotSources['promptFile']>;
  roleInstructions: NonNullable<SnapshotSources['roleInstructions']>;
  assertCommands: NonNullable<PluginSlotDeps['assertCommands']>;
}

/** Commit mà session đọc file lệnh của repo; null = không có project. */
interface At { projectId: string; sha: string }

/** Đọc file workflow, prompt trên đĩa và file lệnh ở commit của session. */
function contentReader(catalog: LayeredCatalog, files: UserWorkflows, repo: WorkflowPromptPort | undefined) {
  const content = (workflow: WorkflowEntry['workflow'], file: string, at: At | null) => {
    const port: WorkflowPromptPort = {
      read: (_project, _sha, names) => Promise.resolve(new Map(names.map((n) => [n, files.promptBlob(n)]))),
      commands: async (projectId, sha, tokens) =>
        (at ? await repo?.commands?.(projectId, sha, tokens) : undefined) ?? new Map(tokens.map((t) => [t, { path: null, problem: 'missing' as const }])),
      roles: async (projectId, sha, ids) => (at ? await repo?.roles?.(projectId, sha, ids) : undefined) ?? new Map(),
    };
    return workflowContent(port, { projectId: at?.projectId ?? '', sha: at?.sha ?? '', file, user: true }, workflow);
  };
  /** Workflow và mã nội dung lấy từ đúng một lần đọc chữ của file, để mã ghi Audit là của bản đã xác nhận. */
  const load = async (id: string, at: At | null) => {
    const { file } = await catalog.find(id, { source: 'user' });
    const raw = files.yamlText(file);
    const parsed = raw === null ? null : parseWorkflowText(file, raw);
    const r = parsed && 'data' in parsed ? checkWorkflow(parsed.data, 'user') : null;
    // Danh mục vừa đọc được mà giờ khác: file đang được sửa.
    if (raw === null || !r || !('workflow' in r) || r.workflow.id !== id) throw workflowChanged();
    return { raw, workflow: r.workflow, ...(await content(r.workflow, file, at)) };
  };
  return { content, load };
}

const noGit = (): never => {
  throw new ApiFailure(apiError('unsupported', 'Engine chưa nối git', { reason: 'not_configured' }));
};

export function userWorkflowTrust({ services, catalog, files, git, onError }: UserTrustDeps): UserWorkflowTrust {
  const { db } = services;
  const repo = git ? { ...projectCommits({ git, db, catalog, onError }), port: projectPromptPort({ git, db, onError }) } : undefined;
  const { content, load } = contentReader(catalog, files, repo?.port);
  const needRepo = () => repo ?? noGit();
  /** Trạng thái từng file; đọc bản đã chấp nhận và tập tin cậy của project một lần. */
  const reviewer = (id: string, projectId: string | null) => {
    const known = acceptedFiles(db, id);
    const meta = projectId === null ? undefined : repo?.active(projectId).meta;
    return (f: Omit<WorkflowTrustFile, 'sha256'> & { sha256: string | null }) =>
      !isRepoTrustKind(f.kind) ? acceptedTrust(known, f) : f.sha256 === null ? 'unreadable' : meta ? workflowFileTrust(meta, f) : 'new';
  };
  const atOf = async (input: Pick<ApiParsedInput<'workflow.trustInfo'>, 'id' | 'base' | 'forkFrom' | 'projectId'>): Promise<At | null> => {
    const { projectId } = input;
    return projectId === undefined ? null : { projectId, sha: await needRepo().commitAt({ ...input, projectId }) };
  };

  const texts = new WeakMap<WorkflowEntry, ReadonlyMap<string, string>>();
  const roles = new WeakMap<WorkflowEntry, ReadonlyMap<string, string>>();
  const commands = new WeakMap<WorkflowEntry, CheckedCommands>();
  const gate: UserWorkflowTrust['gate'] = async ({ projectId, entry, configAt }) => {
    const { id } = entry.workflow;
    const { file } = await catalog.find(id, { source: 'user' });
    const c = await content(entry.workflow, file, projectId === null || configAt === undefined ? null : { projectId, sha: configAt });
    texts.set(entry, new Map(c.prompts.flatMap((p) => (p.status === 'complete' ? [[p.promptFile, p.text] as const] : []))));
    roles.set(entry, roleTexts(c));
    commands.set(entry, new Map(c.commands.flatMap((x) => (x.status === 'complete' ? [[x.path, x.sha256] as const] : []))));
    const trustOf = reviewer(id, projectId);
    const bad = c.files.flatMap((f) => {
      const reason = trustOf(f);
      return reason === 'trusted' ? [] : [{ kind: f.kind, path: f.path, reason }];
    });
    if (bad.length === 0) return null;
    const why = bad.some((f) => f.reason === 'unreadable') ? 'có file không đọc được đủ' : 'khác bản app lưu hay xác nhận gần nhất';
    const trust: TrustRequired = { projectId, added: [], changed: [], removed: [], workflow: { source: 'user', id, configSha: configAt ?? null, files: bad } };
    return new ApiFailure(apiError('trust_required', `Workflow ${id} của bạn ${why}`, { trust }));
  };

  return {
    gate,
    promptFile: (scope, file) => Promise.resolve(texts.get(scope.entry)?.get(file) ?? null),
    roleInstructions: (scope, role) => Promise.resolve(roles.get(scope.entry)?.get(role) ?? null),
    assertCommands: (entry, calls, plugin) => assertCheckedCommands(calls, plugin, commands.get(entry)),
    async trusted({ projectId, entry, sha }) {
      try {
        return (await gate({ projectId: projectId ?? null, entry, ...(sha === undefined ? {} : { configAt: sha }) })) === null;
      } catch (err) {
        onError(err);
        return false;
      }
    },
    async info(input) {
      const at = await atOf(input);
      const c = await load(input.id, at);
      const last = at && c.commands.length + c.roles.length > 0 ? await needRepo().lastCommits(at.projectId, at.sha, c.files.flatMap((f) => (isRepoTrustKind(f.kind) && f.sha256 !== null ? [f.path] : []))) : undefined;
      return {
        source: 'user', configSha: at?.sha ?? null,
        ...reviewedInfo(c, reviewer(input.id, input.projectId ?? null), (kind, path) => (isRepoTrustKind(kind) ? last?.(path) ?? null : null)),
      };
    },
    async trust(input) {
      const { projectId, id, configSha, files: sent } = input;
      const root = projectId === undefined ? undefined : needRepo().active(projectId).path;
      const read = async () => {
        const at = await atOf(input);
        return (at?.sha ?? null) === configSha ? load(id, at) : false;
      };
      const c = await read().catch(goneIsFalse);
      if (projectId !== undefined) needRepo().active(projectId);
      if (!c || !sameFiles(c.files, sent)) throw workflowChanged();
      // File của repo ghi trước: dừng giữa chừng thì workflow vẫn còn phải xác nhận.
      if (projectId !== undefined && root !== undefined && configSha !== null && sent.some((f) => isRepoTrustKind(f.kind))) grantWorkflowTrust(services, { projectId, root, id, configSha, files: sent });
      const prompts = new Map(c.prompts.flatMap((p) => (p.status === 'complete' ? [[p.path.slice(WORKFLOWS_DIR.length + 1), p.text] as const] : [])));
      acceptWorkflow(services, {
        id, files: sent.filter((f) => !isRepoTrustKind(f.kind)), cause: 'confirmed',
        draft: { yaml: c.raw, prompts: [...prompts].map(([path, text]) => ({ path, text })) },
      });
    },
  };
}
