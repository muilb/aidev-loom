// `workflow.preview` (F02 R6; 02 §3.8, §3.10), dời từ `service-workflow-catalog` (T-05-34). Bản đang soạn dùng chung bảng bước (F05 R6).
import {
  PREVIEW_NOTICE_LIMITS, agentSteps, effectiveDecisionsMode, evalWhen, parseWhen, previewOnFail, validateSessionInput,
  type ApiOutput, type Params, type PreviewBase, type PreviewStep, type PreviewWarning, type ProjectDecisionsSettings, type SessionBase,
  type TeamRestrict, type Workflow, type WorkflowStep,
} from '@aidev/contracts';
import { type KernelRouter, withPolicySteps } from '@aidev/kernel';
import { type AgentServices, loadProjectLayer, type ProjectAgentConfig, requireProviders } from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';
import {
  type CatalogEntry, checkPreviewPlugin, checkProject, findEntry, type LayeredCatalog, maxTurnsNotices, noticeText, onceWarner,
  resolveWorkflowAgents, staticNotices, type TeamFile, workflowBudget, workflowNeedsPlugin, type WorkflowPlugin, workflowTeamFiles, workspaceOf,
} from '@aidev/service-workflow-catalog';

/** Phần của Xem trước đọc từ project (git cục bộ, không fetch — Q2-F02-4). */
export interface PreviewProjectInfo {
  /** null khi `workspace` sai, hoặc `origin/<base>` chưa có ở máy (chưa fetch lần nào: session sẽ fetch lúc tạo). */
  base: PreviewBase | null;
  warnings: PreviewWarning[];
  teamRestrictions: TeamRestrict | null;
}

/**
 * Cổng Xem trước (plan F02 §2) do engine-host nối: catalog không phụ thuộc `service-project`, `service-config` hay `adapters`
 * (ADR-013 §3, ADR-014 §2). `workspace`: workflow có worktree → có `base` / cảnh báo `.aidev/`; ràng buộc nhóm đọc ở commit
 * cấu hình (= base đã chọn khi có `base` hay có workspace, 02 §3.9).
 */
export interface PreviewPorts {
  project?(req: { projectId: string; workspace: boolean; base?: SessionBase }): Promise<PreviewProjectInfo>;
  /** Commit của base người chọn ở máy này (không fetch); null = chưa có ở máy. */
  baseSha?(projectId: string, base: SessionBase): Promise<string | null>;
  /** Bản workflow của project đọc ở `sha` đã được tin cậy đúng nội dung chưa, cùng phép kiểm với cổng tạo session; vắng → chưa. */
  trusted?(req: { projectId: string | undefined; entry: CatalogEntry; sha: string | undefined }): Promise<boolean>;
  /**
   * Lệnh của repo ở commit cấu hình (T-06-33): `sha` = base đã chọn, vắng = commit cấu hình mặc định; null = không đọc được commit.
   * Chỉ gọi khi workflow dùng `.claude/` hoặc CLAUDE.md. `team`: phần của nhóm mà có bước dùng, không đọc được thì ném như `session.create`.
   */
  plugin?(req: { projectId: string; sha?: string; team?: readonly TeamFile[] }): Promise<WorkflowPlugin | null>;
  /** Nội dung `prompt_file` của `entry`, để biết prompt gọi lệnh nào; null = không đọc được. `sha` như `plugin`. */
  promptText?(req: { projectId: string; sha?: string; entry: CatalogEntry; file: string }): Promise<string | null>;
  /** Cài đặt Jev của project (F14); vắng = chưa có Jev → `off` (T-14-11 nối cài đặt thật). */
  decisions?(projectId: string): ProjectDecisionsSettings;
}

export interface WorkflowPreviewDeps {
  /** Danh mục dùng chung với `workflow.list / get` và `session.create`. */
  catalog: LayeredCatalog;
  /** Phần project của Xem trước Phase 2 (T-02-07); vắng → `base` / `teamRestrictions` null, không cảnh báo, Jev tắt. */
  preview?: PreviewPorts | undefined;
  /**
   * Cấu hình agent của project (T-12-20; engine-host `projectAgentConfig`, cùng port với resolver của `session.create`) →
   * Xem trước resolve theo tầng project (AC-02-06). Vắng = theo cài đặt app.
   */
  agents?: ProjectAgentConfig | undefined;
  onWarning?: ((file: string, message: string) => void) | undefined;
}

/**
 * Tham số đang nhập như `session.create` nhận (ép kiểu, mặc định; F02 R4): kiểm từng tham số riêng để một ô sai (đang gõ
 * dở) không làm mất giá trị các ô khác. Ô sai / trống không mặc định → vắng.
 */
