// @aidev/service-workflow-catalog — nạp workflow built-in, `workflow.list / get` (F02 R3; 02 §3.9, §3.10; Q8).
// Nguồn `built-in` và `project` (T-05-02) do engine-host đọc YAML và đưa vào qua cổng (kernel không parse YAML — 01 §3.1).
import {
  ApiFailure, agentSteps, apiError, isAgentStep, requestMode, reviewerKey, stepRoleUses, WORKFLOW_LIST_MAX,
  type AgentResolution, type AgentStep, type ApiParsedInput, type AppSettings, type Budget, type SessionBase, type Workflow, type WorkflowSummary,
} from '@aidev/contracts';
import { type KernelRouter, type ProviderRegistry, prWorkflowRule, reviewSteps } from '@aidev/kernel';
import { type ProjectAgentLayer, readModelsAhead, type ResolveContext, resolveRole, type ResolvedAgent, roleDefinition } from '@aidev/service-agents';
import { stepChain } from './agent-step.ts';
import { type BuiltInCatalogDeps, type CatalogEntry, createWorkflowCatalog, isBaseRole, roleMismatch } from './catalog.ts';
import { createLayeredCatalog, type LayeredCatalog, type LayeredCatalogDeps, noConfigCommit, overLimitSkips, SKIPPED_LIMITS } from './project-source.ts';

export * from './agent-step.ts';
export {
  canonicalJson, checkWorkflow, clean, createWorkflowCatalog, loadCatalog, workflowHash,
  type CatalogEntry, type InvalidFile, type RejectedWorkflow, type SkipCause, type WorkflowCatalog, type WorkflowCheck, type WorkflowFile, type WorkflowProblem, type WorkflowSourcePort,
} from './catalog.ts';
export {
  createLayeredCatalog, mergeLayers, overLimitSkips, promptUsers, SKIPPED_LIMITS, type CatalogView, type LayeredCatalog, type LayeredCatalogDeps, type ProjectWorkflowSource, type SourceFiles, type UserWorkflowSource,
} from './project-source.ts';
export { WORKFLOW_STEP_TYPES } from '@aidev/contracts';
export { type CommandBlob, type PromptBlob, userTrustFiles, workflowContent, type WorkflowContent, type WorkflowPromptPort } from './trust-content.ts';

export interface WorkflowCatalogDeps extends BuiltInCatalogDeps, LayeredCatalogDeps {
  /** Danh mục dùng chung với `session.create` (engine-host, T-05-12); vắng → dựng từ `source`, `project`, `projectInSessions`. */
  catalog?: LayeredCatalog | undefined;
  /** Commit của base người chọn ở máy này (không fetch); null = chưa có ở máy. */
  baseSha?: ((projectId: string, base: SessionBase) => Promise<string | null>) | undefined;
}

/** `workspace` thực tế (02 §3.2): vắng → `worktree` nếu có bước ghi file, không thì `none`. */
export function workspaceOf(w: Workflow): 'worktree' | 'none' {
  return w.workspace ?? (agentSteps(w).some((s) => s.with.profile === 'workspace-write') ? 'worktree' : 'none');
}

/**
 * Quy tắc 8 (02 §3.8) đủ ngữ cảnh: vai trò gốc hoặc vai trò tuỳ chỉnh đã khai báo (app, hoặc `.aidev/roles.yaml` của
 * project), `base` hợp với bước. Trả `fieldErrors` (`steps.<i>.with.role`, `.agent`, `.reviewers.<j>.role`); rỗng = hợp lệ.
 */
export function workflowRoleIssues(w: Workflow, ctx: { settings: AppSettings; project?: ProjectAgentLayer | undefined; registry?: ProviderRegistry | undefined }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { step: s, role, at } of stepRoleUses(w)) {
    const base = isBaseRole(role) ? role : (roleDefinition(role, ctx.settings, ctx.project)?.base ?? null);
    const bad = base === null ? (ctx.project?.rejected?.includes(role) ? 'role_capability' : 'role_undeclared') : roleMismatch(s, base);
    if (bad) out[at] = bad;
    if (!isAgentStep(s)) continue;
    // AC-06-11: chuỗi riêng của bước chỉ gồm provider không ghi được file (Codex) thì vai trò `implementer` không có ai làm.
    const chain = stepChain(s.with.agent);
    if (base === 'implementer' && chain?.every((a) => ctx.registry?.get(a.provider)?.manifest.capabilities.write === false)) out[at.replace(/role$/, 'agent')] = 'provider_cannot_write';
  }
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
    fromPr: prWorkflowRule(w),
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

/**
 * Resolve agent cho mọi bước của workflow theo thứ tự 02 §7.2: bước base `implementer` (gồm vai trò tuỳ chỉnh có base đó)
 * trước để reviewer có giá trị so `diversity`, rồi các bước khác theo thứ tự khai báo, sau cùng là từng reviewer của bước `review`
 * (F07 R5; `resolution.reviewer`), khác cả reviewer đứng trước trong cùng bước. Dùng chung cho Xem trước và
 * `session.create` (AC-02-06); tầng project (T-12-20) qua `project`. Vai trò sai quy tắc 8 → `assertWorkflowRoles` ném.
 */
