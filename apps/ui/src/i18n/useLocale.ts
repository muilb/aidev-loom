import { useTranslation } from 'react-i18next';
import { FALLBACK_LANGUAGE, intlLocale, isLanguage } from './i18n.ts';

/** Locale cho số, ngày, danh sách theo ngôn ngữ đang chọn. */
export function useLocale(): string {
  const { i18n } = useTranslation();
  return intlLocale(isLanguage(i18n.language) ? i18n.language : FALLBACK_LANGUAGE);
}
