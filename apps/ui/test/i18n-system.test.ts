// T-16-83 (NFR-10): chữ theo hệ điều hành. Windows giữ nguyên câu gốc; Ubuntu không thấy câu nói về Windows, trừ các câu ghi lý do dưới đây.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundledResources } from '../src/i18n/bundled.ts';
import { createI18n, LANGUAGES, type Language, setLanguage } from '../src/i18n/i18n.ts';

afterEach(() => vi.unstubAllGlobals());

/** Mọi câu đang dùng của `lng`, dạng `ns.khoá` → câu. */
function flat(node: unknown, at = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === 'string') out[at] = node;
  else for (const [k, v] of Object.entries(node as object)) flat(v, at ? `${at}.${k}` : k, out);
  return out;
}
const shown = (lng: Language, system?: string): Record<string, string> => {
  vi.stubGlobal('location', { search: system ? `?window=project&system=${system}` : '' });
  return flat(createI18n(lng).getDataByLanguage(lng));
};

/** Câu vẫn nhắc Windows trên Ubuntu. */
const STILL_WINDOWS = [
  // Cảnh báo Job Object: engine trên Linux không gửi trạng thái này (câu của Linux: T-08-42).
  'f12.security.treeKill.body',
  // Tên bị từ chối vì máy Windows trong nhóm không dùng được.
  'f05.save.reservedId', 'f05.check.issue.reserved_file', 'f12.projects.namespace.reserved',
];

describe('T-16-83 — chữ theo hệ điều hành', () => {
  it.each(LANGUAGES)('T-16-83: Windows, và khi không biết hệ, hiện đúng từng chữ câu gốc (%s)', (lng) => {
    const source = Object.fromEntries(Object.entries(flat(bundledResources[lng])).filter(([k]) => !k.endsWith('_linux')));
    for (const system of ['windows', undefined, 'lạ']) expect(shown(lng, system)).toEqual(source);
  });

  it.each(LANGUAGES)('T-16-83: Ubuntu không còn câu nào nói về Windows ngoài các câu có lý do; không lọt khoá _linux (%s)', (lng) => {
    const linux = shown(lng, 'linux');
    expect(Object.keys(linux)).toEqual(Object.keys(shown(lng, 'windows')));
    expect(Object.keys(linux).filter((k) => linux[k]?.includes('Windows')).sort()).toEqual([...STILL_WINDOWS].sort());
  });

  it('T-16-83: đổi ngôn ngữ lúc đang chạy vẫn giữ câu của Ubuntu', async () => {
    vi.stubGlobal('location', { search: '?system=linux' });
    const i18n = createI18n('vi', { vi: bundledResources['vi'] ?? {} });
    expect(i18n.t('f12:settings.general.notifications')).toBe('Hiện thông báo của Ubuntu');
    await setLanguage(i18n, 'ja');
    expect(i18n.t('f12:settings.general.notifications')).toBe('Ubuntu の通知を表示する');
    expect(i18n.t('f12:jev.key.missing.help', { name: 'JEV_KEY' })).toContain('export JEV_KEY=');
  });
});