export async function resolveWorkflowAgents(
  w: Workflow,
  ctx: { registry: ProviderRegistry; settings: AppSettings; project?: ProjectAgentLayer | undefined; fromPr?: boolean },
): Promise<{ step: string; resolution: AgentResolution; agent: ResolvedAgent | null }[]> {
  assertWorkflowRoles(w, ctx);
  const steps = agentSteps(w);
  const baseOf = (role: string) => (isBaseRole(role) ? role : roleDefinition(role, ctx.settings, ctx.project)?.base);
  const isImpl = (s: AgentStep) => baseOf(s.with.role) === 'implementer';
  const order = [...steps.filter(isImpl), ...steps.filter((s) => !isImpl(s))];
  const { project, ...rest } = ctx;
  const implementers: ResolvedAgent[] = [];
  const reviewed = reviewSteps(w);
  const uses = [...steps.map((s) => s.with), ...reviewed.flatMap((s) => s.reviewers)];
  readModelsAhead(uses.map(({ role, agent }) => ({ role, chain: stepChain(agent) })), { ...rest, ...(project ? { project } : {}) });
  const byStep = new Map<string, { resolution: AgentResolution; agent: ResolvedAgent | null }>();
  // Vai trò đã qua quy tắc 8 nên luôn có định nghĩa.
  const resolve = async (role: string, agent: AgentStep['with']['agent'], more: Pick<ResolveContext, 'peers' | 'diversity'> = {}) => {
    const chain = stepChain(agent);
    const r = await resolveRole(role, { ...rest, ...(project ? { project } : {}), ...(chain ? { chain } : {}), implementers, ...more });
    if (!r) throw new Error(`workflow-catalog: vai trò ${role} đã qua quy tắc 8 mà không resolve được`);
    return r;
  };
  for (const s of order) {
    const r = await resolve(s.with.role, s.with.agent);
    if (isImpl(s) && r.agent) implementers.push(r.agent);
    byStep.set(s.id, r);
  }
  const reviews: { step: string; resolution: AgentResolution; agent: ResolvedAgent | null }[] = [];
  for (const { stepId, reviewers, diversity } of reviewed) {
    const peers: ResolvedAgent[] = [];
    for (const [i, { role, agent }] of reviewers.entries()) {
      const r = await resolve(role, agent, { peers, ...(diversity ? { diversity } : {}) });
      if (r.agent) peers.push(r.agent);
      reviews.push({ step: stepId, agent: r.agent, resolution: { ...r.resolution, reviewer: reviewerKey(stepId, i) } });
    }
  }
  return [...steps.map((s) => ({ step: s.id, ...(byStep.get(s.id) as { resolution: AgentResolution; agent: ResolvedAgent | null }) })), ...reviews];
}

/** `projectId` lạ → `not_found`; vắng → không kiểm. */
export function checkProject({ db }: Pick<KernelRouter['services'], 'db'>, projectId: string | undefined): void {
  if (projectId !== undefined && !db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(projectId)) {
    throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  }
}

/** `source` vắng = dòng `session.create` sẽ chạy; có `source` = đúng dòng của nguồn đó, kể cả dòng bị che (F05 R1, R5). */
export function findEntry(catalog: LayeredCatalog, { id, projectId, source }: ApiParsedInput<'workflow.get'>, at?: string): Promise<CatalogEntry> {
  return source === undefined ? catalog.effective(id, { projectId, at }) : catalog.find(id, { source, projectId, at });
}

/** Đăng ký `workflow.list / get` (README §5). `deps.catalog` (hoặc `source`, `project`) do engine-host nối; Xem trước ở `workflow-library`. */
export function registerWorkflowCatalogHandlers(router: KernelRouter, deps: WorkflowCatalogDeps = {}): void {
  const catalog = deps.catalog ?? createLayeredCatalog(createWorkflowCatalog(deps), deps);
  router.handle('workflow.list', async ({ projectId, includeShadowed, base }) => {
    checkProject(router.services, projectId);
    const all = includeShadowed === true;
    const scope = all || catalog.projectInSessions ? projectId : undefined;
    const at = scope !== undefined && base ? await deps.baseSha?.(scope, base) : undefined;
    if (at === null) throw noConfigCommit();
    const { entries, skipped } = await catalog.view(scope, at, !all);
    const rows = entries.filter((e) => all || e.effective);
    const items = rows.slice(0, WORKFLOW_LIST_MAX).map(summaryOf);
    // File bị bỏ qua chỉ cho màn Workflows (F05 R1, 02 §3.9b); hộp thoại Session mới không hiện.
    if (!all) return { items };
    const cut = rows.slice(WORKFLOW_LIST_MAX).flatMap((e) => overLimitSkips([e.file]).map((s) => ({ ...s, ...(e.source === 'user' ? { source: e.source } : {}) })));
    return { items, skipped: [...skipped, ...cut].slice(0, SKIPPED_LIMITS.items) };
  });
  router.handle('workflow.get', async (input) => {
    checkProject(router.services, input.projectId);
    const e = await findEntry(catalog, input);
    return { workflow: e.workflow, source: e.source, hash: e.hash };
  });
}
