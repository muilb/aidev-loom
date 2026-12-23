// @aidev/service-workflow-catalog — nạp workflow built-in, `workflow.list / get / preview` (F02 R3, R6; 02 §3.9, §3.10; Q8).
// Nguồn `built-in` và `project` (T-05-02) do engine-host đọc YAML và đưa vào qua cổng (kernel không parse YAML — 01 §3.1).
import {
  ApiFailure, PREVIEW_NOTICE_LIMITS, agentSteps, apiError, effectiveDecisionsMode, evalWhen, isAgentStep, parseWhen, previewOnFail, requestMode,
  validateSessionInput,
  type AgentRef, type AgentResolution, type AgentStep, type ApiOutput, type ApiParsedInput, type AppSettings, type Budget, type Params,
  type PreviewBase, type PreviewStep, type PreviewWarning, type ProjectDecisionsSettings, type SessionBase, type TeamRestrict,
  type Workflow, type WorkflowStep, type WorkflowSummary,
} from '@aidev/contracts';
import { type KernelRouter, type ProviderRegistry, withPolicySteps } from '@aidev/kernel';
import {
  type AgentServices, loadProjectLayer, type ProjectAgentConfig, type ProjectAgentLayer, requireProviders, resolveRole, type ResolvedAgent,
  roleDefinition,
} from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';
import { checkPreviewPlugin, maxTurnsNotices, noticeText, onceWarner, staticNotices, workflowNeedsPlugin, type WorkflowPlugin } from './agent-step.ts';
import { type BuiltInCatalogDeps, type CatalogEntry, createWorkflowCatalog, isBaseRole, profileMismatch } from './catalog.ts';
import { createLayeredCatalog, type LayeredCatalog, type LayeredCatalogDeps, noConfigCommit } from './project-source.ts';

export * from './agent-step.ts';
export {
  canonicalJson, createWorkflowCatalog, loadCatalog, workflowHash,
  type CatalogEntry, type InvalidFile, type RejectedWorkflow, type SkipCause, type WorkflowCatalog, type WorkflowFile, type WorkflowSourcePort,
} from './catalog.ts';
export {
  createLayeredCatalog, mergeLayers, type CatalogView, type LayeredCatalog, type LayeredCatalogDeps, type ProjectWorkflowSource,
} from './project-source.ts';
export { WORKFLOW_STEP_TYPES } from './step-config.ts';
export { type CommandBlob, type PromptBlob, workflowContent, type WorkflowContent, type WorkflowPromptPort } from './trust-content.ts';

export interface WorkflowCatalogDeps extends BuiltInCatalogDeps, LayeredCatalogDeps {
  /** Danh mục dùng chung với `session.create` (engine-host, T-05-12); vắng → dựng từ `source`, `project`, `projectInSessions`. */
  catalog?: LayeredCatalog | undefined;
  /** Phần project của Xem trước Phase 2 (T-02-07); vắng → `base` / `teamRestrictions` null, không cảnh báo, Jev tắt. */
  preview?: PreviewPorts;
  /**
   * Cấu hình agent của project (T-12-20; engine-host `projectAgentConfig`, cùng port với resolver của `session.create`) →
   * Xem trước resolve theo tầng project (AC-02-06). Vắng = theo cài đặt app.
   */
  agents?: ProjectAgentConfig | undefined;
}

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
  trusted?(req: { projectId: string; entry: CatalogEntry; sha: string }): Promise<boolean>;
  /**
   * Lệnh của repo ở commit cấu hình (T-06-33): `sha` = base đã chọn, vắng = commit cấu hình mặc định; null = không đọc được commit.
   * Chỉ gọi khi workflow dùng `.claude/` hoặc CLAUDE.md.
   */
  plugin?(req: { projectId: string; sha?: string }): Promise<WorkflowPlugin | null>;
  /** Nội dung `prompt_file` của `entry`, để biết prompt gọi lệnh nào; null = không đọc được. `sha` như `plugin`. */
  promptText?(req: { projectId: string; sha?: string; entry: CatalogEntry; file: string }): Promise<string | null>;
  /** Cài đặt Jev của project (F14); vắng = chưa có Jev → `off` (T-14-11 nối cài đặt thật). */
  decisions?(projectId: string): ProjectDecisionsSettings;
}

/** `workspace` thực tế (02 §3.2): vắng → `worktree` nếu có bước ghi file, không thì `none`. */
export function workspaceOf(w: Workflow): 'worktree' | 'none' {
  return w.workspace ?? (agentSteps(w).some((s) => s.with.profile === 'workspace-write') ? 'worktree' : 'none');
}

/**
 * Quy tắc 8 (02 §3.8) đủ ngữ cảnh: vai trò gốc hoặc vai trò tuỳ chỉnh đã khai báo (app, hoặc `.aidev/roles.yaml` của
 * project), `base` hợp profile của bước. Trả `fieldErrors` (`steps.<i>.with.role`, `.agent`); rỗng = hợp lệ.
 */
