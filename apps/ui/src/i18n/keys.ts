/**
 * Đánh dấu một khoá i18n khai báo ngoài lời gọi `t()` (ví dụ nhãn trong `screens/registry.ts`) để
 * `scripts/i18n-check.ts` thấy và kiểm khoá có đủ ở `vi` / `ja`. Trả nguyên khoá.
 */
export function tKey<const K extends string>(key: K): K {
  return key;
}
