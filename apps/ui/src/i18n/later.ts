// Chữ của một phần nạp sau (`src/locales/<lang>/later/<ns>.json`), để không nằm trong phần nạp lúc mở app. Phần đó tự import tệp của mọi
// ngôn ngữ rồi gọi `addLaterStrings` trước khi vẽ. Khoá cấp một không được trùng với tệp chính cùng namespace (scripts/i18n-check.ts).
import type { i18n as I18n } from 'i18next';
import type { Language } from './i18n.ts';

export function addLaterStrings(inst: I18n, ns: string, strings: Record<Language, object>): void {
  for (const [lng, texts] of Object.entries(strings)) inst.addResourceBundle(lng, ns, texts, true, false);
}
