// Dấu ngăn hàng nghìn của ô số (`CountInput`): VI `2.000.000`, JA `2,000,000`. Thuần.
import { intlLocale, isLanguage } from '../i18n/i18n.ts';

const format = (language: string) => new Intl.NumberFormat(intlLocale(isLanguage(language) ? language : 'vi'));

/** Chuỗi số liền → có dấu ngăn. Chuỗi khác (trống, sai dạng, có 0 ở đầu, quá lớn) giữ nguyên để ô hiện đúng thứ form đang giữ. */
export function groupDigits(raw: string, language: string): string {
  const n = Number(raw);
  return /^(0|[1-9]\d*)$/.test(raw) && Number.isSafeInteger(n) ? format(language).format(n) : raw;
}

/**
 * Số có dấu ngăn đúng chỗ, đúng dấu của ngôn ngữ → số liền; số toàn cỡ từ bộ gõ tiếng Nhật (`２，０００`) cũng vậy.
 * `1.5` hay `1,000` ở tiếng Việt giữ nguyên, không đoán.
 */
export function ungroupDigits(text: string, language: string): string {
  // Chỉ đổi ký tự toàn cỡ. `NFKC` còn biến `①`, `²` thành số, tức nhận một số người dùng không gõ.
  const halfWidth = text.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim();
  const separator = format(language).formatToParts(1000).find((p) => p.type === 'group')?.value ?? '';
  const [first = '', ...groups] = halfWidth.split(separator);
  const grouped = groups.length > 0 && /^[1-9]\d{0,2}$/.test(first) && groups.every((g) => /^\d{3}$/.test(g));
  if (grouped) return first + groups.join('');
  return /^\d+$/.test(halfWidth) ? halfWidth : text;
}
