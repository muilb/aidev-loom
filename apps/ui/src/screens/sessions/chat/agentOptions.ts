// Danh sách provider + model chọn được cho chat (F04 R6): theo kết quả resolve của vai trò `assistant` (02 §7.2)
// cộng model của các provider nhận vai trò này. Mục không dùng được vẫn hiện, khoá, kèm lý do (UI không tự đoán:
// lý do lấy từ `skipped` của resolve hoặc trạng thái đăng nhập của `providers.status`).
import type { AgentChoice, AgentResolution, ProviderStatus, ResolveSkipReason } from '@aidev/contracts';

export interface AgentOption extends AgentChoice {
  /** null = chọn được. */
  disabledReason: ResolveSkipReason | null;
}

const same = (a: AgentChoice, b: AgentChoice) => a.provider === b.provider && a.model === b.model;

/** Resolve của chat: vai trò gốc `assistant` (ưu tiên vai trò tên `assistant`). */
export function chatResolution(roles: readonly AgentResolution[]): AgentResolution | undefined {
  return roles.find((r) => r.role === 'assistant') ?? roles.find((r) => r.base === 'assistant');
}

export function agentOptions(resolution: AgentResolution | undefined, providers: readonly ProviderStatus[], current: AgentChoice | null): AgentOption[] {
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
    const reason: ResolveSkipReason | null = p.auth.state === 'ok' ? null : 'not_logged_in';
    for (const m of p.models) add({ provider: p.manifest.id, model: m.alias ?? m.id }, reason);
  }
  // Lý do của resolve thắng (ví dụ `team_restricted` dù đã đăng nhập).
  for (const s of resolution?.skipped ?? []) add(s.ref, s.reason);
  if (current && !out.some((o) => same(o, current))) out.unshift({ ...current, disabledReason: null });
  return out;
}

export const optionValue = (c: AgentChoice) => `${c.provider}/${c.model}`;
