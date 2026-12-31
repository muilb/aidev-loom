// @vitest-environment jsdom
// T-05-64: lúc mở app chỉ nạp một ngôn ngữ. Ở đây `loadStrings` giả như bản build: chữ của mỗi ngôn ngữ về muộn, có thể lỗi.
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openI18n, setLanguage } from '../src/i18n/i18n.ts';
import { LANGUAGE_KEY, openStartI18n, rememberLanguage, startLanguage } from '../src/i18n/start-language.ts';
import { applyGeneralSettings } from '../src/screens/settings/apply.ts';

const files = vi.hoisted(() => ({ load: vi.fn<(lng: string) => Promise<object>>() }));
vi.mock('../src/i18n/bundled.ts', () => ({ bundledResources: {}, loadStrings: files.load }));

const TEXTS: Record<string, object> = {
  vi: { common: { hi: 'Chào' }, f16: { bye: 'Tạm biệt' } },
  ja: { common: { hi: 'こんにちは' }, f16: { bye: 'さようなら' } },
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  files.load.mockReset().mockImplementation(async (lng) => TEXTS[lng] ?? {});
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Lần nạp tới của `load` chờ tới khi gọi `finish` / `fail`. */
function holdNextLoad() {
  let finish = (): void => {};
  let fail = (_err: Error): void => {};
  files.load.mockImplementationOnce((lng) => new Promise((ok, no) => {
    finish = () => ok(TEXTS[lng] ?? {});
    fail = no;
  }));
  return { finish: () => finish(), fail: (e: Error) => fail(e) };
}

function Words() {
  const { t } = useTranslation();
  return <p>{`${t('common:hi')} ${t('f16:bye')}`}</p>;
}

describe('nạp chuỗi theo ngôn ngữ (T-05-64)', () => {
  it('mở app chỉ nạp ngôn ngữ đang dùng', async () => {
    const i18n = await openI18n('ja');
    expect(files.load.mock.calls).toEqual([['ja']]);
    expect(i18n.t('common:hi')).toBe('こんにちは');
    expect(document.documentElement.lang).toBe('ja');
  });

  it('đổi ngôn ngữ: giữ nguyên chữ cũ tới khi nạp xong, rồi đổi hết một lần; đổi lại thì không nạp nữa', async () => {
    const i18n = await openI18n('vi');
    render(<I18nextProvider i18n={i18n}><Words /></I18nextProvider>);
    const seen = [document.body.textContent];
    const watcher = new MutationObserver(() => seen.push(document.body.textContent));
    watcher.observe(document.body, { subtree: true, childList: true, characterData: true });
    const load = holdNextLoad();
    const done = setLanguage(i18n, 'ja');
    await act(() => Promise.resolve());
    expect(screen.getByText('Chào Tạm biệt')).toBeTruthy();
    expect(document.documentElement.lang).toBe('vi');
    load.finish();
    await act(() => done);
    expect(seen).toEqual(['Chào Tạm biệt', 'こんにちは さようなら']);
    watcher.disconnect();
    await act(() => setLanguage(i18n, 'vi'));
    await act(() => setLanguage(i18n, 'ja'));
    expect(files.load.mock.calls).toEqual([['vi'], ['ja']]);
  });

  it('đổi sang rồi đổi lại ngay: tệp về muộn không ghi đè lựa chọn sau cùng', async () => {
    const i18n = await openI18n('vi');
    const load = holdNextLoad();
    const first = applyGeneralSettings(i18n, { language: 'ja', theme: 'light' });
    await applyGeneralSettings(i18n, { language: 'vi', theme: 'light' });
    load.finish();
    await first;
    expect(i18n.language).toBe('vi');
    expect(startLanguage()).toBe('vi');
  });

  it('nạp lỗi: giữ ngôn ngữ đang hiện; chọn lại thì nạp lại', async () => {
    const i18n = await openI18n('vi');
    const load = holdNextLoad();
    const done = applyGeneralSettings(i18n, { language: 'ja', theme: 'light' });
    load.fail(new Error('đọc tệp lỗi'));
    await done;
    expect(i18n.language).toBe('vi');
    expect(i18n.t('common:hi')).toBe('Chào');
    // Lần mở sau vẫn đi vào ngôn ngữ đọc được.
    expect(startLanguage()).toBe('vi');
    await applyGeneralSettings(i18n, { language: 'ja', theme: 'light' });
    expect(i18n.t('common:hi')).toBe('こんにちは');
  });
});

describe('ngôn ngữ của khung chờ', () => {
  it('nhớ ngôn ngữ của lần áp gần nhất; chưa có hoặc giá trị lạ thì theo hệ thống', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ja-JP');
    expect(startLanguage()).toBe('ja');
    await applyGeneralSettings(await openI18n('ja'), { language: 'vi', theme: 'light' });
    expect(startLanguage()).toBe('vi');
    localStorage.setItem(LANGUAGE_KEY, 'en');
    expect(startLanguage()).toBe('ja');
  });

  it('tệp chữ của ngôn ngữ đã nhớ không đọc được → mở bằng ngôn ngữ còn lại, và lần sau cũng vậy', async () => {
    rememberLanguage('ja');
    files.load.mockImplementation((lng) => (lng === 'ja' ? Promise.reject(new Error('đọc tệp lỗi')) : Promise.resolve(TEXTS[lng] ?? {})));
    const i18n = await openStartI18n();
    expect(i18n.t('common:hi')).toBe('Chào');
    await applyGeneralSettings(i18n, { language: 'ja', theme: 'light' });
    expect(i18n.language).toBe('vi');
    expect(startLanguage()).toBe('vi');
  });

  it('không dùng được chỗ lưu của trình duyệt → theo hệ thống, không ném lỗi', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('khoá'); }, setItem: () => { throw new Error('khoá'); } });
    expect(() => rememberLanguage('ja')).not.toThrow();
    expect(startLanguage()).toBe('vi');
  });
});
