// Cài đặt Jev cho engine-host (T-12-22, F12 R18, AC-12-17): đọc nhóm `decisions` mỗi lần (đổi Settings có hiệu lực ngay)
// để T-14-11 tạo `JevDecisionProvider` (profile, tên biến khoá, model ghim, timeout, trần lượt gọi), và che giá trị của
// biến khoá đang cấu hình trong gói chẩn đoán dù tên biến không có chữ KEY / TOKEN.
import { DEFAULT_DECISION_KEY_ENV, type DecisionsAppSettings } from '@aidev/contracts';
import { AIMLAPI } from '@aidev/decision-jev';
import type { KernelServices } from '@aidev/kernel';
import type { DiagnosticsOptions } from '@aidev/service-diagnostics';
import { createSettingsStore, decisionsSettings } from '@aidev/service-settings';

/** Hàm đọc nhóm `decisions` hiện tại (vắng = mặc định). Chỉ có tên biến khoá, không có giá trị khoá. */
export function decisionsSettingsReader(services: Pick<KernelServices, 'db' | 'events'>): () => DecisionsAppSettings {
  const store = createSettingsStore(services);
  return () => decisionsSettings(store.get());
}

/**
 * Biến khoá dùng thật. Chọn profile `aimlapi` mà chưa đổi tên biến thì `keyEnv` vẫn là mặc định của TypeSafe: dùng biến mặc
 * định của `aimlapi`, không gửi khoá TypeSafe sang host khác.
 */
export function jevKeyEnv(s: Pick<DecisionsAppSettings, 'profile' | 'keyEnv'>): string {
  return s.profile === 'aimlapi' && s.keyEnv === DEFAULT_DECISION_KEY_ENV ? AIMLAPI.envKey : s.keyEnv;
}

/** Thêm `decisions.keyEnv` (đọc lúc xuất) vào `secretEnvKeys` của gói chẩn đoán; giữ khoá env của provider agent. */
export function addDecisionKeyEnv(diagnostics: DiagnosticsOptions, read: () => DecisionsAppSettings): void {
  const base = Object.getOwnPropertyDescriptor(diagnostics, 'secretEnvKeys');
  const providerKeys = (): readonly string[] => (base?.get ? (base.get.call(diagnostics) as readonly string[]) : (base?.value as readonly string[] | undefined) ?? []);
  Object.defineProperty(diagnostics, 'secretEnvKeys', {
    configurable: true,
    enumerable: true,
    get: () => [...new Set([...providerKeys(), read().keyEnv, jevKeyEnv(read())])].sort(),
  });
}
