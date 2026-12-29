// Che secret lần hai, trước khi lưu (F17 R30): app đã che trước khi gửi, trạm không dựa vào việc đó.
import { redactSecrets } from '@aidev/contracts';

/** Che mọi chuỗi trong dữ liệu JSON app gửi, ở bất kỳ độ sâu nào. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map(redactDeep) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, redactDeep(v)])) as T;
}
