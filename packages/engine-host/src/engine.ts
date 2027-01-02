// Dựng engine: store (ADR-005) → event log + bus (02 §10.2) → router → handler của kernel + package dịch vụ (README §5, ADR-013).
// Dùng chung cho utilityProcess (Electron) và headless (aidev-cli / stdio).
import fs from 'node:fs';
import path from 'node:path';
import { createGhLoginReader, createRepoInspector, sweepDiffStores } from '@aidev/adapter-git';
import { MEMORY_DB, acquireEngineLock, copyBeforeUpgrade, openStore } from '@aidev/adapter-store';
import { API_VERSION, type AuditKeyStatus, type AuditKeyring, type DecisionProvider, type DomainEventView } from '@aidev/contracts';
import type { JevOptions } from '@aidev/decision-jev';
import {
  attachRuntime, type AuditAnchor, createEventBus, createEventLog, createProviderRegistry, type HandlerRegistrar,
  type KernelRouter, type KernelServices, type ProviderRegistry, sessionEngine, type ReviewPort,
} from '@aidev/kernel';
import { withProjectRoleCheck } from '@aidev/service-agents';
import type { DiagnosticsOptions } from '@aidev/service-diagnostics';
import { createProjectGate } from '@aidev/service-project';
import { createReviewPort, type ExpiryTimers, startApprovalExpiry } from '@aidev/service-review';
import type { PushTimers } from './push.ts';
import { gitConfigReader } from './config.ts';
import { createGhLoginStore } from './gh-login-store.ts';
import { effectiveReadScope, projectAgentConfig, projectRolesReader, withWorkflowRoleCheck } from './roles.ts';
import { createPluginStore } from './plugin-snapshot.ts';
import { promptSource } from './prompt-files.ts';
import { withDecideOutput } from './decide-outcome.ts';
import { registerGuardTestHandler } from './guard-test.ts';
import { sessionConfigWiring } from './session-config.ts';
import { createRouter, type RouterHost, type ServerTransport, sessionTopic } from './router.ts';
import { checksWiring } from './checks.ts';
import { createDecisions } from './decisions.ts';
import { createEngineRuntime, type EngineGit } from './runtime.ts';
import type { SnapshotServices } from './snapshots.ts';
import { builtInWorkflowsDir, yamlWorkflowSource } from './workflows.ts';
import { workspacePrecheckPort } from './workspace-precheck.ts';
import { attachProjectMemory } from './memory-notes.ts';
import { engineCatalog } from './project-workflows.ts';
import { userWorkflowTrust } from './user-workflow-trust.ts';
import { watchedUserWorkflows } from './user-workflows-watch.ts';
import { sessionOriginExpect } from './origin-expect.ts';
import { prCleanCopy, startPin } from './pr-clean-copy.ts';
import { withPrCommand } from './pr-command.ts';
import { sessionGitPort, sessionOrigin } from './session-git.ts';
import { type CheckedWorkflowFiles, checkedWorkflowFiles } from './workflow-trust.ts';
import { pendingConfigStore } from './pending-config.ts';
import { sessionWorktreePort } from './worktrees.ts';
import { selfTestPort } from './self-test.ts';
import type { StationKeyPort } from './station-key.ts';
import { ANCHORS_FILE, handlerRegistrars } from './registrars.ts';
import { summaryGateway } from './session-summary.ts';

