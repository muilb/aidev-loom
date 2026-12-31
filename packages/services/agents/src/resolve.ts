// `resolveAgent(role, ctx)` (02 §7.2, 01 §3.3): một hàm duy nhất, dùng chung cho `agents.resolve`, Xem trước (F02) và
// `session.create` (luồng A) — nên kết quả luôn giống snapshot (AC-12-08, AC-02-06).
// Phase 2 phần F12 (T-12-20): tầng project ghi đè, vai trò tuỳ chỉnh (chuỗi rỗng → chuỗi của base), `team_restricted`.
// `readScope` theo project (T-06-49) và `allowUnscopedProviders` (T-06-32): luật ở `scopeRefusal` của lõi, dùng chung với lượt agent.
import {
  AGENT_ROLES, DEFAULT_ROLE_ASSIGNMENTS, type AgentChoice, type AgentRef, type AgentResolution, type AgentRole, type AppSettings, type ModelInfo,
  type ProviderManifest, type ResolveSkipReason, type RoleAssignment, type RoleDefinition,
} from '@aidev/contracts';
import { type CapabilityRejection, diversityConflict, type ProviderRegistry, prSourceRefusal, runsUnscoped, sameAgent, scopeRefusal } from '@aidev/kernel';

/** Cấu hình agent của project đã đọc cho một lần resolve (`loadProjectLayer` của `project.ts`). */
export interface ProjectAgentLayer {
  overrides: Partial<Record<string, RoleAssignment>>;
  /** Vai trò của project đã đối chiếu với cấp app (mục đổi `base` đã bị bỏ, AC-12-21). */
  roles: readonly RoleDefinition[];
  /** Id vai trò bị bỏ vì chuỗi có provider không ghi được file (AC-06-11): không dùng được, kể cả khi app có vai trò cùng id. */
  rejected?: readonly string[];
  /** Như `rejected`, vì mục của project khai file hướng dẫn mà sai (F12 R6d): chạy bằng vai trò cùng id của app thì thiếu hướng dẫn. */
  badInstructions?: readonly string[];
  /** Cả `.aidev/roles.yaml` không đọc được: không vai trò tuỳ chỉnh nào dùng được, kể cả của app, vì có thể thiếu hướng dẫn mà không ai biết (R6d). */
  rolesUnreadable?: true;
  restrictProviders: readonly string[] | null;
  /** Phạm vi đọc hiệu lực (project ghi đè > app, siết theo ràng buộc nhóm). */
  readScope: AppSettings['security']['readScope'];
  /** `allowUnscopedProviders` của project sau ràng buộc nhóm (F12 R16); vắng = không. */
  allowUnscoped?: boolean;
}

/** Chuỗi mặc định built-in (01 §3.3) — nay ở contracts để UI / engine dùng chung (`settings.get` `agentDefaults`). */
export { DEFAULT_ROLE_ASSIGNMENTS };

/** Thứ tự resolve: implementer trước để reviewer có giá trị so `diversity` (02 §7.2). */
export const RESOLVE_ORDER: readonly AgentRole[] = ['implementer', 'reviewer', 'planner', 'assistant'];

/** Phần của agent đã chọn mà `diversity` so. */
export interface ImplementerAgent extends AgentChoice {
  family: string;
}

/** Agent đã chọn cho một vai trò. */
export interface ResolvedAgent extends ImplementerAgent {
  effort?: AgentRef['effort'];
  /** Chạy ở `worktree` mà không ép được phạm vi đọc, nhờ `allowUnscopedProviders` (AC-06-18). */
  unscoped?: true;
}

export interface ResolveContext {
  registry: ProviderRegistry;
  settings: AppSettings;
  /** `step.with.agent` — thay cả chuỗi (02 §7.2). */
  chain?: readonly AgentRef[];
  /** Agent đã resolve của các vai trò base `implementer` trong cùng session (cho `diversity`). */
  implementers?: readonly ImplementerAgent[];
  /** Agent của các reviewer đứng trước trong cùng bước `review`: luôn phải khác model, ở mọi mức `diversity`; cùng `family` thì được (F07 R5). */
  peers?: readonly ImplementerAgent[];
  /** Mức ghi trong bước `review`, thay mức của vai trò. */
  diversity?: RoleAssignment['diversity'];
  /** Tầng project (T-12-20); vắng = không có project. */
  project?: ProjectAgentLayer;
  /** Session bắt đầu từ một PR (F10 R20). */
  fromPr?: boolean;
}

