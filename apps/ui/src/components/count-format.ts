// Dấu ngăn hàng nghìn của ô số (`CountInput`): VI `2.000.000`, JA `2,000,000`. Thuần.
import { intlLocale, isLanguage } from '../i18n/i18n.ts';

const format = (language: string) => new Intl.NumberFormat(intlLocale(isLanguage(language) ? language : 'vi'));

/** Chuỗi số liền → có dấu ngăn. Chuỗi khác (trống, sai dạng, quá lớn) giữ nguyên. */
export function groupDigits(raw: string, language: string): string {
  const n = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(n) ? format(language).format(n) : raw;
}

/** Số có dấu ngăn đúng chỗ, đúng dấu của ngôn ngữ → số liền. `1.5` hay `1,000` ở tiếng Việt giữ nguyên, không đoán. */
export function ungroupDigits(text: string, language: string): string {
  const separator = format(language).formatToParts(1000).find((p) => p.type === 'group')?.value ?? '';
  const [first = '', ...groups] = text.trim().split(separator);
  const grouped = groups.length > 0 && /^[1-9]\d{0,2}$/.test(first) && groups.every((g) => /^\d{3}$/.test(g));
  return grouped ? first + groups.join('') : text;
}
