// Dựng engine: store (ADR-005) → event log + bus (02 §10.2) → router → handler của kernel + package dịch vụ (README §5, ADR-013).
// Dùng chung cho utilityProcess (Electron) và headless (aidev-cli / stdio).
import fs from 'node:fs';
import path from 'node:path';
import { createGhLoginReader, createRepoInspector, type GhLoginReader, sweepDiffStores } from '@aidev/adapter-git';
import { MEMORY_DB, acquireEngineLock, openStore } from '@aidev/adapter-store';
import { API_VERSION, type AuditKeyStatus, type AuditKeyring, type DecisionProvider, type DomainEventView } from '@aidev/contracts';
import type { JevOptions } from '@aidev/decision-jev';
import {
  attachRuntime, type AuditAnchor, createEventBus, createEventLog, createProviderRegistry, type HandlerRegistrar,
  type KernelRouter, type KernelServices, type ProviderRegistry, sessionEngine,
  type ReviewPort,
  registerBudgetHandlers, registerChatHandlers, registerGuardHandlers, registerRecoverHandlers, registerRunnerHandlers,
  registerSchedulerHandlers, registerSessionHandlers,
} from '@aidev/kernel';
import { type AgentServices, implementerChainCheck, registerAgentsHandlers } from '@aidev/service-agents';
import { registerRolesHandlers, withProjectRoleCheck } from '@aidev/service-agents';
import { registerAuditHandlers } from '@aidev/service-audit';
import { type DiagnosticsOptions, registerDiagnosticsHandlers } from '@aidev/service-diagnostics';
import { createProjectGate, registerProjectHandlers } from '@aidev/service-project';
import { createReviewPort, registerReviewHandlers } from '@aidev/service-review';
import { type ExpiryTimers, startApprovalExpiry } from '@aidev/service-review';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { memoryTotals, registerChatListHandlers, registerTreeViewHandlers } from '@aidev/service-views';
import { registerApprovalViewHandlers } from '@aidev/service-views';
import { type LayeredCatalog, registerWorkflowCatalogHandlers, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import type { PushTimers } from './push.ts';
import { anchorFileReader } from './audit.ts';
import { gitConfigReader } from './config.ts';
import { effectiveReadScope, projectAgentConfig, projectRolesReader, rolesPorts, withWorkflowRoleCheck } from './roles.ts';
import { createPluginStore } from './plugin-snapshot.ts';
import { promptSource } from './prompt-files.ts';
import { withDecideOutput } from './decide-outcome.ts';
import { registerGuardTestHandler } from './guard-test.ts';
import { sessionConfigWiring } from './session-config.ts';
import { createSessionPort } from './session-port.ts';
import { createRouter, type RouterHost, type ServerTransport, sessionTopic } from './router.ts';
import { checksWiring } from './checks.ts';
import { checkOutputPort } from './check-output.ts';
import { cleanupPort } from './cleanup.ts';
import { registerDiskUsageHandler } from './disk-usage.ts';
import { createDecisions } from './decisions.ts';
import { createEngineRuntime, type EngineGit, treeKillState } from './runtime.ts';
import type { SnapshotServices } from './snapshots.ts';
import { builtInWorkflowsDir, yamlWorkflowSource } from './workflows.ts';
import { workspacePrecheckPort } from './workspace-precheck.ts';
import { previewPorts } from './preview.ts';
import { attachMemory, gitMemoryPorts } from './memory-tree.ts';
import { registerMemoryWithEval } from './memory-eval.ts';
import { engineCatalog } from './project-workflows.ts';
import { sessionGitPort } from './session-git.ts';
import { sessionDiffDeps } from './session-diff.ts';
import { type CheckedWorkflowFiles, checkedWorkflowFiles, previewPromptText, registerWorkflowTrustHandlers } from './workflow-trust.ts';
import { pendingConfigStore } from './pending-config.ts';
import { sessionWorktreePort } from './worktrees.ts';
import { selfTestPort } from './self-test.ts';
import type { SelfTestPort } from '@aidev/service-project';

/** Lệnh của chính engine-host: `ping` (kiểm kết nối, M0). */
export function registerAppHandlers(router: KernelRouter): void {
  router.handle('ping', () => ({ pong: true, apiVersion: API_VERSION }));
}

export interface RegistrarDeps {
  /** null → command project cần git trả `unsupported` reason `not_configured` (service-project). */
  git: EngineGit | null;
  /** Login `gh` nhớ chung cho cả engine (T-10-20); vắng → Xem trước không hỏi trước. */
  ghLogin?: GhLoginReader | undefined;
  /** Dispatch của router (để `SessionPort.cancel` đi qua `session.cancel`); vắng → rename / pin / archive không đăng ký. */
  dispatch?: RouterHost['dispatch'];
  /** Vắng → `workflow.*` trả `unsupported` reason `not_configured`. */
  workflows?: WorkflowSourcePort;
  /** Danh mục nhiều nguồn và cổng đọc file workflow, chung với session (T-05-12); vắng → dựng riêng từ `workflows`, `git`. */
  catalog?: LayeredCatalog;
  workflowFiles?: CheckedWorkflowFiles | undefined;
  systemLocales?: readonly string[];
  /** `diagnostics.export` (AC-12-39): `<AIDEV_HOME>`, phiên bản, khoá env cần che. Vắng → kernel đọc `AIDEV_HOME`. */
  diagnostics?: DiagnosticsOptions;
  /** `decisions.*`, `decision.test` (T-14-11, `createDecisions`); vắng → `unsupported`. */
  decisions?: HandlerRegistrar;
  /** `guard.test` ("Thử guard", F12 R17, T-12-26); vắng → `unsupported`. */
  guardTest?: HandlerRegistrar;
  /** Self-test check (`project.selfTestChecks`, F08 R7, T-08-09): worktree tạm ở HEAD, cùng runner (khoá `exclusive`) với check của session; vắng → `unsupported`. */
  selfTest?: SelfTestPort | undefined;
  /** Trước lệnh git trên worktree của session (`EngineWorktreePort.beforeGit`). */
  beforeGit?: ((at: string) => Promise<void>) | undefined;
  onError?: (err: unknown) => void;
  /** Đăng ký việc dừng khi tắt engine (`Engine.close`); vắng = không dừng (test). */
  onClose?: (stop: () => void) => void;
}

/**
 * Read model cây session + màn session (`registerTreeViewHandlers`): rename / pin / archive qua `dispatch`; tab Thay đổi
 * (T-03-12) đọc diff qua git ghim gitdir; tab Kiểm tra đọc đuôi output check trong `<AIDEV_HOME>/sessions/<id>/`.
 */
function treeRegistrar(git: EngineGit | null, dispatch: RouterHost['dispatch'] | undefined, home: string | undefined): HandlerRegistrar {
  return (r) => {
    const sessions = dispatch ? createSessionPort(r, dispatch) : undefined;
    registerTreeViewHandlers(r, {
      ...(sessions ? { sessions } : {}),
      ...(git ? { diff: sessionDiffDeps({ git: git.git, db: r.services.db }) } : {}),
      ...(home ? { checkOutput: checkOutputPort(home) } : {}),
    });
  };
}

/** Hẹn lặp không giữ process sống; trả hàm dừng. */
function repeat(fn: () => void, ms: number): () => void {
  const t = setInterval(fn, ms);
  t.unref();
  return () => clearInterval(t);
}

/** Danh sách đăng ký handler của engine (README §5) với các cổng engine-host đã nối. */
export function handlerRegistrars(deps: RegistrarDeps): readonly HandlerRegistrar[] {
  const { git, workflows, systemLocales, diagnostics, onError, dispatch } = deps;
  // Cấu hình agent của project (T-12-20): một port cho `agents.resolve`, Xem trước và kiểm chuỗi lúc lưu (AC-06-11, T-06-32).
  const appVersion = diagnostics?.versions?.['app'] === 'unknown' ? undefined : diagnostics?.versions?.['app'];
  const agentConfig = (r: KernelRouter) => projectAgentConfig(r.services, { config: git ? gitConfigReader(git, onError ?? (() => {})) : undefined, appVersion, onError });
  const project: HandlerRegistrar = git
    ? (r) => registerProjectHandlers(r, {
      checkRoles: implementerChainCheck(r.services, agentConfig(r)),
      repo: createRepoInspector({ git: git.git, mutex: git.mutex }),
      config: gitConfigReader(git, onError ?? (() => {})),
      // `requires` của `.aidev/project.yaml` (T-12-44): phiên bản app; `unknown` = không biết.
      appVersion,
      // Dọn worktree / branch remote (F10 R9, T-10-13): cần workspace git dùng chung.
      cleanup: git.workspace ? cleanupPort({ git: git.git, workspace: git.workspace, gh: git.gh ?? null, beforeGit: deps.beforeGit }) : undefined,
      selfTest: deps.selfTest,
    })
    : (r) => registerProjectHandlers(r, { checkRoles: implementerChainCheck(r.services) });
  const homeRoot = diagnostics?.home?.root;
  const tree = treeRegistrar(git, dispatch, homeRoot);
  // `project.diskUsage` (F12 R3d, T-12-32): đo nền dưới `<AIDEV_HOME>`; vắng → không đăng ký (`unsupported`).
  const diskUsage: HandlerRegistrar[] = homeRoot ? [(r) => registerDiskUsageHandler(r, { home: homeRoot, onError, onClose: deps.onClose })] : [];
  const settings: HandlerRegistrar = (r) => registerSettingsHandlers(r, { checkRoles: implementerChainCheck(r.services), ...(systemLocales ? { systemLocales } : {}) });
  const diag: HandlerRegistrar = (r) => registerDiagnosticsHandlers(r, diagnostics ?? {});
  // Job nền F13 (T-13-01): topic `audit`, `audit.cancel`; tắt engine → job dở bị bỏ.
  const audit: HandlerRegistrar = (r) => {
    // `audit.verify` (T-13-03): neo đọc từ `<AIDEV_HOME>/logs/audit-anchors.log` (gốc lấy từ tuỳ chọn chẩn đoán).
    const anchors = homeRoot ? { anchors: anchorFileReader(path.join(homeRoot, ANCHORS_FILE)) } : {};
    // `audit.export` (T-13-06): transcript dưới `<AIDEV_HOME>`, che khoá env của provider như gói chẩn đoán.
    const exportPorts = { home: homeRoot, secretEnvKeys: () => diagnostics?.secretEnvKeys ?? [] };
    // `data.cleanupPreview`, `data.cleanup` (T-13-10, T-13-11): file phiên SDK đo và xoá qua cổng của provider (F06 R17), không tự
    // duyệt thư mục của SDK. Nén nền khi rảnh chỉ bật khi có chỗ đăng ký việc dừng.
    const { providers } = r.services as AgentServices;
    const jobs = registerAuditHandlers(r, { ...(onError ? { onError } : {}), ...anchors, ...exportPorts, providers, every: deps.onClose && repeat });
    deps.onClose?.(() => jobs.close());
  };
  // F15: cổng đọc `.aidev/memory/` và danh sách file ở commit cấu hình (T-15-03, T-15-13), DB cho `episodes` / `personal` (T-15-04);
  // `memory.eval.run` (T-15-15).
  const memory: HandlerRegistrar = (r) => registerMemoryWithEval(r, { db: r.services.db, totals: (projectId, from) => memoryTotals(r.services, { projectId, from }), ...(onError ? { onError } : {}), ...(git ? gitMemoryPorts(git.git, r.services.db, onError) : {}) }, git?.git);
  const catalog: HandlerRegistrar = (r) =>
    registerWorkflowCatalogHandlers(r, {
      catalog: deps.catalog ?? engineCatalog({ db: r.services.db, git, workflows, onError }),
      // Xem trước resolve theo tầng project như `session.create` (T-12-20, AC-02-06).
      agents: agentConfig(r),
      // Xem trước Phase 2 (T-02-07): base / cảnh báo `.aidev/` / ràng buộc nhóm qua git cục bộ, Jev của project.
      ...(git ? {
        preview: previewPorts({
          git: git.git, config: gitConfigReader(git, onError ?? (() => {})), db: r.services.db, workflowFiles: deps.workflowFiles,
          promptText: previewPromptText({ git, db: r.services.db, onError }, promptSource(workflows, undefined)),
          appVersion, ghLogin: deps.ghLogin,
        }),
      } : {}),
      ...(onError ? { onWarning: (file: string, message: string) => onError(new Error(`engine-host: workflow ${file}, cảnh báo: ${message}`)) } : {}),
    });
  // Tin cậy workflow của project theo nội dung (F12 R2d, T-05-11): cần git; vắng → `unsupported`.
  const workflowTrust: HandlerRegistrar[] = git ? [(r) => registerWorkflowTrustHandlers(r, { git, catalog: deps.catalog, onError })] : [];
  // Vai trò tuỳ chỉnh (F12 R6c, T-12-19): `.aidev/roles.yaml` qua git, số workflow dùng qua catalog.
  const roles: HandlerRegistrar = (r) =>
    registerRolesHandlers(r, rolesPorts(r.services, { config: git ? gitConfigReader(git, onError ?? (() => {})) : undefined, workflows, onError }));
  // `agents.resolve({projectId})` theo tầng project (T-12-20): ghi đè chuỗi, vai trò của project, `restrict.providers`.
  const agents: HandlerRegistrar = (r) => registerAgentsHandlers(r, agentConfig(r), treeKillState);
  return [
    registerAppHandlers,
    registerSessionHandlers, registerSchedulerHandlers, registerRunnerHandlers, registerBudgetHandlers,
    registerRecoverHandlers, registerGuardHandlers, registerChatHandlers, registerChatListHandlers,
    project, ...diskUsage, settings, agents, diag,
    tree, catalog, ...workflowTrust, registerReviewHandlers,
    // Hàng / thẻ "Cần bạn" (T-09-07, T-09-13): chỉ đọc DB. `session.steps` / `memoryUsage` / `audit.list` / `usage.report` /
    // `session.checks` đăng ký cùng `tree`; `session.diff` cũng vậy khi có git.
    registerApprovalViewHandlers,
    memory,
    roles,
    ...(deps.decisions ? [deps.decisions] : []),
    ...(deps.guardTest ? [deps.guardTest] : []),
    // audit đứng cuối (test audit-wiring lấy registrar cuối).
    audit,
  ];
}

/** Danh sách đăng ký khi chưa nối cổng nào (test). */
export const HANDLER_REGISTRARS: readonly HandlerRegistrar[] = handlerRegistrars({ git: null });

/**
 * Tuỳ chọn gói chẩn đoán (F12 R12, AC-12-39): log lấy từ `<aidevHome>/logs`, không phụ thuộc `AIDEV_HOME` của tiến trình;
 * khoá env cần che = hợp `manifest.auth.envKeys` của mọi provider đã đăng ký (đọc lúc xuất, nên provider đăng ký sau
 * vẫn được che).
 */
export function diagnosticsOptions(aidevHome: string, appVersion: string | undefined, providers: ProviderRegistry): DiagnosticsOptions {
  const versions: Record<string, string> = { app: appVersion ?? 'unknown', engineApi: String(API_VERSION), node: process.versions.node };
  const electron = process.versions['electron'];
  if (electron) versions['electron'] = electron;
  return {
    home: { root: aidevHome },
    versions,
    get secretEnvKeys() {
      return [...new Set(providers.manifests().flatMap((m) => m.auth.envKeys))].sort();
    },
  };
}

export const DB_FILE = 'aidev.db';
/** Khoá một engine mỗi thư mục dữ liệu, cạnh DB (01 §5.1). */
const LOCK_FILE = 'engine.lock';
export const ANCHORS_FILE = path.join('logs', 'audit-anchors.log');

export interface EngineOptions {
  /** `<AIDEV_HOME>` (01 §5.1). */
  aidevHome: string;
  /** `null` = không có khoá audit → không ghi event (F13 R4b). */
  keyring: AuditKeyring | null;
  /** Mặc định `<aidevHome>/aidev.db`; test dùng `':memory:'`. */
  dbFile?: string;
  /** Registry provider (`createProviders`, T-04-16). Vắng = rỗng (test không chạy agent). */
  providers?: ProviderRegistry;
  /** Thư mục workflow built-in (`builtInWorkflowsDir`); vắng = `workflows/` ở gốc repo (dev); null = không có. */
  workflowsDir?: string | null;
  /** File workflow built-in ẩn khỏi catalog; vắng = `HIDDEN_BUILTIN_WORKFLOWS`. Test truyền `[]` để kiểm workflow đang ẩn. */
  hiddenWorkflows?: readonly string[];
  /** Session chạy được workflow của project (`LayeredCatalogDeps.projectInSessions`); vắng = bật (T-05-13), `false` = chỉ built-in. */
  projectInSessions?: boolean;
  /** Ngôn ngữ ưu tiên của hệ thống (init `systemLanguages`); vắng = ICU của tiến trình. */
  systemLanguages?: readonly string[];
  /** Phiên bản app (init `appVersion`, `app.getVersion()` của main); vắng = `unknown`. Đi vào gói chẩn đoán. */
  appVersion?: string;
  /** git dùng chung (`defaultEngineGit`). Vắng / null = chưa nối git. */
  git?: EngineGit | null;
  /** Ghi đè danh sách đăng ký (test); mặc định `handlerRegistrars` với các cổng ở trên. */
  registrars?: readonly HandlerRegistrar[];
  /** Port người tham gia (F09, T-09-02); vắng = bản của `service-review` (T-09-03). Test ghi đè bằng port giả. */
  review?: ReviewPort;
  /** Decision provider (F14); vắng = Jev theo cài đặt. Test / headless truyền `fakeDecisionProvider()`. */
  decisionProvider?: DecisionProvider;
  /** `fetch` của Jev theo cài đặt (bản đóng gói E2E: `AIDEV_E2E_JEV_URL`, `e2e-deps.ts`); vắng = `fetch` toàn cục. */
  jevFetch?: JevOptions['fetch'];
  /** Chờ engine trước trên cùng thư mục tắt hẳn (T-16-38); vắng = 5 s. */
  lockWaitMs?: number;
  now?: () => number;
  timers?: PushTimers;
  /** Hẹn giờ hết hạn approval (T-09-04); vắng = `setTimeout` thật. Test truyền đồng hồ giả. */
  expiryTimers?: ExpiryTimers;
  onError?: (err: unknown) => void;
}

export interface Engine {
  readonly router: KernelRouter;
  readonly services: KernelServices;
  connect(transport: ServerTransport): () => void;
  dispatch: RouterHost['dispatch'];
  drain: RouterHost['drain'];
  audit(): AuditKeyStatus;
  setKeyring(keyring: AuditKeyring | null, confirmReset?: string): AuditKeyStatus;
  /** Ghi neo cuối, ngắt kết nối, đóng DB. Gọi nhiều lần an toàn. */
  close(): void;
}

/** Neo F13 R3: mỗi dòng một JSON `{id, hash, ts}`, ghi nối (append) và đồng bộ. */
export function anchorFileSink(file: string): (a: AuditAnchor) => void {
  return (a) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ id: a.id, hash: a.hash, ts: a.ts })}\n`, 'utf8');
  };
}

/** Event miền đã commit có sessionId → push `session:<id>` dạng `{type: 'event'}` (F03 §6). */
function forwardSessionEvents(router: KernelRouter, events: readonly DomainEventView[]): void {
  const bySession = new Map<string, DomainEventView[]>();
  for (const e of events) {
    if (e.sessionId === null) continue;
    const list = bySession.get(e.sessionId);
    if (list) list.push(e);
    else bySession.set(e.sessionId, [e]);
  }
  for (const [sid, list] of bySession) {
    const topic = sessionTopic(sid);
    if (topic) router.publish(topic, list.map((event) => ({ type: 'event' as const, event })));
  }
}

/** Một danh mục và một cổng đọc file cho `workflow.*`, tin cậy workflow và session: bản xem trước, bản đã tin cậy, bản chạy là một. */
function workflowPorts(opts: EngineOptions, db: KernelServices['db'], git: EngineGit | null, onError: (err: unknown) => void) {
  const dir = opts.workflowsDir === undefined ? builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) : opts.workflowsDir;
  const workflows = dir ? yamlWorkflowSource(dir, onError, opts.hiddenWorkflows) : undefined;
  const catalog = engineCatalog({ db, git, workflows, projectInSessions: opts.projectInSessions ?? true, onError });
  const workflowFiles = git ? checkedWorkflowFiles({ git, db, catalog, onError }) : undefined;
  return { catalog, workflowFiles, ...(workflows ? { workflows } : {}) };
}

/** Tạo thư mục của engine; dọn nền (không chặn khởi động) repo tạm mà lần đọc diff dở của engine trước bị dừng để lại (T-08-16). */
function prepareHome(home: string): void {
  fs.mkdirSync(home, { recursive: true });
  void sweepDiffStores();
}

/** Khoá thư mục dữ liệu rồi mới mở DB: engine thứ hai không được tới migration hay `recover()` (01 §7.2, T-16-38). */
function openHome(opts: EngineOptions): { db: KernelServices['db']; closeDb(): void } {
  prepareHome(opts.aidevHome);
  const file = opts.dbFile ?? path.join(opts.aidevHome, DB_FILE);
  const lock = file === MEMORY_DB ? null : acquireEngineLock(path.join(path.dirname(file), LOCK_FILE), opts.lockWaitMs);
  try {
    const db = openStore(file);
    return { db, closeDb: () => (db.close(), lock?.release()) };
  } catch (err) {
    lock?.release();
    throw err;
  }
}

export function startEngine(opts: EngineOptions): Engine {
  const onError = opts.onError ?? (() => {});
  const now = opts.now ?? Date.now;
  const { db, closeDb } = openHome(opts);
  try {
    const bus = createEventBus(onError);
    const anchor = anchorFileSink(path.join(opts.aidevHome, ANCHORS_FILE));
    const events = createEventLog({ db, keyring: opts.keyring, bus, anchor, now, onError });
    // `providers` trên services: service-agents, service-workflow-catalog đọc registry từ đây (`AgentServices`).
    const providers = opts.providers ?? createProviderRegistry();
    const services: KernelServices & SnapshotServices & { providers: ProviderRegistry } = { db, events, bus, now, providers };
    const host = createRouter(services, { onError, ...(opts.timers ? { timers: opts.timers } : {}) });
    const git = opts.git ?? null;
    const systemLocales = opts.systemLanguages;
    const workflow = workflowPorts(opts, db, git, onError);
    const ghLogin = git?.gh ? createGhLoginReader(git.gh) : undefined;
    const ports = { git, ghLogin, ...workflow, ...(systemLocales ? { systemLocales } : {}) };
    const diagnostics = diagnosticsOptions(opts.aidevHome, opts.appVersion, providers);
    const decisions = createDecisions({ services, aidevHome: opts.aidevHome, diagnostics, provider: opts.decisionProvider, fetch: opts.jevFetch, onError });
    // Runtime gắn TRƯỚC vòng register: `registerRecoverHandlers` chạy `recover()` ngay lúc đăng ký (01 §7.2).
    // Cổng tạo session theo project (T-12-18): tin cậy, ràng buộc nhóm, danh tính, `checks.yaml` (F08 R6).
    const appVersion = diagnostics.versions?.['app'] === 'unknown' ? undefined : diagnostics.versions?.['app'];
    const config = git ? gitConfigReader(git, onError) : undefined;
    // Tiền kiểm workspace (F10 R1, T-10-08): chốt base, namespace, `git lfs`; worktree tạo khi session chạy lần đầu.
    const workspace = git?.workspace ? workspacePrecheckPort({ git: git.git, workspace: git.workspace, ghLogin }) : undefined;
    const worktrees = git?.workspace ? sessionWorktreePort({ git: git.git, workspace: git.workspace, aidevHome: opts.aidevHome, pending: pendingConfigStore(services), onError }) : undefined;
    const sessionGit = git?.workspace ? sessionGitPort({ git: git.git, mutex: git.mutex, gh: git.gh, appVersion }) : undefined;
    const projectGate = config && git ? createProjectGate(services, { config, appVersion, workspace, workflows: workflow.workflowFiles, repo: createRepoInspector({ git: git.git, mutex: git.mutex }) }) : undefined;
    // Snapshot ràng buộc nhóm / policy / lệnh đã tin cậy và `ctx.checks` kiểm tin cậy lúc chạy (T-08-12, INV-21).
    // `ctx.checks` thật (T-08-05): runner check + làm sạch cây ghim gitDir của worktree, bọc kiểm tin cậy, `prepare` ngoài cùng.
    const checks = config && git?.workspace && worktrees ? checksWiring({ services, aidevHome: opts.aidevHome, config, workspace: git.workspace, worktrees, git: git.git }) : undefined;
    const wired = config ? sessionConfigWiring(services, config, appVersion, checks?.base, git ? { git: git.git, store: createPluginStore(opts.aidevHome), onError, promptFile: promptSource(workflow.workflows, workflow.workflowFiles?.promptFile), assertCommands: workflow.workflowFiles?.assertCommands } : undefined) : undefined;
    const sessionConfig = wired && checks ? checks.withPrepare(wired) : wired;
    const projectAgents = projectAgentConfig(services, { config, appVersion, onError });
    const runtime = withWorkflowRoleCheck(createEngineRuntime({ services, home: opts.aidevHome, providers, onError, projectGate, worktrees, sessionGit, sessionConfig, projectAgents, readScope: effectiveReadScope(services, config), ...ports }), services, projectAgents);
    decisions.attach(runtime);
    if (git) attachMemory(runtime, { git: git.git, db, aidevHome: opts.aidevHome, onError });
    runtime.review = opts.review ?? withDecideOutput(createReviewPort({ services, decisions: decisions.recorder }), services.db);
    // `.aidev/roles.yaml` đổi `base` của vai trò cấp app → `session.create` lỗi `validation_failed` (AC-12-21, T-12-19).
    if (config) runtime.agents = withProjectRoleCheck(runtime.agents, services, projectRolesReader(services, { config }));
    attachRuntime(services, runtime);
    // Việc cần dừng khi tắt engine (job nền của service-audit, F13 R4: job dở bị bỏ).
    const closers: (() => void)[] = [];
    for (const register of opts.registrars ?? handlerRegistrars({ ...ports, beforeGit: worktrees?.beforeGit, diagnostics, decisions: decisions.register, selfTest: checks && git?.workspace ? selfTestPort({ git: git.git, mutex: git.mutex, workspace: git.workspace, aidevHome: opts.aidevHome, checks }) : undefined, guardTest: (r) => registerGuardTestHandler(r, runtime, wired?.guardTest), onError, dispatch: host.dispatch, onClose: (stop) => closers.push(stop) })) register(host.router);
    closers.push(decisions.start());
    // Push ban đầu `slots` lấy số liệu thật của scheduler (A) khi bộ máy session đã bật (02 §11).
    const sessions = sessionEngine(host.router);
    if (sessions) services.slots = { snapshot: () => sessions.scheduler.slots() };
    const review = runtime.review;
    if (sessions && review) services.approvals = { snapshot: () => ({ type: 'approvals', pending: review.pending() }) };
    // Hết hạn approval (F09 R6, T-09-04): bật SAU `recover()` (chạy trong vòng register ở trên), quét ngay bản ghi quá hạn
    // trong lúc engine tắt rồi hẹn giờ theo `expiresAt`; đóng engine thì bỏ hẹn giờ.
    const expiry = sessions ? startApprovalExpiry(services, { onError, ...(opts.expiryTimers ? { timers: opts.expiryTimers } : {}) }) : undefined;
    expiry?.sweep();
    bus.subscribe((evs) => forwardSessionEvents(host.router, evs));
    let closed = false;
    return {
      router: host.router,
      services,
      connect: host.connect,
      dispatch: host.dispatch,
      drain: host.drain,
      audit: () => events.status().state,
      setKeyring: (k, confirmReset) => events.setKeyring(k, confirmReset ? { confirmReset } : {}),
      close() {
        if (closed) return;
        closed = true;
        for (const stop of closers.splice(0)) stop();
        expiry?.close();
        runtime.close();
        host.close();
        events.close();
        closeDb();
      },
    };
  } catch (err) {
    closeDb();
    throw err;
  }
}
