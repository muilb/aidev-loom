// Ngôn ngữ của khung chờ, trước khi engine trả `settings.get` (T-05-64). Engine giữ giá trị chuẩn; ở đây chỉ nhớ lại lần áp gần nhất
// để cửa sổ mở ra đã đúng tiếng và chỉ phải nạp một ngôn ngữ. Mọi lỗi lưu trữ bị bỏ qua: khi đó theo ngôn ngữ hệ thống.
import type { i18n as I18n } from 'i18next';
import { isLanguage, type Language, openI18n, pickLanguage } from './i18n.ts';
import { reportRenderError } from '../shell/render-errors.ts';

export const LANGUAGE_KEY = 'aidev.language';

export function startLanguage(): Language {
  try {
    const last = localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(last)) return last;
  } catch {
    // như chưa có gì được nhớ
  }
  return pickLanguage(navigator.language);
}

export function rememberLanguage(lng: Language): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, lng);
  } catch {
    // lần mở sau theo ngôn ngữ hệ thống
  }
}

/** Mở bằng ngôn ngữ của khung chờ. Không đọc được tệp chữ đó thì ghi log và dùng ngôn ngữ còn lại, để không ra cửa sổ trắng. */
export function openStartI18n(): Promise<I18n> {
  const lng = startLanguage();
  return openI18n(lng).catch((err: unknown) => {
    reportRenderError('window', err, '');
    return openI18n(lng === 'vi' ? 'ja' : 'vi');
  });
}