export { ANCHORS_FILE, HANDLER_REGISTRARS, handlerRegistrars, registerAppHandlers, type RegistrarDeps } from './registrars.ts';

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
/** Bản chép dữ liệu trước mỗi lần nâng cấu trúc (F16 R32). */
export const BACKUP_DIR = 'backup';
/** Khoá một engine mỗi thư mục dữ liệu, cạnh DB (01 §5.1). */
const LOCK_FILE = 'engine.lock';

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
  /** Khoá máy để nối trạm, do main cất (F17 R31); vắng = không có bảng việc. */
  stationKey?: StationKeyPort;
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
function workflowPorts(opts: EngineOptions, host: RouterHost, git: EngineGit | null, onError: (err: unknown) => void) {
  const { services } = host.router;
  const { db } = services;
  const dir = opts.workflowsDir === undefined ? builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) : opts.workflowsDir;
  const workflows = dir ? yamlWorkflowSource(dir, onError) : undefined;
  const { files: userFiles, stopWatch } = watchedUserWorkflows(opts.aidevHome, host, onError);
  const catalog = engineCatalog({ db, git, workflows, projectInSessions: opts.projectInSessions ?? true, user: userFiles, onError });
  const workflowFiles = git ? checkedWorkflowFiles({ git, db, catalog, onError }) : undefined;
  const userTrust = userWorkflowTrust({ services, catalog, files: userFiles, git, onError });
  /** Chữ và file lệnh của session: đúng bản cổng vừa kiểm, theo nguồn của workflow. */
  const promptFile = promptSource(workflows, workflowFiles?.promptFile, userTrust);
  const roleInstructions: CheckedWorkflowFiles['roleInstructions'] = async (scope, role) => (await (scope.entry.source === 'user' ? userTrust : workflowFiles)?.roleInstructions(scope, role)) ?? null;
  const assertCommands: CheckedWorkflowFiles['assertCommands'] = (entry, ...rest) => (entry.source === 'user' ? userTrust : workflowFiles)?.assertCommands(entry, ...rest);
  return { catalog, workflowFiles, userFiles, userTrust, promptFile, roleInstructions, assertCommands, stopWatch, ...(workflows ? { workflows } : {}) };
}

/** Tạo thư mục của engine; dọn nền (không chặn khởi động) repo tạm mà lần đọc diff dở của engine trước bị dừng để lại (T-08-16). */
function prepareHome(home: string): void {
  fs.mkdirSync(home, { recursive: true });
  void sweepDiffStores();
}

type HomeOptions = Pick<EngineOptions, 'aidevHome' | 'dbFile' | 'lockWaitMs' | 'now' | 'onError'>;
/** `onCopyStart`: ngay trước khi chép dữ liệu cũ (F16 R32). */
type KeepOptions = HomeOptions & { onCopyStart?: () => void | Promise<void> };
function lockHome(opts: HomeOptions) {
  const file = opts.dbFile ?? path.join(opts.aidevHome, DB_FILE);
  return { file, lock: file === MEMORY_DB ? null : acquireEngineLock(path.join(path.dirname(file), LOCK_FILE), opts.lockWaitMs) };
}

/** Chép dữ liệu nếu `startEngine` sắp nâng cấu trúc của nó (F16 R32). App gọi trước `startEngine`; aidev-cli và test thì không. */
export async function keepOldData(opts: KeepOptions): Promise<'none' | 'made' | 'failed'> {
  const { file, lock } = lockHome(opts);
  if (!lock) return 'none';
  try {
    const dir = path.join(path.dirname(file), BACKUP_DIR);
    return await copyBeforeUpgrade({ file, dir, now: (opts.now ?? Date.now)(), onError: opts.onError ?? (() => undefined), ...(opts.onCopyStart ? { onStart: opts.onCopyStart } : {}) });
  } finally {
    lock.release();
  }
}

