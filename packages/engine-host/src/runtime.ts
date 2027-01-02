// Runtime của kernel do engine-host gắn một lần lúc khởi động (`attachRuntime`, TRƯỚC vòng `register` vì
// `registerRecoverHandlers` chạy `recover()` ngay lúc đăng ký). Kernel chỉ biết interface (01 §3.1).
// Nối: provider (`createProviders`), project (RepoInspector + `gitIgnored`, chung `git`), workflow (danh mục nhiều nguồn
// `engineCatalog`, dùng chung với `workflow.*`), `resolveAgent` của `service-agents`, `service-settings` (ADR-013),
// vòng đời finding của `service-findings` (`FindingsPort`, T-06-12).
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AGENT_ROLES, ApiFailure, type AgentRef, type AppSettings, type StepGatewayAt, type SummaryGateway, type TreeKillMethod } from '@aidev/contracts';
import { checkIgnored, createDefaultGit, createGhClient, type GhClient, type GitClient, type GitWorkspace, RepoMutex, withRefView } from '@aidev/adapter-git';
import { buildChildEnv, createProcessRunner, finishTreeKills, onTreeKillFallback, resolveExecutable, treeKillFallback } from '@aidev/adapter-process';
import { createGuardScriptHost, type GuardScriptHost } from '@aidev/adapter-process';
import {
  type AgentResolution, type AgentResolver, type KernelRuntime, type KernelServices, type ProjectGate, type ProviderRegistry, type SessionWorktreePort, type SnapshotSources, hostGuardEnv, stepRegistry,
} from '@aidev/kernel';
import type { SessionGitPort } from '@aidev/kernel';
import { enabledAppGuards } from './guards.ts';
import { type ImplementerAgent, loadProjectLayer, type ProjectAgentConfig, resolveRole, type ResolveResult, roleBase, roleDefinition } from '@aidev/service-agents';
import { createProjectService } from '@aidev/service-project';
import { createFindingsPort } from '@aidev/service-findings';
import { createSettingsStore, decisionsSettings, providerMaxConcurrent, type SettingsStore } from '@aidev/service-settings';
import { type LayeredCatalog, stepChain, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';
import { unsupportedStepGateways } from './step-gateways.ts';
import { promptSource } from './prompt-files.ts';
import { engineShellInspector } from './shell-inspector.ts';

/** git dùng chung trong engine: một `GitClient` + một `RepoMutex` cho mọi repo (INV-19). */
export interface EngineGit {
  git: GitClient;
  mutex: RepoMutex;
  /**
   * Workspace dùng chung (cùng `mutex`; gộp fetch 60 s cần một bộ resolve cho cả engine, R1c). Có → tiền kiểm workspace
   * khi tạo session và tạo worktree khi chạy lần đầu (T-10-08); vắng → session không có worktree.
   */
  workspace?: GitWorkspace;
  /** `gh` tuyệt đối (namespace theo login, PR); null = máy không có `gh`. */
  gh?: GhClient | null;
}

/**
 * `gh` theo PATH đã lọc của process con; không có → null (R1: bỏ bước login, R6: dùng link compare). `ghPath` (tuyệt đối)
 * thay cho PATH: chỉ bản đóng gói E2E truyền (`gh` giả, T-06-41).
 */
function defaultGh(ghPath?: string): GhClient | null {
  try {
    return createGhClient({ runner: createProcessRunner(), ghPath: ghPath ?? resolveExecutable('gh', buildChildEnv(process.env)) });
  } catch {
    return null;
  }
}

/** Thư mục hook rỗng trong `<AIDEV_HOME>` (adapter-git: app thật không dùng TEMP). */
export const EMPTY_HOOKS_DIR = 'git-empty-hooks';

/** git thật của máy (Job Object, env allowlist, hook rỗng). Không có git trong PATH → `null` + `onError`. */
export function defaultEngineGit(aidevHome: string, onError: (err: unknown) => void, ghPath?: string): EngineGit | null {
  try {
    const mutex = new RepoMutex();
    const gh = defaultGh(ghPath);
    const { git, workspace } = createDefaultGit({ mutex, emptyHooksDir: path.join(aidevHome, EMPTY_HOOKS_DIR), ...(gh ? { gh } : {}) });
    return { git, mutex, workspace, gh };
  } catch (err) {
    onError(err);
    return null;
  }
}

export interface EngineRuntimeOptions {
  services: KernelServices;
  home: string;
  providers: ProviderRegistry;
  /** git dùng chung; có → `gitIgnored` lọc `.gitignore` cho `project.files` (adapter-git `checkIgnored`). */
  git: EngineGit | null;
  /** Workflow built-in (`yamlWorkflowSource`); vắng → session không tìm thấy workflow nào. */
  workflows?: WorkflowSourcePort;
  /** Danh mục nhiều nguồn trên `workflows` (`engineCatalog`), chung với `workflow.*`. */
  catalog: LayeredCatalog;
  /** Cổng của workflow người dùng (`userWorkflowTrust`, T-05-25); vắng → session không chạy được nguồn đó. */
  userTrust?: { gate: NonNullable<KernelRuntime['userWorkflowGate']> } | undefined;
  /** `prompt_file` theo nguồn của workflow (`promptSource`); vắng → chỉ built-in. */
  promptFile?: SnapshotSources['promptFile'];
  /** Chữ hướng dẫn của vai trò mà cổng vừa kiểm (F12 R6d); vắng → vai trò có khai thì không tạo được session. */
  roleInstructions?: SnapshotSources['roleInstructions'];
  /** Ngôn ngữ ưu tiên của hệ thống (init `systemLanguages`) → ngôn ngữ mặc định của settings (F12 R13). */
  systemLocales?: readonly string[];
  /** Cổng tạo session theo project (T-12-18; `service-project` `createProjectGate`), engine.ts dựng khi có git. */
  projectGate?: ProjectGate | undefined;
  /** Worktree của session (T-10-08, `sessionWorktreePort`), engine.ts dựng khi có workspace git. */
  worktrees?: SessionWorktreePort | undefined;
  /** `ctx.git` của session có worktree (T-10-09, `sessionGitPort`), engine.ts dựng cùng `worktrees`. */
  sessionGit?: SessionGitPort | undefined;
  /** Phần cấu hình của session (T-08-12: snapshot ràng buộc nhóm / policy / lệnh đã tin cậy, `ctx.checks` kiểm tin cậy). */
  sessionConfig?: Pick<KernelRuntime, 'snapshotSources' | 'snapshotSlots' | 'openPlugin' | 'stepGateways' | 'stepWaits' | 'guardTrust'> | undefined;
  /** `ctx.summary` (F06 R21, `summaryGateway`); vắng → `unsupported`. */
  summary?: ((at: StepGatewayAt) => SummaryGateway) | undefined;
  /** Cấu hình agent của project (T-12-20, `projectAgentConfig`); vắng → resolve theo cài đặt app. */
  projectAgents?: ProjectAgentConfig | undefined;
  /** Phạm vi đọc hiệu lực (T-06-49, `effectiveReadScope`); vắng → lõi chỉ cho đọc trong worktree. */
  readScope?: KernelRuntime['readScope'];
  onError: (err: unknown) => void;
}

export interface EngineRuntime extends KernelRuntime {
  /**
   * Guard script của session (T-06-24, 02 §7.3 bước 4): lõi gọi `open` / `ask` / `close` khi T-06-23 nối bước 4 của
   * chuỗi kiểm tra; `close()` của runtime kill cây mọi guard còn chạy.
   */
  guardScripts: GuardScriptHost;
  /** Chạy các việc dọn đã đăng ký qua `onClose` (dừng lượt đang chạy); lỗi từng việc báo `onError`. */
  close(): void;
}

/** Phần cho dự phòng lúc chạy (F06 R5b), chỉ ghi giá trị khác mặc định: snapshot của session không dùng tới giữ nguyên hash. */
const fallbackOf = ({ onUnavailable, diversity = 'model' }: ResolveResult): Pick<Extract<AgentResolution, { ok: true }>, 'onUnavailable' | 'diversity'> => ({
  ...(onUnavailable === 'next' ? { onUnavailable } : {}), ...(diversity === 'model' ? {} : { diversity }),
});

/**
 * `resolveRole` của service-agents (02 §7.2) theo cài đặt đọc mỗi lần — đổi Settings có hiệu lực ngay. Tầng project
 * (ghi đè chuỗi, vai trò của project, `restrict.providers`; T-12-20) qua `project`; vai trò chưa khai báo → không dùng được.
 * Agent implementer của session (id thật đã resolve) tra lại `family` ở registry để so `diversity`, như Xem trước.
 */
function agentResolver(registry: ProviderRegistry, settings: SettingsStore, project?: ProjectAgentConfig): AgentResolver {
  const layerOf = async (s: AppSettings, ctx: { projectId: string | null; configAt?: string }) =>
    project && ctx.projectId !== null ? await loadProjectLayer(project, { settings: s, registry }, ctx.projectId, ctx.configAt) : undefined;
  const withFamily = async ({ provider, model }: AgentRef): Promise<ImplementerAgent> => {
    const info = await registry.findModel(provider, model);
    if (!info) throw new Error(`engine-host: không còn model ${provider}/${model} vừa chọn trong session`);
    return { provider, model, family: info.family };
  };
  return {
    // Vai trò gốc không cần đọc cấu hình project (git).
    async baseOf(role, ctx) {
      const s = settings.get();
      return AGENT_ROLES.find((r) => r === role) ?? roleBase(role, s, await layerOf(s, ctx));
    },
    async resolve(role, ctx) {
      const s = settings.get();
      const layer = await layerOf(s, ctx);
      const [implementers, peers] = await Promise.all([ctx.implementers ?? [], ctx.peers ?? []].map((l) => Promise.all(l.map(withFamily)))) as [ImplementerAgent[], ImplementerAgent[]];
      const chain = stepChain(ctx.spec);
      const r = await resolveRole(role, { registry, settings: s, implementers, peers, ...(ctx.fromPr ? { fromPr: true } : {}), ...(ctx.diversity ? { diversity: ctx.diversity } : {}), ...(chain ? { chain } : {}), ...(layer ? { project: layer } : {}) });
      if (!r) return { ok: false, skipped: [] };
      const skipped = r.resolution.skipped.map((s) => ({ ref: s.ref, reason: s.reason }));
      if (!r.agent) return { ok: false, skipped };
      const { provider, model, effort, unscoped } = r.agent;
      return { ok: true, ref: { provider, model, ...(effort ? { effort } : {}) }, skipped, rest: [...r.resolution.remaining], ...(unscoped ? { unscoped } : {}), ...fallbackOf(r) };
    },
  };
}

/**
 * Định nghĩa vai trò tuỳ chỉnh vào snapshot (02 §3.10; T-12-47): cùng tầng và cùng commit cấu hình với `agentResolver` (project
 * ghi đè app, bản của project bị từ chối → bỏ). Session đang chạy chỉ đọc snapshot, không đọc lại cài đặt / `.aidev/roles.yaml`.
 */
function customRolesSource(registry: ProviderRegistry, settings: SettingsStore, project?: ProjectAgentConfig): NonNullable<SnapshotSources['customRoles']> {
  return async (scope, roleIds) => {
    const s = settings.get();
    const layer = project && scope.projectId !== null ? await loadProjectLayer(project, { settings: s, registry }, scope.projectId, scope.configAt) : undefined;
    return roleIds.flatMap((id) => roleDefinition(id, s, layer) ?? []);
  };
}

/**
 * Dự phòng khi không có Job Object (ADR-006, T-08-19): ghi log một lần lúc phát hiện; lúc đóng, chờ `taskkill` dọn xong rồi
 * engine mới thoát. `close()` chạy ngược thứ tự đăng ký nên việc chờ đứng đầu danh sách: chạy sau khi mọi lượt đã huỷ.
 */
function treeKillClosers(onError: (err: unknown) => void): (() => void)[] {
  return [
    () => {
      if (!finishTreeKills()) onError(new Error('engine-host: chưa dọn xong tiến trình con khi tắt, có thể còn tiến trình sót lại'));
    },
    onTreeKillFallback((f) =>
      onError(new Error(`engine-host: không dùng được Job Object (${f.reason}: ${f.message}), dừng tiến trình bằng taskkill, có thể sót tiến trình con`)),
    ),
  ];
}

/** Hệ điều hành của máy, hỏi một lần rồi truyền xuống (ADR-049). */
const HOST_PLATFORM = process.platform;

/** Cách engine đang dừng cây tiến trình, cho `isolation.status` (T-08-21); ngoài Windows không có Job Object nên không báo. */
export function treeKillState(): TreeKillMethod | undefined {
  if (HOST_PLATFORM !== 'win32') return undefined;
  return treeKillFallback() ? 'taskkill' : 'job-object';
}

export function createEngineRuntime(o: EngineRuntimeOptions): EngineRuntime {
  const projects = createProjectService(o.services);
  const settings = createSettingsStore(o.services, o.systemLocales ? { systemLocales: o.systemLocales } : {});
  const git = o.git;
  const closers = treeKillClosers(o.onError);
  const guardScripts = createGuardScriptHost({ processRunner: createProcessRunner() });
  closers.push(() => void guardScripts.closeAll());
  return {
    home: o.home,
    executorId: randomUUID(),
    workflows: {
      byCommit: (id) => o.catalog.byCommit(id),
      async get(id, { projectId, sha }) {
        if (!o.workflows) return undefined;
        try {
          const { workflow, source, hash, configSha } = await o.catalog.effective(id, { projectId: projectId ?? undefined, at: sha });
          return { workflow, source, hash, ...(configSha === undefined ? {} : { configAt: configSha }) };
        } catch (err) {
          // Chỉ "không có workflow" là vắng. Bước `decide` sai (AC-14-09), không đọc được git: báo đúng lỗi đó.
          if (err instanceof ApiFailure && err.error.reason === 'workflow_not_found') return undefined;
          throw err;
        }
      },
    },
    projects: {
      get(id) {
        const p = projects.get(id);
        return p ? { id: p.id, name: p.name, path: p.path } : undefined;
      },
    },
    ...(o.readScope ? { readScope: o.readScope } : {}),
    agents: agentResolver(o.providers, settings, o.projectAgents),
    providers: o.providers,
    steps: stepRegistry(BUILTIN_STEP_TYPES),
    stepGateways: (at) => ({ ...(o.sessionConfig?.stepGateways ?? unsupportedStepGateways)(at), ...(o.summary ? { summary: o.summary(at) } : {}) }),
    snapshotSources: { ...o.sessionConfig?.snapshotSources, promptFile: o.promptFile ?? promptSource(o.workflows, undefined), customRoles: customRolesSource(o.providers, settings, o.projectAgents), ...(o.roleInstructions ? { roleInstructions: o.roleInstructions } : {}) },
    ...(o.userTrust ? { userWorkflowGate: o.userTrust.gate } : {}),
    ...(o.sessionConfig?.snapshotSlots ? { snapshotSlots: o.sessionConfig.snapshotSlots } : {}),
    ...(o.sessionConfig?.openPlugin ? { openPlugin: o.sessionConfig.openPlugin } : {}),
    findings: createFindingsPort({ db: o.services.db, now: o.services.now }),
    settings: {
      maxParallel: () => settings.get().limits.maxParallel,
      maxConcurrent: (provider) => providerMaxConcurrent(settings.get(), provider),
      maxPerProject: () => settings.get().limits.maxPerProject,
      budget: () => settings.get().budget,
      decisionCalls: () => decisionsSettings(settings.get()).callsPerSession,
      locale: () => settings.get().general.language,
      guards: () => enabledAppGuards(settings.get().security.guards),
    },
    onClose: (fn) => void closers.push(fn),
    guardScripts,
    guardHost: hostGuardEnv(HOST_PLATFORM),
    // Bước shell của chuỗi guard (T-06-52): Bash / PowerShell qua được khi mọi đường dẫn của lệnh nằm trong phạm vi.
    shellInspector: engineShellInspector(HOST_PLATFORM),
    ...(o.sessionConfig?.stepWaits ? { stepWaits: o.sessionConfig.stepWaits } : {}),
    ...(o.sessionConfig?.guardTrust ? { guardTrust: o.sessionConfig.guardTrust } : {}),
    onError: o.onError,
    ...(o.projectGate ? { projectGate: o.projectGate } : {}),
    ...(o.worktrees ? { worktrees: o.worktrees } : {}),
    ...(o.sessionGit ? { sessionGit: o.sessionGit } : {}),
    refView: withRefView,
    ...(git ? { gitIgnored: (root: string, paths: readonly string[]) => checkIgnored(git.git, root, paths) } : {}),
    close() {
      for (const fn of closers.splice(0).reverse()) {
        try {
          fn();
        } catch (err) {
          o.onError(err);
        }
      }
    },
  };
}
