// Danh sách provider + model chọn được cho chat (F04 R6): theo kết quả resolve của vai trò `assistant` (02 §7.2)
// cộng model của các provider nhận vai trò này. Mục không dùng được vẫn hiện, khoá, kèm lý do (UI không tự đoán:
// lý do lấy từ `skipped` của resolve, trạng thái đăng nhập của `providers.status`, ràng buộc nhóm và phạm vi đọc của
// project; engine vẫn quyết lúc `chat.setAgent`, lý do engine trả về đè lên lý do tính trước).
import { type AgentChoice, type AgentResolution, type AppSettings, CONFIG_FILES, configFileOf, type ProjectConfigOutput, type ProjectSettingsV2, type ProviderStatus, type ResolveSkipReason } from '@aidev/contracts';

export interface AgentOption extends AgentChoice {
  /** null = chọn được. */
  disabledReason: ResolveSkipReason | null;
}

const same = (a: AgentChoice, b: AgentChoice) => a.provider === b.provider && a.model === b.model;

/** Resolve của chat: vai trò gốc `assistant` (ưu tiên vai trò tên `assistant`). */
export function chatResolution(roles: readonly AgentResolution[]): AgentResolution | undefined {
  return roles.find((r) => r.role === 'assistant') ?? roles.find((r) => r.base === 'assistant');
}

/** Điều kiện của project tính được ở UI trước khi chọn; trường vắng / `undefined` = chưa biết, không khoá theo nó. */
export interface ChatLimits {
  /** `restrict.providers` của ràng buộc nhóm (null = không giới hạn). */
  providers?: readonly string[] | null;
  /** Provider không ép được phạm vi đọc (`readScope: 'none'`) có chạy được không. */
  unscopedOk?: boolean;
}

/**
 * Cùng luật với engine (`createProjectReadScope` → `teamReadScope` → `scopeRefusal`, T-06-32, T-06-49): project ghi đè
 * phạm vi của app; ràng buộc nhóm chỉ siết, không đọc được `project.yaml` → chặt nhất. Chat không project → theo app.
 * Session chỉ bị siết thêm so với lúc tạo nên engine vẫn có thể từ chối; khi đó lý do engine trả về hiện ở mục đó.
 */
export function chatLimits(
  hasProject: boolean,
  app: AppSettings['security']['readScope'] | undefined,
  project: ProjectSettingsV2 | undefined,
  config: ProjectConfigOutput | undefined,
): ChatLimits {
  if (!hasProject) return app === undefined ? {} : { providers: null, unscopedOk: app === 'unrestricted' };
  const providers = config ? (config.teamConstraints.restrict.providers ?? null) : undefined;
  const out: ChatLimits = providers === undefined ? {} : { providers };
  if (!project) return out;
  const scope = project.readScope ?? app;
  if (scope === 'worktree' && !project.allowUnscopedProviders) return { ...out, unscopedOk: false };
  // Chưa biết app, hoặc engine chưa điền `problems` → chưa đủ để kết luận.
  if (scope === undefined || !config?.problems) return out;
  const unreadable = config.problems.some((p) => configFileOf(p.file) === CONFIG_FILES.project);
  const restrict = unreadable ? { minReadScope: 'worktree', allowUnscopedProviders: false } : config.teamConstraints.restrict;
  const open = (restrict.minReadScope ? 'worktree' : scope) === 'unrestricted';
  return { ...out, unscopedOk: open || (project.allowUnscopedProviders && restrict.allowUnscopedProviders !== false) };
}

/** Lý do tính trước cho mọi model của một provider; theo thứ tự engine kiểm (02 §7.2). */
function providerReason(p: ProviderStatus, limits: ChatLimits): ResolveSkipReason | null {
  if (limits.providers && !limits.providers.includes(p.manifest.id)) return 'team_restricted';
  if (p.auth.state !== 'ok') return 'not_logged_in';
  if (p.manifest.capabilities.readScope === 'none' && limits.unscopedOk === false) return 'read_scope';
  return null;
}

/** Provider dùng được cho chat đang đọc danh sách model lần đầu: ô chọn còn thiếu mục. */
export const readingModels = (providers: readonly ProviderStatus[]) =>
  providers.some((p) => p.modelsPending && p.auth.state !== 'missing' && p.manifest.roles.includes('assistant'));

export function agentOptions(
  resolution: AgentResolution | undefined,
  providers: readonly ProviderStatus[],
  current: AgentChoice | null,
  limits: ChatLimits = {},
  refused: readonly { ref: AgentChoice; reason: ResolveSkipReason }[] = [],
): AgentOption[] {
  const out: AgentOption[] = [];
  const add = (c: AgentChoice, reason: ResolveSkipReason | null) => {
    const existing = out.find((o) => same(o, c));
    if (!existing) out.push({ provider: c.provider, model: c.model, disabledReason: reason });
    else if (reason !== null && existing.disabledReason === null) existing.disabledReason = reason;
  };
  if (resolution?.selected) add(resolution.selected, null);
  for (const r of resolution?.remaining ?? []) add(r, null);
  for (const p of providers) {
    if (!p.manifest.roles.includes('assistant')) continue;
    const reason = providerReason(p, limits);
    for (const m of p.models) add({ provider: p.manifest.id, model: m.alias ?? m.id }, reason);
  }
  // Lý do của resolve thắng (ví dụ `team_restricted` dù đã đăng nhập).
  for (const s of resolution?.skipped ?? []) add(s.ref, s.reason);
  if (current && !out.some((o) => same(o, current))) out.unshift({ ...current, disabledReason: null });
  // Engine vừa từ chối mục này (`chat.setAgent` → `agentErrors`): lý do của engine là cuối cùng.
  for (const r of refused) {
    const o = out.find((x) => same(x, r.ref));
    if (o) o.disabledReason = r.reason;
  }
  return out;
}

export const optionValue = (c: AgentChoice) => `${c.provider}/${c.model}`;
