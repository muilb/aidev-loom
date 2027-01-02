// Chữ theo hệ điều hành (T-16-83, ADR-049, NFR-10). Trong tệp ngôn ngữ, khoá `x` là câu gốc (Windows, và câu dùng chung), `x_linux` đặt ngay
// cạnh là câu thay cho nó trên Linux. Chọn ở đúng một chỗ này, lúc nạp chữ, nên màn hình gọi khoá `x` như cũ và không cần biết hệ điều hành.
import type { ResourceLanguage } from 'i18next';

export type SystemName = 'windows' | 'linux';

const LINUX_SUFFIX = '_linux';

/** Hệ điều hành do main ghi ở địa chỉ trang (`?system=linux`). Không có (Windows, dev trong trình duyệt, test) hoặc giá trị lạ → câu gốc. */
export function pageSystem(): SystemName {
  return new URLSearchParams(globalThis.location?.search).get('system') === 'linux' ? 'linux' : 'windows';
}

/** Chữ của một ngôn ngữ cho `system`; khoá `_linux` không còn trong kết quả. Không sửa `strings`. */
export function stringsFor(strings: ResourceLanguage, system: SystemName): ResourceLanguage {
  const pick = (node: unknown): unknown => {
    if (typeof node !== 'object' || node === null) return node;
    const all = Object.entries(node);
    const own = all.filter(([k]) => !k.endsWith(LINUX_SUFFIX)).map(([k, v]) => [k, pick(v)]);
    const linux = system === 'linux' ? all.filter(([k]) => k.endsWith(LINUX_SUFFIX)).map(([k, v]) => [k.slice(0, -LINUX_SUFFIX.length), v]) : [];
    return Object.fromEntries([...own, ...linux]);
  };
  return pick(strings) as ResourceLanguage;
}
