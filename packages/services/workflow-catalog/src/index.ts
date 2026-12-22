// @aidev/service-workflow-catalog — nạp workflow built-in, `workflow.list / get / preview` (F02 R3, R6; 02 §3.9, §3.10; Q8).
// Phase 1 chỉ có nguồn `built-in`, do engine-host đọc YAML và đưa vào qua cổng (kernel không parse YAML — 01 §3.1).
import { createHash } from 'node:crypto';
import {
  AGENT_ROLES, ApiFailure, PREVIEW_NOTICE_LIMITS, agentSteps, apiError, decideLabelWarnings, effectiveDecisionsMode, evalWhen, isAgentStep, parseWhen, previewOnFail, requestMode,
  validateSessionInput, WorkflowSchema,
  type AgentRef, type AgentResolution, type AgentRole, type AgentStep, type ApiOutput, type AppSettings, type Budget, type Params,
  type PreviewBase, type PreviewStep, type PreviewWarning, type ProjectDecisionsSettings, type SessionBase, type TeamRestrict,
  type Workflow, type WorkflowSource, type WorkflowStep, type WorkflowSummary,
} from '@aidev/contracts';
import { type KernelRouter, type ProviderRegistry, withPolicySteps } from '@aidev/kernel';
import {
  type AgentServices, loadProjectLayer, type ProjectAgentConfig, type ProjectAgentLayer, requireProviders, resolveRole, type ResolvedAgent,
  roleDefinition,
} from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';
import { checkPreviewPlugin, labelNotices, maxTurnsNotices, noticeText, onceWarner, workflowAgentIssues, workflowNeedsPlugin, type WorkflowPlugin } from './agent-step.ts';
import { labelWarningText, workflowDecideIssues } from './decide.ts';

export * from './agent-step.ts';
export { workflowDecideIssues } from './decide.ts';

/** Một file workflow đã parse (YAML → object) — engine-host đọc `<resources>/workflows/*.yaml`. */
export interface WorkflowFile {
  file: string;
  data: unknown;
}

export interface WorkflowSourcePort {
  builtIns(): readonly WorkflowFile[];
}

