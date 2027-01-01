// Ngày giờ theo ngôn ngữ, và ngày theo lịch dạng `YYYY-MM-DD` không có giờ: cùng dạng `<input type="date">`, ngày của sprint và khoá nhóm `day` của engine.
import { intlLocale, isLanguage } from './i18n.ts';

/** Ngày địa phương của máy. */
export function dayKey(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DAY = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
/** Ngày của một lúc, theo giờ của máy: "29/12/2026", "2026/12/29". */
export const dayText = (at: number, language: string): string => new Intl.DateTimeFormat(intlLocale(isLanguage(language) ? language : 'vi'), DAY).format(at);

export interface DateTimeText {
  format(at: number | Date): string;
}

/**
 * Ngày trước, giờ sau theo ngôn ngữ đang chọn, theo giờ của máy: "29/12/2026 02:00", "2026/12/29 02:00". Ghép hai phần vì
 * `Intl` của tiếng Việt đặt giờ trước ngày.
 */
export function dateTimeFormat(language: string): DateTimeText {
  const locale = intlLocale(isLanguage(language) ? language : 'vi');
  const day = new Intl.DateTimeFormat(locale, DAY);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return { format: (at) => `${day.format(at)} ${time.format(at)}` };
}

/** Ngày và tháng theo ngôn ngữ đang chọn. Tính theo UTC để múi giờ của máy không làm lệch ngày. */
export const shortDay = (day: string, language: string): string =>
  new Intl.DateTimeFormat(intlLocale(isLanguage(language) ? language : 'vi'), { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