export function workflowRoleIssues(w: Workflow, ctx: { settings: AppSettings; project?: ProjectAgentLayer | undefined; registry?: ProviderRegistry | undefined }): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    if (!isAgentStep(s)) return;
    const role = s.with.role;
    const base = isBaseRole(role) ? role : (roleDefinition(role, ctx.settings, ctx.project)?.base ?? null);
    const bad = base === null ? (ctx.project?.rejected?.includes(role) ? 'role_capability' : 'role_undeclared') : profileMismatch(s, base);
    if (bad) out[`steps.${i}.with.role`] = bad;
    // AC-06-11: chuỗi riêng của bước chỉ gồm provider không ghi được file (Codex) thì vai trò `implementer` không có ai làm.
    const chain = stepChain(s.with.agent);
    if (base === 'implementer' && chain?.every((a) => ctx.registry?.get(a.provider)?.manifest.capabilities.write === false)) out[`steps.${i}.with.agent`] = 'provider_cannot_write';
  });
  return out;
}

/** `workflowRoleIssues` có lỗi → `validation_failed` reason `workflow_invalid` (cùng dạng lỗi quy tắc 6 của lõi). */
export function assertWorkflowRoles(w: Workflow, ctx: Parameters<typeof workflowRoleIssues>[1]): void {
  const fieldErrors = workflowRoleIssues(w, ctx);
  if (Object.keys(fieldErrors).length === 0) return;
  throw new ApiFailure(apiError('validation_failed', 'Workflow dùng vai trò chưa khai báo, vai trò không hợp bước, hoặc agent không ghi được file cho implementer (02 §3.8 quy tắc 8)', {
    reason: 'workflow_invalid', fieldErrors,
  }));
}

export function summaryOf(e: CatalogEntry): WorkflowSummary {
  const w = e.workflow;
  return {
    id: w.id,
    title: w.title,
    description: w.description ?? null,
    source: e.source,
    stepCount: w.steps.length,
    input: { request: requestMode(w), ...(w.input?.label ? { label: w.input.label } : {}), ...(w.input?.help ? { help: w.input.help } : {}) },
    params: w.params ?? {},
    workspace: workspaceOf(w),
    overridden: e.overridden,
    effective: e.effective,
  };
}

/**
 * Budget của session mới (02 §14.2, Phase 1): chat → mặc định chat; workflow khác → trần app (mặc định workflow là Phase 2).
 * Giá trị workflow khai giữ nguyên kể cả khi vượt trần: Xem trước báo vượt trần, `session.create` từ chối (F02 R6b, AC-12-07).
 */
export function workflowBudget(w: Workflow, settings: AppSettings): Budget {
  const base = w.id === 'chat' ? settings.budget.chat : settings.budget.session;
  return {
    tokens: w.budget?.tokens ?? base.tokens,
    turns: w.budget?.turns ?? base.turns,
    minutes: w.budget?.minutes ?? base.minutes,
  };
}

/** `step.with.agent` → chuỗi `AgentRef` (chuỗi `provider/model`, một ref, hoặc mảng). */
export function stepChain(agent: AgentStep['with']['agent']): AgentRef[] | undefined {
  if (agent === undefined) return undefined;
  const one = (a: string | AgentRef): AgentRef => {
    if (typeof a !== 'string') return a;
    const [provider = '', model = ''] = a.split('/');
    return { provider, model };
  };
  return Array.isArray(agent) ? agent.map(one) : [one(agent)];
}

/**
 * Resolve agent cho mọi bước của workflow theo thứ tự 02 §7.2: bước base `implementer` (gồm vai trò tuỳ chỉnh có base đó)
 * trước để reviewer có giá trị so `diversity`, rồi các bước khác theo thứ tự khai báo. Dùng chung cho Xem trước và
 * `session.create` (AC-02-06); tầng project (T-12-20) qua `project`. Vai trò sai quy tắc 8 → `assertWorkflowRoles` ném.
 */
