// Logic thuần của Settings › Agent (F12 R5, R6; 01 §3.3): lọc provider / model theo năng lực vai trò, trạng thái từng dòng.
import { ROLE_REQUIREMENTS, type AgentRef, type AgentRole, type AppSettings, type ProviderStatus, type RoleAssignment } from '@aidev/contracts';
import { hashKey } from '@tanstack/react-query';
import { tKey } from '../../i18n/keys.ts';

export type ReadScope = AppSettings['security']['readScope'];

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

/**
 * Biểu tượng trạng thái một dòng (R6): dùng được / chưa đăng nhập / không rõ đăng nhập / model không có / provider không có /
 * nhóm không cho dùng / bị chặn bởi `readScope`. Cùng thứ tự kiểm với resolve của engine (`checkEntry`, 02 §7.2).
 */
export type RowStatus = 'ok' | 'auth_unknown' | 'not_logged_in' | 'model_not_found' | 'unknown_provider' | 'team_restricted' | 'read_scope';

/** Trạng thái mà resolve vẫn có thể chọn dòng: đăng nhập `unknown` không chặn (kiểm không tốn token nên có lúc không biết chắc, PoC D-60). */
export const USABLE_STATUSES: ReadonlySet<RowStatus> = new Set(['ok', 'auth_unknown']);

/** Provider không ép được phạm vi đọc (`capabilities.readScope: 'none'`) bị chặn khi chỉ cho đọc trong worktree (02 §7.3, luật `scopeRefusal`). */
export const scopeBlocks = (p: ProviderStatus, readScope: ReadScope | undefined): boolean => readScope === 'worktree' && p.manifest.capabilities.readScope !== 'enforced';

/** `readScope`: phạm vi đọc đang áp (Settings: `security.readScope` cấp app, không có cờ mở theo project F12 R16). */
export function rowStatus(ref: Pick<AgentRef, 'provider' | 'model'>, providers: readonly ProviderStatus[], allowed?: readonly string[], readScope?: ReadScope): RowStatus {
  if (allowed && !allowed.includes(ref.provider)) return 'team_restricted';
  const p = providers.find((x) => x.manifest.id === ref.provider);
  if (!p) return 'unknown_provider';
  if (p.auth.state === 'missing' || p.auth.state === 'invalid') return 'not_logged_in';
  // Danh sách model lỗi → không kết luận được "không có"; model nhập tay được, kiểm bằng "Kiểm tra model".
  if (p.models.length > 0 && !p.models.some((m) => m.id === ref.model || m.alias === ref.model)) return 'model_not_found';
  if (scopeBlocks(p, readScope)) return 'read_scope';
  return p.auth.state === 'ok' ? 'ok' : 'auth_unknown';
}

/** Cảnh báo ngay của một chuỗi (AC-12-19, phía Settings): rỗng, hoặc không mục nào dùng được; null = có mục dùng được. */
export function chainProblem(rows: readonly Pick<AgentRef, 'provider' | 'model'>[], providers: readonly ProviderStatus[], allowed?: readonly string[], readScope?: ReadScope): 'empty' | 'unusable' | null {
  if (rows.length === 0) return 'empty';
  return rows.some((r) => USABLE_STATUSES.has(rowStatus(r, providers, allowed, readScope))) ? null : 'unusable';
}

/** Đổi chỗ hai dòng (nút ↑ / ↓ thay cho kéo-thả, dùng được bằng bàn phím — NFR-09). */
export function move<T>(rows: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/**
 * Phần gửi khi lưu chuỗi của vai trò gốc (AC-12-40, AC-12-45). `null` xoá phần đã sửa: khi vừa điền lại mặc định, hoặc tự sửa về đúng
 * chuỗi mặc định. Tự sửa mà vai trò có tuỳ chọn riêng (R6b) thì vẫn lưu chuỗi, để không âm thầm mất tuỳ chọn.
 */
export function assignmentToSave(chain: AgentRef[] | null, current: RoleAssignment | undefined, defaults: readonly AgentRef[]): RoleAssignment | null {
  const { chain: _saved, ...options } = current ?? {};
  if (chain === null || (Object.keys(options).length === 0 && hashKey(chain) === hashKey(defaults))) return null;
  return { ...options, chain };
}

/** Lời nhắc khi danh sách model đang hiện chưa chắc đúng (F12 R6): đang đọc, đang đọc lại, hay đọc lại bị lỗi. */
export function modelsHint(p: ProviderStatus | undefined): string | undefined {
  const old = (p?.models.length ?? 0) > 0;
  if (p?.modelsPending) return old ? tKey('f12:agentSettings.modelsRereading') : tKey('f12:agentSettings.modelsReading');
  return old && p?.modelsError ? tKey('f12:agentSettings.modelsNotReread') : undefined;
}
