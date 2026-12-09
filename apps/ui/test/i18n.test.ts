// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildResources, createI18n, intlLocale, isLanguage, pickLanguage, setLanguage } from '../src/i18n/i18n.ts';
import { tKey } from '../src/i18n/keys.ts';

describe('i18n theo namespace (T-12-11)', () => {
  it('buildResources gom locales/<lang>/<ns>.json thành resources[lang][ns]', () => {
    const res = buildResources({
      '../locales/vi/common.json': { default: { app: { name: 'aidev' } } },
      '../locales/ja/f16.json': { default: { screen: { sessions: 'セッション' } } },
      '../other/x.json': { default: {} },
    });
    expect(res).toEqual({ vi: { common: { app: { name: 'aidev' } } }, ja: { f16: { screen: { sessions: 'セッション' } } } });
  });

  it('nạp đủ namespace theo feature từ src/locales', () => {
    const i18n = createI18n('vi');
    for (const ns of ['common', 'f16', 'f01', 'f02', 'f03', 'f04', 'f12']) {
      expect(i18n.hasResourceBundle('vi', ns), `vi/${ns}`).toBe(true);
      expect(i18n.hasResourceBundle('ja', ns), `ja/${ns}`).toBe(true);
    }
  });

  it('AC-12-09: đổi sang 日本語 có hiệu lực ngay và cập nhật <html lang>', async () => {
    const i18n = createI18n('vi');
    expect(i18n.t('f16:screen.needsYou')).toBe('Cần bạn');
    expect(document.documentElement.lang).toBe('vi');
    await setLanguage(i18n, 'ja');
    expect(i18n.t('f16:screen.needsYou')).toBe('要対応');
    expect(i18n.t('common:status.loading')).toBe('読み込み中…');
    expect(document.documentElement.lang).toBe('ja');
  });

  it('F12 R13: mặc định theo ngôn ngữ hệ thống, khác Việt / Nhật → Tiếng Việt', () => {
    expect(pickLanguage('ja-JP')).toBe('ja');
    expect(pickLanguage('vi-VN')).toBe('vi');
    expect(pickLanguage('en-US')).toBe('vi');
    expect(pickLanguage(undefined)).toBe('vi');
    expect(isLanguage('ja')).toBe(true);
    expect(isLanguage('en')).toBe(false);
  });

  it('NFR-10: locale Intl cho ngày giờ, số', () => {
    expect(intlLocale('vi')).toBe('vi-VN');
    expect(intlLocale('ja')).toBe('ja-JP');
  });

  it('tKey trả nguyên khoá', () => {
    expect(tKey('f16:screen.audit')).toBe('f16:screen.audit');
  });
});
