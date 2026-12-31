// Áp cài đặt Chung lên renderer (F12 R13): ngôn ngữ và theme đổi có hiệu lực ngay, không khởi động lại.
// Dùng lúc khởi động (main.tsx, sau `settings.get`) và khi người dùng đổi ở Settings › Chung.
import type { AppSettings } from '@aidev/contracts';
import type { i18n as I18n } from 'i18next';
import { type Language, setLanguage } from '../../i18n/i18n.ts';
import { rememberLanguage } from '../../i18n/start-language.ts';
import { reportRenderError } from '../../shell/render-errors.ts';
import { applyTheme } from '../../theme/theme.ts';

let disposeTheme: (() => void) | null = null;

/** Áp theme; gỡ listener `prefers-color-scheme` của lần áp trước (chế độ `system`). */
export function applyThemeMode(mode: AppSettings['general']['theme']): void {
  disposeTheme?.();
  disposeTheme = applyTheme(mode);
}

export async function applyGeneralSettings(i18n: I18n, general: Pick<AppSettings['general'], 'language' | 'theme'>): Promise<void> {
  applyThemeMode(general.theme);
  // Không đọc được tệp chữ: giữ ngôn ngữ đang hiện, ghi log.
  await setLanguage(i18n, general.language).catch((err: unknown) => reportRenderError('window', err, ''));
  // Nhớ ngôn ngữ đang hiện, không phải ngôn ngữ vừa chọn: lần mở sau không đi vào tệp đọc lỗi.
  rememberLanguage(i18n.language as Language);
}