export async function resolveWorkflowAgents(
  w: Workflow,
  ctx: { registry: ProviderRegistry; settings: AppSettings; project?: ProjectAgentLayer | undefined },
): Promise<{ step: string; resolution: AgentResolution; agent: ResolvedAgent | null }[]> {
  assertWorkflowRoles(w, ctx);
  const steps = agentSteps(w);
  const baseOf = (role: string) => (isBaseRole(role) ? role : roleDefinition(role, ctx.settings, ctx.project)?.base);
  const isImpl = (s: AgentStep) => baseOf(s.with.role) === 'implementer';
  const order = [...steps.filter(isImpl), ...steps.filter((s) => !isImpl(s))];
  const { project, ...rest } = ctx;
  const implementers: ResolvedAgent[] = [];
  const byStep = new Map<string, { resolution: AgentResolution; agent: ResolvedAgent | null }>();
  for (const s of order) {
    const chain = stepChain(s.with.agent);
    const r = await resolveRole(s.with.role, { ...rest, ...(project ? { project } : {}), ...(chain ? { chain } : {}), implementers });
    if (!r) throw new Error(`workflow-catalog: vai trò ${s.with.role} đã qua quy tắc 8 mà không resolve được`);
    if (isImpl(s) && r.agent) implementers.push(r.agent);
    byStep.set(s.id, r);
  }
  return steps.map((s) => ({ step: s.id, ...(byStep.get(s.id) as { resolution: AgentResolution; agent: ResolvedAgent | null }) }));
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

interface PreviewRequest {
  params: Params;
  projectId?: string | undefined;
  base?: SessionBase | undefined;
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
  if (e.source !== 'project') return { workflow, trust: 'not_required' };
  const ok = projectId !== undefined && at !== undefined && (await ports.trusted?.({ projectId, entry: e, sha: at })) === true;
  return { workflow, trust: ok ? 'trusted' : 'untrusted' };
}

async function preview(
  services: AgentServices, e: CatalogEntry, info: PreviewProjectInfo, req: PreviewRequest, deps: Pick<WorkflowCatalogDeps, 'preview' | 'agents'>,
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
  const agents = await resolveWorkflowAgents(e.workflow, { registry, settings, project });
  // Lưu ý không chặn (T-06-33): hiện ở Xem trước và ghi log; nhãn `decide` đã ghi log lúc nạp. Có worktree mà chưa biết base
  // (chưa fetch lần nào) → chưa biết lệnh; `session.create` kiểm sau khi fetch.
  const commit = at === undefined ? {} : { sha: at };
  const files = projectId !== undefined && ports.promptText && (!workspace || info.base) ? new Set(agentSteps(e.workflow).flatMap((s) => s.with.prompt_file ?? [])) : [];
  const texts = new Map<string, string | null | undefined>();
  for (const file of files) texts.set(file, await ports.promptText?.({ projectId: projectId ?? '', ...commit, entry: e, file }));
  const textOf = (file: string) => texts.get(file) ?? undefined;
  const ask = projectId !== undefined && workflowNeedsPlugin(e.workflow, textOf) && (!workspace || info.base) ? ports.plugin : undefined;
  const cleaned = ask && projectId !== undefined ? checkPreviewPlugin(e.workflow, await ask({ projectId, ...commit }), textOf) : null;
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

/** Đăng ký `workflow.list / get / preview` (README §5). `deps.catalog` (hoặc `source`, `project`) do engine-host nối. */
export function registerWorkflowCatalogHandlers(router: KernelRouter, deps: WorkflowCatalogDeps = {}): void {
  const catalog = deps.catalog ?? createLayeredCatalog(createWorkflowCatalog(deps), deps);
  const services = router.services as AgentServices;
  const warnOnce = onceWarner(deps.onWarning);
  const checkProject = (projectId: string | undefined) => {
    if (projectId !== undefined && !services.db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(projectId)) {
      throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    }
  };
  router.handle('workflow.list', async ({ projectId, includeShadowed, base }) => {
    checkProject(projectId);
    const all = includeShadowed === true;
    const scope = all || catalog.projectInSessions ? projectId : undefined;
    const at = scope !== undefined && base ? await deps.preview?.baseSha?.(scope, base) : undefined;
    if (at === null) throw noConfigCommit();
    const { entries, skipped } = await catalog.view(scope, at);
    const items = entries.filter((e) => all || e.effective).slice(0, 500).map(summaryOf);
    // File bị bỏ qua chỉ cho màn Workflows (F05 R1, 02 §3.9b); hộp thoại Session mới không hiện.
    return all ? { items, skipped: [...skipped] } : { items };
  });
  // `source` vắng = dòng `session.create` sẽ chạy; có `source` = đúng dòng của nguồn đó, kể cả dòng bị che (F05 R1, R5).
  const entryOf = ({ id, projectId, source }: ApiParsedInput<'workflow.get'>, at?: string) =>
    source === undefined ? catalog.effective(id, { projectId, at }) : catalog.find(id, { source, projectId, at });
  router.handle('workflow.get', async (input) => {
    checkProject(input.projectId);
    const e = await entryOf(input);
    return { workflow: e.workflow, source: e.source, hash: e.hash };
  });
  router.handle('workflow.preview', async ({ id, projectId, source, params, base }) => {
    checkProject(projectId);
    const req: PreviewRequest = { params, projectId, base };
    const { e, info } = await lookup((at) => entryOf({ id, projectId, source }, at), source === undefined ? catalog.byCommit(id) : source === 'project', req, deps.preview);
    const { file } = e;
    return preview(services, e, info, req, deps, (message) => warnOnce(projectId ?? '', file, message));
  });
}