export function previewParams(w: Pick<Workflow, 'params'>, raw: Params): Params {
  const out: Params = {};
  for (const [name, decl] of Object.entries(w.params ?? {})) {
    const r = validateSessionInput({ params: { [name]: decl } }, { request: null, params: Object.hasOwn(raw, name) ? { [name]: raw[name] } : {} });
    const v = r.ok ? r.value.params[name] : undefined;
    if (v !== undefined) out[name] = v;
  }
  return out;
}

/**
 * Bước `skipped` ở Xem trước (F02 R6): chỉ `when` tra `params.*` mới biết trước được (cùng hàm `when` với runner, T-06-10);
 * `when` theo output / trạng thái bước trước chỉ biết lúc chạy → không gạch.
 */
export function previewSkipped(s: Pick<WorkflowStep, 'when'>, params: Params): boolean {
  const expr = s.when === undefined ? null : parseWhen(s.when);
  if (expr === null || !(expr.path === 'params' || expr.path.startsWith('params.'))) return false;
  return !evalWhen(expr, { params });
}

/** Bước ở Xem trước: cùng hàm chèn `policy` trước `git.pr` với snapshot (02 §3.8 quy tắc 6, INV-08) → `auto: true`. */
export function previewSteps(w: Workflow, params: Params): PreviewStep[] {
  return withPolicySteps(w).steps.map((s) => ({
    id: s.id, uses: s.uses, skipped: previewSkipped(s, params), auto: s.uses === 'policy', when: s.when ?? null, onFail: previewOnFail(s.on_fail),
  }));
}

/** Xem trước hỏi với `quick`: phần agent xong trong khoảng này thì trả luôn một lần, lâu hơn (đang đọc danh sách model) thì trả sau. */
export const QUICK_AGENTS_MS = 200;

/** Kết quả của `p` nếu xong trong `ms`; `null` = chưa xong. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<null>((done) => (timer = setTimeout(() => done(null), ms)))]).finally(() => clearTimeout(timer));
}

interface PreviewRequest {
  params: Params;
  quick?: true | undefined;
  projectId?: string | undefined;
  base?: SessionBase | undefined;
  fromPr?: true | undefined;
}

/**
 * Dòng cần xem và phần đọc từ project, cùng thứ tự với `session.create` (AC-02-06): có chọn base mà bản có thể khác theo commit
 * (`baseFirst`) thì biết base trước rồi tra ở đó; không thì tra ở commit cấu hình mặc định, có worktree thì tra lại ở base bất kể ra
 * nguồn nào, không có worktree thì bỏ qua base.
 */
async function lookup(find: (at?: string) => Promise<CatalogEntry>, baseFirst: boolean, { projectId, base }: PreviewRequest, ports: PreviewPorts | undefined): Promise<{ e: CatalogEntry; info: PreviewProjectInfo }> {
  const read = async (workspace: boolean, chosen?: SessionBase): Promise<PreviewProjectInfo> =>
    projectId === undefined || !ports?.project ? { base: null, warnings: [], teamRestrictions: null } : ports.project({ projectId, workspace, ...(chosen ? { base: chosen } : {}) });
  if (base && baseFirst) {
    const info = await read(true, base);
    return { e: await find(info.base?.sha), info };
  }
  const e = await find();
  const workspace = workspaceOf(e.workflow) === 'worktree';
  const info = await read(workspace, workspace ? base : undefined);
  return { e: info.base && info.base.sha !== e.configSha ? await find(info.base.sha) : e, info };
}

/** Bản đã đọc và tin cậy của nó (F12 R2d); `session.create` nhận lại `source` + `hash` ở `expectedWorkflow`. */
async function versionOf(e: CatalogEntry, projectId: string | undefined, at: string | undefined, ports: PreviewPorts): Promise<Pick<ApiOutput<'workflow.preview'>, 'workflow' | 'trust'>> {
  const workflow = { source: e.source, hash: e.hash, configSha: at ?? null };
  if (e.source === 'built-in') return { workflow, trust: 'not_required' };
  const ok = (await ports.trusted?.({ projectId, entry: e, sha: at })) === true;
  return { workflow, trust: ok ? 'trusted' : 'untrusted' };
}

