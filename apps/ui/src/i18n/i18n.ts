// i18next theo namespace (T-12-11, 01 §8, NFR-10). Tệp: `src/locales/<lang>/<ns>.json`, namespace theo feature
// (`common`, `f16`, `f01`, …). Khoá chuỗi là tiếng Anh, viết đủ dạng `<ns>:<khoá>` hoặc khoá trần trong file có
// useTranslation với namespace (scripts/i18n-check.ts đọc theo quy ước này). Thêm namespace = thêm tệp JSON, không cần sửa file này (nạp ở bundled.ts).
import i18next, { type i18n as I18n, type Resource } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { bundledResources } from './bundled.ts';

export { buildResources } from './resources.ts';

export const LANGUAGES = ['vi', 'ja'] as const;
export type Language = (typeof LANGUAGES)[number];
export const FALLBACK_LANGUAGE: Language = 'vi';
export const DEFAULT_NS = 'common';

export function isLanguage(x: unknown): x is Language {
  return typeof x === 'string' && (LANGUAGES as readonly string[]).includes(x);
}

/**
 * F12 R13: mặc định theo ngôn ngữ Windows; khác Việt / Nhật → Tiếng Việt.
 * Engine giữ giá trị chuẩn (`settings.get`, T-12-03); hàm này chỉ dùng khi chưa có cài đặt (dev, test).
 */
export function pickLanguage(systemLanguage: string | undefined): Language {
  const base = (systemLanguage ?? '').toLowerCase().split(/[-_]/)[0];
  return isLanguage(base) ? base : FALLBACK_LANGUAGE;
}

/** Tạo một instance i18next độc lập (mỗi cửa sổ / mỗi test một instance), nạp đồng bộ. */
export function createI18n(lng: Language, resources: Resource = bundledResources): I18n {
  const inst = i18next.createInstance();
  void inst.use(initReactI18next).init({
    lng,
    resources,
    fallbackLng: FALLBACK_LANGUAGE,
    supportedLngs: [...LANGUAGES],
    ns: Object.keys(resources[FALLBACK_LANGUAGE] ?? {}),
    defaultNS: DEFAULT_NS,
    nsSeparator: ':',
    keySeparator: '.',
    returnNull: false,
    initAsync: false,
    // React đã escape; bật lại sẽ escape hai lần.
    interpolation: { escapeValue: false },
  });
  const syncLang = (l: string): void => {
    if (typeof document !== 'undefined') document.documentElement.lang = l;
  };
  syncLang(lng);
  inst.on('languageChanged', syncLang);
  return inst;
}

/** Đổi ngôn ngữ có hiệu lực ngay, không khởi động lại (F12 R13, AC-12-09). */
export async function setLanguage(inst: I18n, lng: Language): Promise<void> {
  await inst.changeLanguage(lng);
}

/** Locale BCP 47 cho Intl (ngày giờ, số theo locale — NFR-10). */
export function intlLocale(lng: Language): string {
  return lng === 'ja' ? 'ja-JP' : 'vi-VN';
}
