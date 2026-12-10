// `resolveAgent(role, ctx)` Phase 1 (02 §7.2, 01 §3.3): một hàm duy nhất, dùng chung cho `agents.resolve`, Xem trước
// (F02) và `session.create` (luồng A) — nên kết quả luôn giống snapshot (AC-12-08, AC-02-06).
// Phase 1 chưa có: vai trò tuỳ chỉnh, ghi đè theo project, `team_restricted`, `allowUnscopedProviders` (Phase 2).
import {
  AGENT_ROLES, type AgentChoice, type AgentRef, type AgentResolution, type AgentRole, type AppSettings, type ModelInfo,
  type ResolveSkipReason, type RoleAssignment,
} from '@aidev/contracts';
import type { CapabilityRejection, ProviderRegistry } from '../provider-registry.ts';

/**
 * Chuỗi mặc định built-in (01 §3.3). "codex/(model mặc định của Codex)" ghi là alias `default`
 * (spec chưa nêu id; provider-codex cần trả alias này trong `listModels()`).
 */
export const DEFAULT_ROLE_ASSIGNMENTS: Readonly<Record<AgentRole, RoleAssignment>> = {
  implementer: { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }] },
  reviewer: {
    chain: [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }],
    diversity: 'model',
  },
  planner: { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'default' }, { provider: 'claude', model: 'sonnet' }] },
  assistant: { chain: [{ provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'default' }] },
};

/** Thứ tự resolve: implementer trước để reviewer có giá trị so `diversity` (02 §7.2). */
export const RESOLVE_ORDER: readonly AgentRole[] = ['implementer', 'reviewer', 'planner', 'assistant'];

/** Agent đã chọn kèm `family` để so `diversity`. */
export interface ResolvedAgent extends AgentChoice {
  family: string;
  effort?: AgentRef['effort'];
}

export interface ResolveContext {
  registry: ProviderRegistry;
  settings: AppSettings;
  /** `step.with.agent` — thay cả chuỗi (02 §7.2). */
  chain?: readonly AgentRef[];
  /** Agent đã resolve của các vai trò base `implementer` trong cùng session (cho `diversity`). */
  implementers?: readonly ResolvedAgent[];
}

export interface ResolveResult {
  resolution: AgentResolution;
  agent: ResolvedAgent | null;
}

/** Phân giải `RoleAssignment` theo tầng: step > (project: Phase 2) > app settings > built-in. */
export function roleAssignment(role: AgentRole, settings: AppSettings): RoleAssignment {
  return settings.agents.roles[role] ?? DEFAULT_ROLE_ASSIGNMENTS[role];
}

const CAPABILITY_TO_SKIP: Record<CapabilityRejection, ResolveSkipReason> = {
  unknown_provider: 'unknown_provider',
  role_not_supported: 'role_not_supported',
  provider_capability: 'provider_capability',
  model_not_found: 'model_not_found',
  model_capability: 'model_capability',
  effort_unsupported: 'model_capability',
};

type Skip = { reason: ResolveSkipReason; detail?: string };

function diversityViolation(mode: RoleAssignment['diversity'], model: ModelInfo, provider: string, implementers: readonly ResolvedAgent[]): Skip | null {
  for (const impl of implementers) {
    if (mode === 'provider' && impl.provider === provider) return { reason: 'diversity', detail: `cùng provider với ${impl.provider}/${impl.model}` };
    if (mode === 'model' && impl.family === model.family) return { reason: 'diversity', detail: `cùng model với ${impl.provider}/${impl.model}` };
  }
  return null;
}

/** Kiểm một mục của chuỗi; null = dùng được. */
async function checkEntry(role: AgentRole, ref: AgentRef, ctx: ResolveContext, diversity: RoleAssignment['diversity']): Promise<Skip | { model: ModelInfo }> {
  const provider = ctx.registry.get(ref.provider);
  if (!provider) return { reason: 'unknown_provider', detail: `chưa có provider ${ref.provider}` };
  let auth: Awaited<ReturnType<typeof provider.authStatus>>;
  try {
    auth = await provider.authStatus();
  } catch {
    auth = { state: 'unknown' };
  }
  // `unknown` không chặn: kiểm không tốn token nên có lúc không biết chắc (PoC D-60); lỗi thật sẽ ra `auth` lúc chạy.
  if (auth.state === 'missing' || auth.state === 'invalid') return { reason: 'not_logged_in' };
  const cap = await ctx.registry.check(role, ref);
  if (!cap.ok) return { reason: CAPABILITY_TO_SKIP[cap.reason], detail: cap.detail };
  if (ctx.settings.security.readScope === 'worktree' && cap.provider.capabilities.readScope === 'none') {
    return { reason: 'read_scope', detail: `${ref.provider} không ép được phạm vi đọc` };
  }
  if (role === 'reviewer') {
    const v = diversityViolation(diversity ?? 'model', cap.model, ref.provider, ctx.implementers ?? []);
    if (v) return v;
  }
  return { model: cap.model };
}

const choice = (r: AgentRef): AgentChoice => ({ provider: r.provider, model: r.model });

/** Duyệt chuỗi, lấy mục đầu tiên thoả mọi điều kiện (02 §7.2). */
export async function resolveAgent(role: AgentRole, ctx: ResolveContext): Promise<ResolveResult> {
  const assignment = roleAssignment(role, ctx.settings);
  const chain = (ctx.chain ?? assignment.chain).slice(0, 20);
  const skipped: AgentResolution['skipped'] = [];
  for (let i = 0; i < chain.length; i++) {
    const ref = chain[i] as AgentRef;
    const r = await checkEntry(role, ref, ctx, assignment.diversity);
    if ('model' in r) {
      const agent: ResolvedAgent = { provider: ref.provider, model: r.model.id, family: r.model.family, ...(ref.effort ? { effort: ref.effort } : {}) };
      return {
        agent,
        resolution: { role, base: role, selected: { provider: agent.provider, model: agent.model }, skipped, remaining: chain.slice(i + 1).map(choice) },
      };
    }
    skipped.push({ ref: choice(ref), reason: r.reason, ...(r.detail ? { detail: r.detail.slice(0, 500) } : {}) });
  }
  return { agent: null, resolution: { role, base: role, selected: null, skipped, remaining: [] } };
}

/** Resolve mọi vai trò gốc theo thứ tự 02 §7.2; trả theo thứ tự `AGENT_ROLES`. */
export async function resolveAllRoles(ctx: Omit<ResolveContext, 'chain' | 'implementers'>): Promise<AgentResolution[]> {
  const out = new Map<AgentRole, AgentResolution>();
  const implementers: ResolvedAgent[] = [];
  for (const role of RESOLVE_ORDER) {
    const r = await resolveAgent(role, { ...ctx, implementers });
    if (role === 'implementer' && r.agent) implementers.push(r.agent);
    out.set(role, r.resolution);
  }
  return AGENT_ROLES.map((r) => out.get(r) as AgentResolution);
}
