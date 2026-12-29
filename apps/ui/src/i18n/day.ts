// Ngày giờ theo ngôn ngữ, và ngày theo lịch dạng `YYYY-MM-DD` không có giờ: cùng dạng `<input type="date">`, ngày của sprint và khoá nhóm `day` của engine.
import { intlLocale, isLanguage } from './i18n.ts';

/** Ngày địa phương của máy. */
export function dayKey(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Ngày/tháng/năm giờ:phút theo ngôn ngữ đang chọn, theo giờ của máy. */
export const dateTimeFormat = (language: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(intlLocale(isLanguage(language) ? language : 'vi'), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Ngày và tháng theo ngôn ngữ đang chọn. Tính theo UTC để múi giờ của máy không làm lệch ngày. */
export const shortDay = (day: string, language: string): string =>
  new Intl.DateTimeFormat(intlLocale(isLanguage(language) ? language : 'vi'), { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