export interface ResolveResult {
  resolution: AgentResolution;
  agent: ResolvedAgent | null;
  /** `onUnavailable` hiệu lực (theo base nếu vai trò không tự khai, 02 §7.2) cho dự phòng lúc chạy. */
  onUnavailable: 'fail' | 'next';
  /** `diversity` hiệu lực; chỉ vai trò base `reviewer`. */
  diversity?: RoleAssignment['diversity'];
}

/** Phân giải `RoleAssignment` của vai trò gốc theo tầng: (project) > app settings > built-in (step đè chuỗi riêng). */
export function roleAssignment(role: AgentRole, settings: AppSettings, project?: ProjectAgentLayer): RoleAssignment {
  return project?.overrides[role] ?? settings.agents.roles[role] ?? DEFAULT_ROLE_ASSIGNMENTS[role];
}

const isBase = (id: string): id is AgentRole => (AGENT_ROLES as readonly string[]).includes(id);

/** File vai trò của project không cho dùng vai trò tuỳ chỉnh này, kể cả khi app có vai trò cùng id; null = không cấm. */
export function roleRefusal(id: string, project: ProjectAgentLayer | undefined): 'roles_file_invalid' | 'role_instructions_invalid' | 'role_capability' | null {
  if (project?.rolesUnreadable) return 'roles_file_invalid';
  if (project?.badInstructions?.includes(id)) return 'role_instructions_invalid';
  return project?.rejected?.includes(id) ? 'role_capability' : null;
}

/** Định nghĩa vai trò tuỳ chỉnh: project ghi đè app (01 §3.3); không có, hoặc bản của project bị từ chối → null. */
export function roleDefinition(id: string, settings: AppSettings, project?: ProjectAgentLayer): RoleDefinition | null {
  if (roleRefusal(id, project) !== null) return null;
  return project?.roles.find((r) => r.id === id) ?? settings.agents.customRoles?.find((r) => r.id === id) ?? null;
}

/** Vai trò gốc của `role`: chính nó, hoặc `base` của vai trò tuỳ chỉnh; chưa khai báo → null. */
export function roleBase(role: string, settings: AppSettings, project?: ProjectAgentLayer): AgentRole | null {
  return isBase(role) ? role : (roleDefinition(role, settings, project)?.base ?? null);
}

interface Effective {
  base: AgentRole;
  chain: readonly AgentRef[];
  diversity: RoleAssignment['diversity'];
  onUnavailable: 'fail' | 'next';
}

/**
 * Chuỗi / `diversity` / `onUnavailable` hiệu lực (02 §7.2): vai trò tuỳ chỉnh có ghi đè của project hoặc `chain` riêng thì
 * dùng như tầng "settings theo role", không có thì đi tiếp xuống chuỗi của `base`; thuộc tính vắng lấy theo `base`.
 */