/** Khoá thư mục dữ liệu rồi mới mở DB: engine thứ hai không được tới migration hay `recover()` (01 §7.2, T-16-38). */
function openHome(opts: EngineOptions): { db: KernelServices['db']; closeDb(): void } {
  prepareHome(opts.aidevHome);
  const { file, lock } = lockHome(opts);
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
    const workflow = workflowPorts(opts, host, git, onError);
    const ghLogin = git?.gh ? createGhLoginReader(git.gh, undefined, createGhLoginStore(opts.aidevHome, onError)) : undefined;
    const ports = { git, ghLogin, ...workflow, ...(opts.systemLanguages ? { systemLocales: opts.systemLanguages } : {}) };
    const diagnostics = diagnosticsOptions(opts.aidevHome, opts.appVersion, providers);
    const decisions = createDecisions({ services, aidevHome: opts.aidevHome, diagnostics, provider: opts.decisionProvider, fetch: opts.jevFetch, onError });
    // Runtime gắn TRƯỚC vòng register: `registerRecoverHandlers` chạy `recover()` ngay lúc đăng ký (01 §7.2).
    // Cổng tạo session theo project (T-12-18): tin cậy, ràng buộc nhóm, danh tính, `checks.yaml` (F08 R6).
    const appVersion = diagnostics.versions?.['app'] === 'unknown' ? undefined : diagnostics.versions?.['app'];
    const config = git ? gitConfigReader(git, onError) : undefined;
    // Tiền kiểm workspace (F10 R1, T-10-08): chốt base, namespace, `git lfs`; worktree tạo khi session chạy lần đầu.
    const workspace = git?.workspace ? workspacePrecheckPort({ git: git.git, workspace: git.workspace, ghLogin }) : undefined;
    const worktrees = git?.workspace ? sessionWorktreePort({ git: git.git, workspace: git.workspace, aidevHome: opts.aidevHome, pending: pendingConfigStore(services), onError }) : undefined;
    const closing = new AbortController();
    const projectGate = config && git ? createProjectGate(services, { config, appVersion, closing: closing.signal, workspace, workflows: workflow.workflowFiles, repo: createRepoInspector({ git: git.git, mutex: git.mutex }) }) : undefined;
    // Snapshot ràng buộc nhóm / policy / lệnh đã tin cậy và `ctx.checks` kiểm tin cậy lúc chạy (T-08-12, INV-21).
    // `ctx.checks` thật (T-08-05): runner check + làm sạch cây ghim gitDir của worktree, bọc kiểm tin cậy, `prepare` ngoài cùng.
    const checks = config && git?.workspace && worktrees ? checksWiring({ services, aidevHome: opts.aidevHome, config, workspace: git.workspace, worktrees, git: git.git, jev: decisions, onError }) : undefined;
    const wired = config ? sessionConfigWiring(services, config, appVersion, checks?.base, git ? { git: git.git, store: createPluginStore(opts.aidevHome), onError, promptFile: workflow.promptFile, assertCommands: workflow.assertCommands } : undefined) : undefined;
    const sessionGit = git?.workspace && wired && checks ? withPrCommand(sessionGitPort({ git: git.git, mutex: git.mutex, gh: git.gh, appVersion, expectOrigin: (id) => sessionOriginExpect(db, id) }), { trust: wired.trust, cleanSession: checks.cleanSession, origin: (at) => sessionOrigin(git.git, at), startPin: (id) => startPin(db, id), cleanCopy: prCleanCopy(git.git, opts.aidevHome), neverPassEnv: () => diagnostics.secretEnvKeys ?? [] }) : undefined;
    const sessionConfig = wired && checks ? checks.withPrepare(wired) : wired;
    const projectAgents = projectAgentConfig(services, { config, appVersion, onError });
    const runtime = withWorkflowRoleCheck(createEngineRuntime({ services, home: opts.aidevHome, providers, onError, projectGate, worktrees, sessionGit, sessionConfig, projectAgents, readScope: effectiveReadScope(services, config), summary: (at) => summaryGateway({ db, git: git?.git, onError }, at), ...ports }), services, projectAgents);
    decisions.attach(runtime);
    attachProjectMemory(runtime, { services, git: git?.git, aidevHome: opts.aidevHome, onError });
    runtime.review = opts.review ?? withDecideOutput(createReviewPort({ services, decisions: decisions.recorder }), services.db);
    // `.aidev/roles.yaml` đổi `base` của vai trò cấp app → `session.create` lỗi `validation_failed` (AC-12-21, T-12-19).
    if (config) runtime.agents = withProjectRoleCheck(runtime.agents, services, projectRolesReader(services, { config }));
    attachRuntime(services, runtime);
    // Việc cần dừng khi tắt engine (job nền của service-audit, F13 R4: job dở bị bỏ).
    const closers: (() => void)[] = [workflow.stopWatch, () => closing.abort()];
    for (const register of opts.registrars ?? handlerRegistrars({ ...ports, beforeGit: worktrees?.beforeGit, diagnostics, decisions: decisions.register, suggest: decisions.suggest, selfTest: checks && git?.workspace ? selfTestPort({ git: git.git, mutex: git.mutex, workspace: git.workspace, aidevHome: opts.aidevHome, checks }) : undefined, guardTest: (r) => registerGuardTestHandler(r, runtime, wired?.guardTest), stationKey: opts.stationKey, onError, dispatch: host.dispatch, onClose: (stop) => closers.push(stop) })) register(host.router);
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
