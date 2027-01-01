// Danh sách đăng ký handler của engine (README §5): nối cổng của engine-host vào kernel và từng package dịch vụ.
// Tách khỏi `engine.ts` (T-17-06): `engine.ts` dựng và chạy engine, file này chỉ quyết đăng ký gì, theo thứ tự nào.
import path from 'node:path';
import { createRepoInspector, type GhLoginReader } from '@aidev/adapter-git';
import { API_VERSION } from '@aidev/contracts';
import {
  type HandlerRegistrar, type KernelRouter, registerBudgetHandlers, registerChatHandlers,
  registerRecoverHandlers, registerRunnerHandlers, registerSchedulerHandlers, registerSessionHandlers,
} from '@aidev/kernel';
import { type AgentServices, implementerChainCheck, type ProjectAgentConfig, registerAgentsHandlers, registerRolesHandlers } from '@aidev/service-agents';
import { registerAuditHandlers } from '@aidev/service-audit';
import { registerDataCleanupHandlers } from '@aidev/service-data-cleanup';
import { prEnvPresent } from '@aidev/adapter-process';
import { type DiagnosticsOptions, registerDiagnosticsHandlers } from '@aidev/service-diagnostics';
import { createProjectStore, registerProjectHandlers, type SelfTestPort } from '@aidev/service-project';
import { registerFindingsHandlers } from '@aidev/service-findings';
import { type NoteStation, registerMemoryNoteHandlers } from '@aidev/service-memory-notes';
import { createPrStore } from '@aidev/service-pr-feedback';
import { registerReviewHandlers } from '@aidev/service-review';
import { registerIterationsViewHandlers } from '@aidev/service-session-rounds';
import { registerSessionViewHandlers } from '@aidev/service-session-views';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { memoryTotals, registerChatListHandlers, registerTreeViewHandlers, registerApprovalViewHandlers } from '@aidev/service-views';
import { type LayeredCatalog, registerWorkflowCatalogHandlers, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import { registerWorkflowDryRunHandlers } from '@aidev/service-workflow-dry-run';
import { createKitStore, registerRepoOutlineHandlers } from '@aidev/service-repo-outline';
import { workflowKit } from '@aidev/service-workflow-kit';
import { type PreviewPorts, registerWorkflowLibraryHandlers, registerWorkflowPreviewHandler, registerWorkflowStoreHandlers } from '@aidev/service-workflow-library';
import { attachmentCleanup, type Drafts } from '@aidev/service-attachments';
import { registerAttachments } from './attachments.ts';
import { anchorFileReader } from './audit.ts';
import type { ReworkPort } from '@aidev/service-board';
import { boardRegistrar, cardForReview, cardInReview } from './board.ts';
import { runDry } from './dry-run.ts';
import type { StationKeyPort } from './station-key.ts';
import { repoRootPort } from './checks-draft.ts';
import { checksFilePort } from './checks-file.ts';
import { gitConfigReader } from './config.ts';
import { projectAgentConfig, rolesPorts } from './roles.ts';
import { promptSource } from './prompt-files.ts';
import type { UserWorkflowTrust } from './user-workflow-trust.ts';
import { userPromptReader, workflowTextPort } from './workflow-edit.ts';
import { repoOutlinePort } from './repo-outline.ts';
import { kitNeeds, kitPorts } from './workflow-kit.ts';
import type { UserWorkflows } from './user-workflows.ts';
import { createSessionPort } from './session-port.ts';
import type { RouterHost } from './router.ts';
import { checkOutputPort } from './check-output.ts';
import { cleanupPort } from './cleanup.ts';
import { registerDiskUsageHandler } from './disk-usage.ts';
import { type EngineGit, treeKillState } from './runtime.ts';
import { previewPorts, projectPlugin } from './preview.ts';
import { lessonGit } from './memory-lessons.ts';
import { gitMemoryPorts } from './memory-tree.ts';
import { registerMemoryWithEval } from './memory-eval.ts';
import { memoryGroupRegistrar } from './memory-group.ts';
import { engineCatalog } from './project-workflows.ts';
import { prFeedbackRegistrar } from './pr-feedback.ts';
import { prReviewRegistrar } from './pr-review.ts';
import { prHeadsInUse } from './pr-heads.ts';
import { sessionDiffDeps } from './session-diff.ts';
import { openedPrompts } from './workflow-opened.ts';
import { projectConfigCheck } from './workflow-project-check.ts';
import { type SuggestJev, workflowSuggestRegistrar } from './workflow-suggest.ts';
import { type CheckedWorkflowFiles, previewPromptText, projectTrust, registerWorkflowTrustHandlers } from './workflow-trust.ts';

export const ANCHORS_FILE = path.join('logs', 'audit-anchors.log');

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
  /** `prompt_file` của workflow người dùng (`userWorkflows`); vắng → Xem trước không đọc được prompt của nguồn đó. */
  userFiles?: UserWorkflows | undefined;
  workflowFiles?: CheckedWorkflowFiles | undefined;
  /** Xác nhận workflow của người dùng (`userWorkflowTrust`, T-05-25). */
  userTrust?: UserWorkflowTrust | undefined;
  systemLocales?: readonly string[];
  /** `diagnostics.export` (AC-12-39): `<AIDEV_HOME>`, phiên bản, khoá env cần che. Vắng → kernel đọc `AIDEV_HOME`. */
  diagnostics?: DiagnosticsOptions;
  /** `decisions.*`, `decision.test` (T-14-11, `createDecisions`); vắng → `unsupported`. */
  decisions?: HandlerRegistrar;
  /** `workflow.suggest` (F02 R10); vắng, hoặc vắng git → `unsupported`. */
  suggest?: SuggestJev | undefined;
  /** `guard.test` ("Thử guard", F12 R17, T-12-26); vắng → `unsupported`. */
  guardTest?: HandlerRegistrar;
  /** Self-test check (`project.selfTestChecks`, F08 R7, T-08-09): worktree tạm ở HEAD, cùng runner (khoá `exclusive`) với check của session; vắng → `unsupported`. */
  selfTest?: SelfTestPort | undefined;
  /** Trước lệnh git trên worktree của session (`EngineWorktreePort.beforeGit`). */
  beforeGit?: ((at: string) => Promise<void>) | undefined;
  /** Khoá máy để nối trạm (F17); vắng → `board.*` trả `unsupported`. */
  stationKey?: StationKeyPort | undefined;
  onError?: (err: unknown) => void;
  /** Đăng ký việc dừng khi tắt engine (`Engine.close`); vắng = không dừng (test). */
  onClose?: (stop: () => void) => void;
}