function effective(role: string, ctx: ResolveContext): Effective | null {
  const def = isBase(role) ? null : roleDefinition(role, ctx.settings, ctx.project);
  const base = roleBase(role, ctx.settings, ctx.project);
  if (!base) return null;
  const baseA = roleAssignment(base, ctx.settings, ctx.project);
  const own = def ? ctx.project?.overrides[role] : undefined;
  const chain = ctx.chain ?? own?.chain ?? def?.chain ?? baseA.chain;
  return {
    base,
    chain,
    diversity: ctx.diversity ?? own?.diversity ?? def?.diversity ?? baseA.diversity,
    onUnavailable: own?.onUnavailable ?? def?.onUnavailable ?? baseA.onUnavailable ?? 'fail',
  };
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

function diversityViolation(mode: NonNullable<RoleAssignment['diversity']>, model: ModelInfo, provider: string, implementers: readonly ImplementerAgent[]): Skip | null {
  for (const impl of implementers) {
    if (diversityConflict(mode, { provider, family: model.family }, impl)) return { reason: 'diversity', detail: `cùng ${mode} với ${impl.provider}/${impl.model}` };
  }
  return null;
}

/** Chi tiết cho dev: chưa đăng nhập hay đăng nhập hết hiệu lực, kèm lệnh đăng nhập. Không chép `auth.detail` (có thể lẫn khoá, AC-12-06). */
function notLoggedIn({ id, auth: { loginCommand } }: ProviderManifest, state: 'missing' | 'invalid'): Skip {
  const what = state === 'invalid' ? 'đăng nhập không còn hợp lệ' : 'chưa đăng nhập';
  return { reason: 'not_logged_in', detail: `${id} ${what}${loginCommand ? `, chạy: ${loginCommand}` : ''}` };
}

/** Kiểm một mục của chuỗi theo năng lực của `base`; null = dùng được. */
async function checkEntry(base: AgentRole, ref: AgentRef, ctx: ResolveContext, diversity: RoleAssignment['diversity']): Promise<Skip | { model: ModelInfo; unscoped: boolean }> {
  const allowed = ctx.project?.restrictProviders;
  if (allowed && !allowed.includes(ref.provider)) return { reason: 'team_restricted', detail: `ràng buộc nhóm chỉ cho ${allowed.join(', ')}` };
  const provider = ctx.registry.get(ref.provider);
  if (!provider) return { reason: 'unknown_provider', detail: `chưa có provider ${ref.provider}` };
  // Xét trước đăng nhập: lý do này đăng nhập rồi vẫn còn.
  const closed = ctx.fromPr ? prSourceRefusal(provider.manifest) : null;
  if (closed) return { reason: 'pr_source', detail: closed };
  let auth: Awaited<ReturnType<typeof provider.authStatus>>;
  try {
    auth = await provider.authStatus();
  } catch {
    auth = { state: 'unknown' };
  }
  // `unknown` không chặn: kiểm không tốn token nên có lúc không biết chắc (PoC D-60); lỗi thật sẽ ra `auth` lúc chạy.
  if (auth.state === 'missing' || auth.state === 'invalid') return notLoggedIn(provider.manifest, auth.state);
  const cap = await ctx.registry.check(base, ref);
  if (!cap.ok) return { reason: CAPABILITY_TO_SKIP[cap.reason], detail: cap.detail };
  // Không project → theo app, không có cờ mở (F12 R16: cờ theo project).
  const scope: Pick<ProjectAgentLayer, 'readScope' | 'allowUnscoped'> = ctx.project ?? { readScope: ctx.settings.security.readScope };
  const refused = scopeRefusal(scope, cap.provider);
  if (refused) return { reason: 'read_scope', detail: refused };
  if (base === 'reviewer') {
    const v = diversityViolation(diversity ?? 'model', cap.model, ref.provider, ctx.implementers ?? []);
    if (v) return v;
    if (ctx.peers?.some((p) => sameAgent(p, { provider: ref.provider, model: cap.model.id }))) {
      return { reason: 'diversity', detail: `${ref.provider}/${cap.model.id} đã dùng cho reviewer khác trong cùng bước` };
    }
  }
  return { model: cap.model, unscoped: runsUnscoped(scope, cap.provider) };
}

const choice = (r: AgentRef): AgentChoice => ({ provider: r.provider, model: r.model });

/**
 * Duyệt chuỗi, lấy mục đầu tiên thoả mọi điều kiện (02 §7.2). Vai trò gốc hoặc vai trò tuỳ chỉnh (cấp app / project);
 * vai trò chưa khai báo → null.
 */
export async function resolveRole(role: string, ctx: ResolveContext): Promise<ResolveResult | null> {
  const eff = effective(role, ctx);
  if (!eff) return null;
  const chain = eff.chain.slice(0, 20);
  const skipped: AgentResolution['skipped'] = [];
  const fallback = { onUnavailable: eff.onUnavailable, ...(eff.base === 'reviewer' && eff.diversity ? { diversity: eff.diversity } : {}) };
  for (let i = 0; i < chain.length; i++) {
    const ref = chain[i] as AgentRef;
    const r = await checkEntry(eff.base, ref, ctx, eff.diversity);
    if ('model' in r) {
      const agent: ResolvedAgent = { provider: ref.provider, model: r.model.id, family: r.model.family, ...(ref.effort ? { effort: ref.effort } : {}), ...(r.unscoped ? { unscoped: true } : {}) };
      return {
        agent, ...fallback,
        resolution: {
          role, base: eff.base, selected: { provider: agent.provider, model: agent.model }, skipped, remaining: chain.slice(i + 1).map(choice),
          // Nhãn cảnh báo (AC-06-18): chỉ mục được chọn mang cờ, mục dự phòng không.
          ...(r.unscoped ? { unscoped: true as const } : {}),
        },
      };
    }
    skipped.push({ ref: choice(ref), reason: r.reason, ...(r.detail ? { detail: r.detail.slice(0, 500) } : {}) });
  }
  return { agent: null, ...fallback, resolution: { role, base: eff.base, selected: null, skipped, remaining: [] } };
}

/** `resolveRole` cho vai trò gốc (luôn có định nghĩa). */
export async function resolveAgent(role: AgentRole, ctx: ResolveContext): Promise<ResolveResult> {
  return (await resolveRole(role, ctx)) as ResolveResult;
}

/**
 * Bắt đầu đọc danh sách model của mọi provider mà các vai trò này có thể dùng, cùng lúc và không chờ (T-16-66). App mới cài chưa có bản nhớ
 * nào, nên không làm trước thì vòng resolve đọc xong provider này mới tới provider kia. Bỏ qua provider bị ràng buộc nhóm chặn hay chưa đăng nhập.
 */
export function readModelsAhead(roles: readonly { role: string; chain?: readonly AgentRef[] | undefined }[], ctx: Pick<ResolveContext, 'registry' | 'settings' | 'project'>): void {
  const { registry, project } = ctx;
  const chains = roles.flatMap(({ role, chain }) => (chain ?? effective(role, ctx)?.chain ?? []).slice(0, 20));
  for (const id of new Set(chains.map((r) => r.provider))) {
    if (project?.restrictProviders && !project.restrictProviders.includes(id)) continue;
    // Lỗi để vòng resolve tự gặp và báo.
    void registry.get(id)?.authStatus().then(({ state }) => void (state === 'ok' || state === 'unknown' ? registry.modelList(id) : undefined)).catch(() => {});
  }
}

/** Vai trò tuỳ chỉnh đang có (app, project ghi đè cùng id), thứ tự khai báo. */
function customRoleIds(settings: AppSettings, project?: ProjectAgentLayer): string[] {
  return [...new Set([...(settings.agents.customRoles ?? []), ...(project?.roles ?? [])].map((r) => r.id))];
}

/**
 * Resolve mọi vai trò gốc theo thứ tự 02 §7.2, rồi các vai trò tuỳ chỉnh (`agents.resolve`); vai trò gốc theo thứ tự
 * `AGENT_ROLES`. `diversity` so với agent của `implementer`.
 */
export async function resolveAllRoles(ctx: Omit<ResolveContext, 'chain' | 'implementers'>): Promise<AgentResolution[]> {
  const out = new Map<string, AgentResolution>();
  const implementers: ResolvedAgent[] = [];
  const order = [...RESOLVE_ORDER, ...customRoleIds(ctx.settings, ctx.project)];
  readModelsAhead(order.map((role) => ({ role })), ctx);
  for (const role of order) {
    const r = await resolveRole(role, { ...ctx, implementers });
    if (!r) continue;
    if (role === 'implementer' && r.agent) implementers.push(r.agent);
    out.set(role, r.resolution);
  }
  return [...AGENT_ROLES, ...customRoleIds(ctx.settings, ctx.project)].flatMap((r) => out.get(r) ?? []).slice(0, 100);
}
