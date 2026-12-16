// @aidev/service-workflow-catalog — nạp workflow built-in, `workflow.list / get / preview` (F02 R3, R6; 02 §3.9, §3.10; Q8).
// Phase 1 chỉ có nguồn `built-in`, do engine-host đọc YAML và đưa vào qua cổng (kernel không parse YAML — 01 §3.1).
import { createHash } from 'node:crypto';
import {
  AGENT_ROLES, ApiFailure, agentSteps, apiError, previewOnFail, requestMode, WorkflowSchema,
  type AgentRef, type AgentResolution, type AgentRole, type AgentStep, type ApiOutput, type AppSettings, type Budget,
  type Workflow, type WorkflowSource, type WorkflowSummary,
} from '@aidev/contracts';
import type { KernelRouter, ProviderRegistry } from '@aidev/kernel';
import { type AgentServices, requireProviders, resolveAgent, type ResolvedAgent } from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';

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

/** Quy tắc 8 (02 §3.8), tập Phase 1: vai trò phải là vai trò gốc và hợp với profile của bước. */
function roleProblem(step: AgentStep): string | null {
  const role = step.with.role;
  if (!(AGENT_ROLES as readonly string[]).includes(role)) return `bước ${step.id}: vai trò ${role} chưa khai báo`;
  if (step.with.profile === 'workspace-write' && role !== 'implementer') return `bước ${step.id}: workspace-write cần implementer`;
  if (step.with.profile === 'chat' && role !== 'assistant') return `bước ${step.id}: chat cần assistant`;
  return null;
}

/** Nạp và kiểm built-in; file hỏng / trùng id bị bỏ qua (không làm hỏng cả danh mục). */
export function loadCatalog(files: readonly WorkflowFile[], onInvalid: (file: string, reason: string) => void = () => {}): Map<string, CatalogEntry> {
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
    if (out.has(w.id)) {
      onInvalid(f.file, `trùng id ${w.id}`);
      continue;
    }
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
 * Budget của session mới (02 §14.2, Phase 1): chat → mặc định chat; workflow khác → trần app (mặc định workflow là Phase 2);
 * `workflow.budget` chỉ hạ xuống, không vượt trần.
 */
export function workflowBudget(w: Workflow, settings: AppSettings): Budget {
  const cap = settings.budget.session;
  const base: Budget = w.id === 'chat' ? { ...settings.budget.chat } : { ...cap };
  return {
    tokens: Math.min(w.budget?.tokens ?? base.tokens, cap.tokens),
    turns: Math.min(w.budget?.turns ?? base.turns, cap.turns),
    minutes: w.budget?.minutes !== undefined ? Math.min(w.budget.minutes, cap.minutes ?? w.budget.minutes) : base.minutes,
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
 * Resolve agent cho mọi bước của workflow theo thứ tự 02 §7.2: bước base `implementer` trước (để reviewer có giá trị
 * so `diversity`), rồi các bước khác theo thứ tự khai báo. Dùng chung cho Xem trước và `session.create` (AC-02-06).
 */
export async function resolveWorkflowAgents(
  w: Workflow,
  ctx: { registry: ProviderRegistry; settings: AppSettings },
): Promise<{ step: string; resolution: AgentResolution; agent: ResolvedAgent | null }[]> {
  const steps = agentSteps(w);
  const order = [...steps.filter((s) => s.with.role === 'implementer'), ...steps.filter((s) => s.with.role !== 'implementer')];
  const implementers: ResolvedAgent[] = [];
  const byStep = new Map<string, { resolution: AgentResolution; agent: ResolvedAgent | null }>();
  for (const s of order) {
    const chain = stepChain(s.with.agent);
    const r = await resolveAgent(s.with.role as AgentRole, { ...ctx, ...(chain ? { chain } : {}), implementers });
    if (s.with.role === 'implementer' && r.agent) implementers.push(r.agent);
    byStep.set(s.id, r);
  }
  return steps.map((s) => ({ step: s.id, ...(byStep.get(s.id) as { resolution: AgentResolution; agent: ResolvedAgent | null }) }));
}

const notConfigured = () => new ApiFailure(apiError('unsupported', 'Engine chưa nối nguồn workflow', { reason: 'not_configured' }));
const notFound = (id: string) => new ApiFailure(apiError('not_found', `Không có workflow ${id}`, { reason: 'workflow_not_found' }));

export interface WorkflowCatalog {
  list(): CatalogEntry[];
  get(id: string): CatalogEntry;
}

/** Danh mục nạp một lần lúc khởi động (built-in không đổi trong lúc chạy). */
export function createWorkflowCatalog(deps: WorkflowCatalogDeps = {}): WorkflowCatalog {
  let cache: Map<string, CatalogEntry> | null = null;
  const entries = () => {
    if (!deps.source) throw notConfigured();
    cache ??= loadCatalog(deps.source.builtIns(), deps.onInvalid);
    return cache;
  };
  return {
    list: () => [...entries().values()],
    get(id) {
      const e = entries().get(id);
      if (!e) throw notFound(id);
      return e;
    },
  };
}

async function preview(services: AgentServices, e: CatalogEntry): Promise<ApiOutput<'workflow.preview'>> {
  const settings = createSettingsStore(services).get();
  const agents = await resolveWorkflowAgents(e.workflow, { registry: requireProviders(services), settings });
  // Một vai trò dùng ở nhiều bước có cùng kết quả khi không ghi đè `agent` — gộp để hiện một dòng.
  const seen = new Set<string>();
  const roles = agents.map((a) => a.resolution).filter((r) => {
    const key = JSON.stringify(r);
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return {
    steps: e.workflow.steps.map((s) => ({ id: s.id, uses: s.uses, skipped: false, auto: false, when: s.when ?? null, onFail: previewOnFail(s.on_fail) })),
    agents: roles,
    budget: workflowBudget(e.workflow, settings),
    budgetCap: { ...settings.budget.session },
    isolationLevel: 'A',
    decisions: 'off',
    // Base (commit cấu hình), cảnh báo `.aidev/` và ràng buộc nhóm qua `PreviewPorts` — T-02-07; chat không có workspace.
    base: null,
    warnings: [],
    teamRestrictions: null,
  };
}

/** Đăng ký `workflow.list / get / preview` (README §5). `deps.source` do engine-host nối. */
export function registerWorkflowCatalogHandlers(router: KernelRouter, deps: WorkflowCatalogDeps = {}): void {
  const catalog = createWorkflowCatalog(deps);
  const services = router.services as AgentServices;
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
  router.handle('workflow.preview', ({ id, projectId, source }) => {
    checkProject(projectId);
    return preview(services, entryOf(id, source));
  });
}
