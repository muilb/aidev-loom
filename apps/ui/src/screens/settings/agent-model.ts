// Logic thuần của Settings › Agent (F12 R5, R6; 01 §3.3): lọc provider / model theo năng lực vai trò, trạng thái từng dòng.
import { ROLE_REQUIREMENTS, type AgentRef, type AgentRole, type ProviderStatus } from '@aidev/contracts';

/**
 * AC-12-10: vai trò cần ghi (implementer) chỉ nhận provider `write: true`; provider phải khai báo hỗ trợ vai trò.
 * `allowed`: provider nhóm cho dùng (`restrict.providers`, F12 R2c); vắng = không ràng buộc.
 */
export function eligibleProviders(role: AgentRole, providers: readonly ProviderStatus[], allowed?: readonly string[]): ProviderStatus[] {
  const req = ROLE_REQUIREMENTS[role];
  return providers.filter((p) => p.manifest.roles.includes(role) && (!req.providerWrite || p.manifest.capabilities.write) && (!allowed || allowed.includes(p.manifest.id)));
}

/** Reviewer chỉ model có `structuredOutput` (F12 R6). */
export function eligibleModels(role: AgentRole, provider: ProviderStatus | undefined): ProviderStatus['models'] {
  if (!provider) return [];
  const req = ROLE_REQUIREMENTS[role];
  return provider.models.filter((m) => !req.structuredOutput || m.capabilities.structuredOutput);
}

/** Biểu tượng trạng thái một dòng (R6): dùng được / chưa đăng nhập / model không có / provider không có / nhóm không cho dùng. */
export type RowStatus = 'ok' | 'not_logged_in' | 'model_not_found' | 'unknown_provider' | 'team_restricted';

export function rowStatus(ref: Pick<AgentRef, 'provider' | 'model'>, providers: readonly ProviderStatus[], allowed?: readonly string[]): RowStatus {
  if (allowed && !allowed.includes(ref.provider)) return 'team_restricted';
  const p = providers.find((x) => x.manifest.id === ref.provider);
  if (!p) return 'unknown_provider';
  if (p.auth.state !== 'ok') return 'not_logged_in';
  // Danh sách model lỗi → không kết luận được "không có"; model nhập tay được, kiểm bằng "Kiểm tra model".
  if (p.models.length > 0 && !p.models.some((m) => m.id === ref.model || m.alias === ref.model)) return 'model_not_found';
  return 'ok';
}

/** Đổi chỗ hai dòng (nút ↑ / ↓ thay cho kéo-thả, dùng được bằng bàn phím — NFR-09). */
export function move<T>(rows: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}