/**
 * Read model cây session + màn session (`registerTreeViewHandlers`, `registerSessionViewHandlers`): rename / pin / archive qua `dispatch`; tab Thay đổi
 * (T-03-12) đọc diff qua git ghim gitdir; tab Kiểm tra đọc đuôi output check trong `<AIDEV_HOME>/sessions/<id>/`.
 */
function treeRegistrar(git: EngineGit | null, dispatch: RouterHost['dispatch'] | undefined, home: string | undefined): HandlerRegistrar {
  return (r) => {
    const sessions = dispatch ? createSessionPort(r, dispatch) : undefined;
    registerTreeViewHandlers(r, sessions ? { sessions } : {});
    registerIterationsViewHandlers(r);
    registerSessionViewHandlers(r, {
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

/** Job nền F13 (T-13-01): topic `audit`, `audit.cancel`; tắt engine → job dở bị bỏ. */
function auditRegistrar({ diagnostics, onError, onClose }: RegistrarDeps): HandlerRegistrar {
  const homeRoot = diagnostics?.home?.root;
  return (r) => {
    // `audit.verify` (T-13-03): neo đọc từ `<AIDEV_HOME>/logs/audit-anchors.log` (gốc lấy từ tuỳ chọn chẩn đoán).
    const anchors = homeRoot ? { anchors: anchorFileReader(path.join(homeRoot, ANCHORS_FILE)) } : {};
    // `audit.export` (T-13-06): transcript dưới `<AIDEV_HOME>`, che khoá env của provider như gói chẩn đoán.
    const exportPorts = { home: homeRoot, secretEnvKeys: () => diagnostics?.secretEnvKeys ?? [] };
    // `data.cleanupPreview`, `data.cleanup` (T-13-10, T-13-11): file phiên SDK đo và xoá qua cổng của provider (F06 R17), không tự
    // duyệt thư mục của SDK. Nén nền khi rảnh chỉ bật khi có chỗ đăng ký việc dừng.
    const { providers } = r.services as AgentServices;
    const attachments = homeRoot ? attachmentCleanup({ db: r.services.db, home: homeRoot, onError: onError ?? (() => {}) }) : undefined;
    const [prs, kits] = [createPrStore(r.services), createKitStore(r.services)];
    const forget = (sessionId: string) => [prs, kits].forEach((s) => s.forget(sessionId));
    const report = onError ? { onError } : {};
    const jobs = registerAuditHandlers(r, { ...report, ...anchors, ...exportPorts });
    const stopIdle = registerDataCleanupHandlers(r, jobs, { ...report, home: homeRoot, attachments, providers, every: onClose && repeat, forget });
    onClose?.(() => {
      stopIdle();
      jobs.close();
    });
  };
}

/** Soạn workflow của người dùng (F05, T-05-20); vắng thư mục của người dùng → `unsupported`. */
function libraryRegistrars({ userFiles, catalog, workflows, git, onError = () => {} }: RegistrarDeps, agents: (r: KernelRouter) => ProjectAgentConfig, appVersion: string | undefined): HandlerRegistrar[] {
  if (!userFiles) return [];
  return [(r) => {
    const { db } = r.services;
    const ports = { promptText: (file: string) => Promise.resolve(userFiles.promptText(file)) };
    registerWorkflowDryRunHandlers(r, { ...ports, dryRun: runDry });
    const project = { ...(git ? { config: projectConfigCheck({ git, db, appVersion, onError }), agents: agents(r) } : {}), onError };
    // Bản đang lưu sai luật hay không có → null: bản AI viết chịu đủ luật như bản mới.
    const saved = (id: string) => (catalog ? catalog.find(id, { source: 'user' }).then((e) => e.workflow, () => null) : Promise.resolve(null));
    registerWorkflowLibraryHandlers(r, { ...ports, saved }, project);
    if (!catalog) return;
    const existing = userPromptReader(userFiles);
    const { promptFile, replaceable } = openedPrompts(catalog, existing);
    r.handle('workflow.promptFile', promptFile);
    const texts = workflowTextPort({ db, git, workflows, userFiles, onError });
    registerWorkflowStoreHandlers(r, { catalog, replaceable, onError, texts });
    const plugin = git ? projectPlugin({ git: git.git, db }) : undefined;
    const kit = workflowKit({ ports: kitPorts(userFiles, catalog, { write: texts.write, existing }), needs: kitNeeds(r.services as AgentServices, project, plugin && ((projectId) => plugin({ projectId }))), onError });
    r.handle('workflow.kitCheck', kit.check);
    r.handle('workflow.kitImport', kit.import);
  }];
}

/** Tin cậy workflow theo nội dung (F12 R2d, T-05-11; F05 R2b, T-05-25): nguồn project cần git; vắng cả hai nguồn → `unsupported`. */
function trustRegistrars({ git, catalog, userTrust, onError }: RegistrarDeps): HandlerRegistrar[] {
  if (!git && !userTrust) return [];
  return [(r) => registerWorkflowTrustHandlers(r, { project: git ? projectTrust(r.services, { git, db: r.services.db, catalog, onError }) : undefined, user: userTrust })];
}

/** Mục lục của repo cho "Soạn workflow" (F05 R13, T-05-49); vắng git → `unsupported`. */
const outlineRegistrars = ({ git }: RegistrarDeps): HandlerRegistrar[] => (git ? [(r) => registerRepoOutlineHandlers(r, repoOutlinePort({ git: git.git, db: r.services.db }))] : []);

/** Ghi nhớ tạm (F15 R35, T-15-36): chỉ dọn định kỳ khi có chỗ đăng ký việc dừng. PR bài học (R39, T-15-37) cần git và `<AIDEV_HOME>`. */
const notesRegistrar = ({ git, ghLogin, diagnostics, onClose, onError }: RegistrarDeps, appVersion: string | undefined, station: () => NoteStation | null, onReport: (report: () => void) => void): HandlerRegistrar => (r) => {
  const closing = new AbortController();
  const home = diagnostics?.home?.root;
  const lessons = git?.workspace && home
    ? lessonGit(r.services, { git, workspace: git.workspace, config: gitConfigReader(git, onError ?? (() => {})), ghLogin, aidevHome: home, appVersion, neverPassEnv: () => diagnostics.secretEnvKeys ?? [], signal: closing.signal })
    : undefined;
  const stop = registerMemoryNoteHandlers(r, { every: onClose && repeat, onError, git: lessons, station, onReport });
  onClose?.(() => (closing.abort(), stop()));
};

/** Máy có biến khai ở `pr.env` chưa (F10 R6e); khoá của app thì luôn là chưa, vì lệnh không bao giờ nhận. */
const envPresent = (d: DiagnosticsOptions | undefined) => (name: string): boolean =>
  !(d?.secretEnvKeys ?? []).some((k) => k.toLowerCase() === name.toLowerCase()) && prEnvPresent(name);

/** Danh sách đăng ký handler của engine (README §5) với các cổng engine-host đã nối. */
export function handlerRegistrars(deps: RegistrarDeps): readonly HandlerRegistrar[] {
  const { git, workflows, systemLocales, diagnostics, onError, dispatch } = deps;
  const homeRoot = diagnostics?.home?.root;
  // Cấu hình agent của project (T-12-20): một port cho `agents.resolve`, Xem trước và kiểm chuỗi lúc lưu (AC-06-11, T-06-32).
  const appVersion = diagnostics?.versions?.['app'] === 'unknown' ? undefined : diagnostics?.versions?.['app'];
  const agentConfig = (r: Pick<KernelRouter, 'services'>) => projectAgentConfig(r.services, { config: git ? gitConfigReader(git, onError ?? (() => {})) : undefined, appVersion, onError });
  const project: HandlerRegistrar = git
    ? (r) => registerProjectHandlers(r, {
      onError,
      checkRoles: implementerChainCheck(r.services, agentConfig(r)),
      repo: createRepoInspector({ git: git.git, mutex: git.mutex }),
      config: gitConfigReader(git, onError ?? (() => {})),
      // `requires` của `.aidev/project.yaml` (T-12-44): phiên bản app; `unknown` = không biết.
      appVersion, envPresent: envPresent(diagnostics),
      // Dọn worktree / branch remote (F10 R9, T-10-13): cần workspace git dùng chung.
      cleanup: git.workspace
        ? cleanupPort({ git: git.git, workspace: git.workspace, gh: git.gh ?? null, prHeads: () => prHeadsInUse(r.services.db), onError, beforeGit: deps.beforeGit, projectOrigin: (repo) => createProjectStore(r.services.db).findByPath(repo)?.meta ?? null, worktreesDir: homeRoot && path.join(homeRoot, 'worktrees') })
        : undefined,
      selfTest: deps.selfTest,
      repoRoot: repoRootPort(git.git), checksFile: checksFilePort(), // F08 R13, R16
    })
    : (r) => registerProjectHandlers(r, { checkRoles: implementerChainCheck(r.services) });
  const tree = treeRegistrar(git, dispatch, homeRoot);
  let drafts: Drafts | null = null;
  const attachments: HandlerRegistrar[] = homeRoot ? [(r) => registerAttachments(r, { home: homeRoot, onError: onError ?? (() => {}), onClose: deps.onClose, onDrafts: (d) => (drafts = d) })] : [];
  // Bắt đầu session từ một PR (F10 R17–R23, T-10-58, T-10-64): cần git và kho bản nháp; đứng sau `attachments` trong danh sách.
  const prReview: HandlerRegistrar[] = git ? [(r) => drafts && prReviewRegistrar({ git: git.git, gh: git.gh ?? undefined, drafts, card: cardForReview(dispatch) })(r)] : [];
  // `project.diskUsage` (F12 R3d, T-12-32): đo nền dưới `<AIDEV_HOME>`; vắng → không đăng ký (`unsupported`).
  const diskUsage: HandlerRegistrar[] = homeRoot ? [(r) => registerDiskUsageHandler(r, { home: homeRoot, onError, onClose: deps.onClose })] : [];
  let boardEdited = (): void => undefined;
  const settings: HandlerRegistrar = (r) => registerSettingsHandlers(r, { onBoardEdited: () => boardEdited(), checkRoles: implementerChainCheck(r.services), ...(systemLocales ? { systemLocales } : {}) });
  const diag: HandlerRegistrar = (r) => registerDiagnosticsHandlers(r, diagnostics ?? {});
  // Góp ý trên PR (F10 R12, T-10-37): cần workspace git dùng chung; chỉ đọc nền khi có chỗ đăng ký việc dừng.
  let stops = 0;
  let [rework, noteStation, reportLessons]: [ReworkPort | null, NoteStation | null, () => void] = [null, null, () => undefined];
  const prFeedback: HandlerRegistrar[] = git?.workspace
    ? [prFeedbackRegistrar({ workspace: git.workspace, cardInReview: cardInReview(dispatch), stops: () => stops, onRework: (port) => (rework = port), every: deps.onClose && repeat, onError, onClose: deps.onClose })]
    : [];
  // F15: cổng đọc `.aidev/memory/` và danh sách file ở commit cấu hình (T-15-03, T-15-13), DB cho `episodes` / `personal` (T-15-04);
  // `memory.eval.run` (T-15-15).
  const memory: HandlerRegistrar = (r) => registerMemoryWithEval(r, { db: r.services.db, totals: (projectId, from) => memoryTotals(r.services, { projectId, from }), ...(onError ? { onError } : {}), ...(git ? gitMemoryPorts(git.git, r.services.db, onError) : {}) }, git?.git);
  const catalog: HandlerRegistrar = (r) => {
    const shared = deps.catalog ?? engineCatalog({ db: r.services.db, git, workflows, onError });
    // Xem trước Phase 2 (T-02-07): base / cảnh báo `.aidev/` / ràng buộc nhóm qua git cục bộ, Jev của project. `agents`: theo tầng project như `session.create` (AC-02-06).
    const preview: PreviewPorts = git ? previewPorts({
      git: git.git, config: gitConfigReader(git, onError ?? (() => {})), db: r.services.db, workflowFiles: deps.workflowFiles,
      promptText: previewPromptText({ git, db: r.services.db, onError }, promptSource(workflows, undefined, deps.userFiles)),
      appVersion, ghLogin: deps.ghLogin, userTrusted: deps.userTrust?.trusted,
    }) : { trusted: async (req) => (await deps.userTrust?.trusted(req)) === true };
    registerWorkflowCatalogHandlers(r, { catalog: shared, baseSha: preview.baseSha?.bind(preview) });
    if (git && deps.suggest) workflowSuggestRegistrar({ jev: deps.suggest, catalog: shared, preview, onError, onClose: deps.onClose })(r);
    registerWorkflowPreviewHandler(r, {
      catalog: shared, preview, agents: agentConfig(r),
      ...(onError ? { onWarning: (file: string, message: string) => onError(new Error(`engine-host: workflow ${file}, cảnh báo: ${message}`)) } : {}),
    });
  };
  // Vai trò tuỳ chỉnh (F12 R6c, T-12-19): `.aidev/roles.yaml` qua git, số workflow dùng qua catalog.
  const roles: HandlerRegistrar = (r) =>
    registerRolesHandlers(r, rolesPorts(r.services, { config: git ? gitConfigReader(git, onError ?? (() => {})) : undefined, workflows, onError }));
  // `agents.resolve({projectId})` theo tầng project (T-12-20): ghi đè chuỗi, vai trò của project, `restrict.providers`.
  const agents: HandlerRegistrar = (r) => registerAgentsHandlers(r, agentConfig(r), treeKillState, onError);
  return [
    registerAppHandlers,
    registerSessionHandlers, registerSchedulerHandlers, registerRunnerHandlers, registerBudgetHandlers,
    registerRecoverHandlers, registerChatHandlers, registerChatListHandlers,
    project, ...diskUsage, ...attachments, settings, agents, diag,
    tree, catalog, ...libraryRegistrars(deps, agentConfig, appVersion), ...trustRegistrars(deps), ...outlineRegistrars(deps), registerFindingsHandlers, registerReviewHandlers,
    // Hàng / thẻ "Cần bạn" (T-09-07, T-09-13): chỉ đọc DB. `session.steps` / `memoryUsage` / `audit.list` / `usage.report` /
    // `session.checks` đăng ký cùng `tree`; `session.diff` cũng vậy khi có git.
    registerApprovalViewHandlers,
    memory, notesRegistrar(deps, appVersion, () => noteStation, (f) => (reportLessons = f)), ...(homeRoot ? [memoryGroupRegistrar({ home: homeRoot, agents: agentConfig, onError, onClose: deps.onClose, station: () => noteStation })] : []),
    roles,
    ...(deps.decisions ? [deps.decisions] : []),
    ...(deps.guardTest ? [deps.guardTest] : []),
    ...(deps.stationKey ? [boardRegistrar({ key: deps.stationKey, dispatch, config: deps.git ? gitConfigReader(deps.git, onError ?? (() => {})) : undefined, onEdited: (f) => (boardEdited = f), onStopAll: () => void stops++, rework: () => rework, onNotes: (s) => (noteStation = s), onOnline: () => reportLessons(), onClose: deps.onClose, onError })] : []),
    ...prFeedback, ...prReview,
    // audit đứng cuối (test audit-wiring lấy registrar cuối).
    auditRegistrar(deps),
  ];
}

/** Danh sách đăng ký khi chưa nối cổng nào (test). */
export const HANDLER_REGISTRARS: readonly HandlerRegistrar[] = handlerRegistrars({ git: null });