async function preview(
  services: AgentServices, e: CatalogEntry, info: PreviewProjectInfo, req: PreviewRequest, deps: Pick<WorkflowPreviewDeps, 'preview' | 'agents'>,
  warn: (message: string) => void,
): Promise<ApiOutput<'workflow.preview'>> {
  const { preview: ports = {}, agents: agentConfig } = deps;
  const settings = createSettingsStore(services).get();
  const { projectId } = req;
  // Commit cấu hình như session sẽ dùng: base, không thì commit đã tra workflow (vắng = mặc định của từng nguồn).
  const at = info.base?.sha ?? e.configSha;
  const registry = requireProviders(services);
  const project = projectId !== undefined && agentConfig ? await loadProjectLayer(agentConfig, { settings, registry }, projectId, at) : undefined;
  const workspace = workspaceOf(e.workflow) === 'worktree';
  const jev = projectId !== undefined && ports.decisions ? ports.decisions(projectId) : null;
  const resolving = resolveWorkflowAgents(e.workflow, { registry, settings, project, fromPr: req.fromPr === true });
  const resolved = await (req.quick ? within(resolving, QUICK_AGENTS_MS) : resolving);
  // Chưa có agent thì lưu ý theo agent cũng chưa có; lần hỏi đủ sau đó sẽ trả cả hai.
  const agents = resolved ?? [];
  // Lưu ý không chặn (T-06-33): hiện ở Xem trước và ghi log; nhãn `decide` đã ghi log lúc nạp. Có worktree mà chưa biết base
  // (chưa fetch lần nào) → chưa biết lệnh; `session.create` kiểm sau khi fetch.
  const commit = at === undefined ? {} : { sha: at };
  const files = projectId !== undefined && ports.promptText && (!workspace || info.base) ? new Set(agentSteps(e.workflow).flatMap((s) => s.with.prompt_file ?? [])) : [];
  const texts = new Map<string, string | null | undefined>();
  for (const file of files) texts.set(file, await ports.promptText?.({ projectId: projectId ?? '', ...commit, entry: e, file }));
  const textOf = (file: string) => texts.get(file) ?? undefined;
  const ask = projectId !== undefined && workflowNeedsPlugin(e.workflow, textOf) && (!workspace || info.base) ? ports.plugin : undefined;
  const team = workflowTeamFiles(e.workflow);
  const cleaned = ask && projectId !== undefined ? checkPreviewPlugin(e.workflow, await ask({ projectId, ...commit, ...(team.length > 0 ? { team } : {}) }), textOf) : null;
  const logged = [...maxTurnsNotices(e.workflow, agents, registry), ...(cleaned ? [cleaned] : [])];
  logged.forEach((n) => warn(noticeText(n)));
  // Một vai trò dùng ở nhiều bước có cùng kết quả khi không ghi đè `agent` — gộp để hiện một dòng.
  const seen = new Set<string>();
  const roles = agents.map((a) => a.resolution).filter((r) => {
    const key = JSON.stringify(r);
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return {
    steps: previewSteps(e.workflow, previewParams(e.workflow, req.params)),
    agents: roles,
    ...(resolved === null ? { agentsPending: true as const } : {}),
    budget: workflowBudget(e.workflow, settings),
    // Trần app đọc mỗi lần (F12 R9: Settings `budget.session`), cùng trần ô budget của R6b.
    budgetCap: { ...settings.budget.session },
    isolationLevel: 'A',
    // Ràng buộc nhóm `decisions: deny` thắng cài đặt project (02 §12.1).
    decisions: jev ? effectiveDecisionsMode(jev, info.teamRestrictions?.decisions === 'deny') : 'off',
    base: workspace ? info.base : null,
    warnings: workspace ? [...new Set(info.warnings)] : [],
    notices: [...logged, ...staticNotices(e.workflow)].slice(0, PREVIEW_NOTICE_LIMITS.notices),
    teamRestrictions: info.teamRestrictions,
    ...(await versionOf(e, projectId, at, ports)),
  };
}

/** Đăng ký `workflow.preview` (README §5). */
export function registerWorkflowPreviewHandler(router: KernelRouter, deps: WorkflowPreviewDeps): void {
  const { catalog } = deps;
  const services = router.services as AgentServices;
  const warnOnce = onceWarner(deps.onWarning);
  router.handle('workflow.preview', async ({ id, projectId, source, params, base, fromPr, quick }) => {
    checkProject(services, projectId);
    const req: PreviewRequest = { params, projectId, base, fromPr, quick };
    const { e, info } = await lookup((at) => findEntry(catalog, { id, projectId, source }, at), source === undefined ? catalog.byCommit(id) : source === 'project', req, deps.preview);
    const { file } = e;
    return preview(services, e, info, req, deps, (message) => warnOnce(projectId ?? '', file, message));
  });
}