export interface WorkflowCatalogDeps {
  /** Vắng = engine chưa nối nguồn workflow → `workflow.*` trả `unsupported` reason `not_configured`. */
  source?: WorkflowSourcePort;
  /** File bị bỏ qua (schema sai, trùng id) — để log; không ném. */
  onInvalid?: (file: string, reason: string) => void;
  /** File vẫn dùng được nhưng có chỗ đáng ngờ (nhãn `decide` viết sai trong `when`, F14 R17) — để log. */
  onWarning?: (file: string, message: string) => void;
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
 * cấu hình (= base đã chọn khi có workspace, 02 §3.9).
 */
export interface PreviewPorts {
  project?(req: { projectId: string; workspace: boolean; base?: SessionBase }): Promise<PreviewProjectInfo>;
  /**
   * Lệnh của repo ở commit cấu hình (T-06-33): `sha` = base đã chọn, vắng = commit cấu hình mặc định; null = không đọc được commit.
   * Chỉ gọi khi workflow dùng `.claude/` hoặc CLAUDE.md.
   */
  plugin?(req: { projectId: string; sha?: string }): Promise<WorkflowPlugin | null>;
  /** Cài đặt Jev của project (F14); vắng = chưa có Jev → `off` (T-14-11 nối cài đặt thật). */
  decisions?(projectId: string): ProjectDecisionsSettings;
}

export interface CatalogEntry {
  workflow: Workflow;
  source: 'built-in';
  /** SHA-256 hex của JSON chuẩn hoá (khoá sắp xếp). */
  hash: string;
  file: string;
}

/** JSON chuẩn hoá: khoá object sắp theo thứ tự, mảng giữ thứ tự — hash không phụ thuộc thứ tự khoá trong YAML. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function workflowHash(w: Workflow): string {
  return createHash('sha256').update(canonicalJson(w), 'utf8').digest('hex');
}

/** `workspace` thực tế (02 §3.2): vắng → `worktree` nếu có bước ghi file, không thì `none`. */
export function workspaceOf(w: Workflow): 'worktree' | 'none' {
  return w.workspace ?? (agentSteps(w).some((s) => s.with.profile === 'workspace-write') ? 'worktree' : 'none');
}

const isBaseRole = (id: string): id is AgentRole => (AGENT_ROLES as readonly string[]).includes(id);

/** Vai trò gốc phải hợp với profile của bước (02 §3.8 quy tắc 8); null = hợp. */
function profileMismatch(step: AgentStep, base: AgentRole): 'role_needs_implementer' | 'role_needs_assistant' | null {
  if (step.with.profile === 'workspace-write' && base !== 'implementer') return 'role_needs_implementer';
  if (step.with.profile === 'chat' && base !== 'assistant') return 'role_needs_assistant';
  return null;
}

/**
 * Quy tắc 8 lúc nạp: vai trò gốc phải hợp profile. Vai trò tuỳ chỉnh chỉ biết đã khai báo hay chưa (và `base` của nó) khi có
 * cài đặt app / project → kiểm ở `workflowRoleIssues` lúc Xem trước và `session.create` (T-12-20).
 */
function roleProblem(step: AgentStep): string | null {
  const role = step.with.role;
  const bad = isBaseRole(role) ? profileMismatch(step, role) : null;
  return bad ? `bước ${step.id}: ${step.with.profile} không dùng được vai trò ${role} (${bad})` : null;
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
    const bad = base === null ? 'role_undeclared' : profileMismatch(s, base);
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

/** Workflow đọc được `id` nhưng sai quy tắc biết được từ file (bước `decide`, bước `agent`): Xem trước / `session.create` chỉ đúng chỗ (AC-14-09). */
export interface RejectedWorkflow {
  id: string;
  fieldErrors: Record<string, string>;
}

/** Nạp và kiểm built-in; file hỏng / trùng id bị bỏ qua (không làm hỏng cả danh mục). */
export function loadCatalog(
  files: readonly WorkflowFile[], onInvalid: (file: string, reason: string, rejected?: RejectedWorkflow) => void = () => {},
  onWarning: (file: string, message: string) => void = () => {},
): Map<string, CatalogEntry> {
  const out = new Map<string, CatalogEntry>();
  for (const f of files) {
    const parsed = WorkflowSchema.safeParse(f.data);
    if (!parsed.success) {
      onInvalid(f.file, parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 500));
      continue;
    }
    const w = parsed.data;
    const problem = agentSteps(w).map(roleProblem).find((p) => p !== null);
    if (problem) {
      onInvalid(f.file, problem);
      continue;
    }
    const fieldErrors = { ...workflowDecideIssues(w), ...workflowAgentIssues(w) };
    if (Object.keys(fieldErrors).length > 0) {
      onInvalid(f.file, Object.entries(fieldErrors).map(([at, m]) => `${at}: ${m}`).join('; ').slice(0, 500), { id: w.id, fieldErrors });
      continue;
    }
    if (out.has(w.id)) {
      onInvalid(f.file, `trùng id ${w.id}`);
      continue;
    }
    for (const x of decideLabelWarnings(w.steps)) onWarning(f.file, labelWarningText(x));
    out.set(w.id, { workflow: w, source: 'built-in', hash: workflowHash(w), file: f.file });
  }
  return out;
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
    // Phase 1 chỉ có nguồn built-in nên không có dòng trùng id; gộp nguồn project là việc của F05 (T-05-02).
    overridden: false,
    effective: true,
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

const notConfigured = () => new ApiFailure(apiError('unsupported', 'Engine chưa nối nguồn workflow', { reason: 'not_configured' }));
const notFound = (id: string) => new ApiFailure(apiError('not_found', `Không có workflow ${id}`, { reason: 'workflow_not_found' }));

const invalidWorkflow = ({ id, fieldErrors }: RejectedWorkflow) =>
  new ApiFailure(apiError('validation_failed', `Workflow ${id} không hợp lệ (02 §3.8): ${Object.keys(fieldErrors).slice(0, 5).join(', ')}`, { reason: 'workflow_invalid', fieldErrors }));

export interface WorkflowCatalog {
  list(): CatalogEntry[];
  /** Không có → `not_found`; có file mà bước `decide` / `agent` sai → `validation_failed` / `workflow_invalid` kèm `fieldErrors`. */
  get(id: string): CatalogEntry;
}

/** Danh mục nạp một lần lúc khởi động (built-in không đổi trong lúc chạy). */
export function createWorkflowCatalog(deps: WorkflowCatalogDeps = {}): WorkflowCatalog {
  let cache: Map<string, CatalogEntry> | null = null;
  const rejected = new Map<string, RejectedWorkflow>();
  const entries = () => {
    if (!deps.source) throw notConfigured();
    cache ??= loadCatalog(deps.source.builtIns(), (file, reason, bad) => {
      if (bad) rejected.set(bad.id, bad);
      deps.onInvalid?.(file, reason);
    }, deps.onWarning);
    return cache;
  };
  return {
    list: () => [...entries().values()],
    get(id) {
      const e = entries().get(id);
      if (e) return e;
      const bad = rejected.get(id);
      throw bad ? invalidWorkflow(bad) : notFound(id);
    },
  };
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

async function preview(
  services: AgentServices, e: CatalogEntry, req: PreviewRequest, deps: Pick<WorkflowCatalogDeps, 'preview' | 'agents'>, warn: (message: string) => void,
): Promise<ApiOutput<'workflow.preview'>> {
  const { preview: ports = {}, agents: agentConfig } = deps;
  const settings = createSettingsStore(services).get();
  const { projectId } = req;
  const project = projectId !== undefined && agentConfig ? await loadProjectLayer(agentConfig, settings, projectId) : undefined;
  const workspace = workspaceOf(e.workflow) === 'worktree';
  const info: PreviewProjectInfo = projectId !== undefined && ports.project
    ? await ports.project({ projectId, workspace, ...(workspace && req.base ? { base: req.base } : {}) })
    : { base: null, warnings: [], teamRestrictions: null };
  const jev = projectId !== undefined && ports.decisions ? ports.decisions(projectId) : null;
  const registry = requireProviders(services);
  const agents = await resolveWorkflowAgents(e.workflow, { registry, settings, project });
  // Lưu ý không chặn (T-06-33): hiện ở Xem trước và ghi log; nhãn `decide` đã ghi log lúc nạp. Có worktree mà chưa biết base
  // (chưa fetch lần nào) → chưa biết lệnh; `session.create` kiểm sau khi fetch.
  const ask = projectId !== undefined && workflowNeedsPlugin(e.workflow) && (!workspace || info.base) ? ports.plugin : undefined;
  const cleaned = ask && projectId !== undefined ? checkPreviewPlugin(e.workflow, await ask({ projectId, ...(info.base ? { sha: info.base.sha } : {}) })) : null;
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
    notices: [...logged, ...labelNotices(e.workflow)].slice(0, PREVIEW_NOTICE_LIMITS.notices),
    teamRestrictions: info.teamRestrictions,
  };
}

/** Đăng ký `workflow.list / get / preview` (README §5). `deps.source` do engine-host nối. */
export function registerWorkflowCatalogHandlers(router: KernelRouter, deps: WorkflowCatalogDeps = {}): void {
  const catalog = createWorkflowCatalog(deps);
  const services = router.services as AgentServices;
  const warnOnce = onceWarner(deps.onWarning);
  const checkProject = (projectId: string | undefined) => {
    if (projectId !== undefined && !services.db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(projectId)) {
      throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    }
  };
  router.handle('workflow.list', ({ projectId }) => {
    checkProject(projectId);
    return { items: catalog.list().slice(0, 500).map(summaryOf) };
  });
  // `source` vắng = dòng có hiệu lực; có `source` mà dòng có hiệu lực thuộc nguồn khác → không có (chưa có dòng bị che).
  const entryOf = (id: string, source: WorkflowSource | undefined) => {
    const e = catalog.get(id);
    if (source !== undefined && e.source !== source) throw notFound(id);
    return e;
  };
  router.handle('workflow.get', ({ id, projectId, source }) => {
    checkProject(projectId);
    const e = entryOf(id, source);
    return { workflow: e.workflow, source: e.source, hash: e.hash };
  });
  router.handle('workflow.preview', ({ id, projectId, source, params, base }) => {
    checkProject(projectId);
    const e = entryOf(id, source);
    return preview(services, e, { params, projectId, base }, deps, (message) => warnOnce(projectId ?? '', e.file, message));
  });
}
