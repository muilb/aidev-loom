// @vitest-environment jsdom
// T-12-07: Settings › Chung trên engine giả.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '@aidev/contracts';
import * as bundled from '../src/i18n/bundled.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(() => (cleanup(), vi.unstubAllGlobals()));

async function setup(lng: 'vi' | 'ja' = 'vi') {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'general' } }, lng);
  const { engine, i18n } = await renderInShell({ ...settings.handlers }, lng);
  return { settings, engine, i18n, user: userEvent.setup() };
}

describe('Settings › Chung (T-12-07)', () => {
  it('AC-12-09: chọn 日本語 → giao diện đổi sang tiếng Nhật ngay và lưu vào cài đặt', async () => {
    const env = await setup('vi');
    await env.user.click(await screen.findByRole('radio', { name: '日本語' }));
    expect(await screen.findByRole('heading', { name: '一般' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: '表示言語' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('ja');
    expect(env.i18n.language).toBe('ja');
    await waitFor(() => expect(env.settings.current().general.language).toBe('ja'));
    // Đổi lại tiếng Việt cũng ngay.
    await env.user.click(screen.getByRole('radio', { name: 'Tiếng Việt' }));
    expect(await screen.findByRole('heading', { name: 'Chung' })).toBeTruthy();
    await waitFor(() => expect(env.settings.current().general.language).toBe('vi'));
  });

  it('AC-12-09: lưu lỗi → ngôn ngữ trả về giá trị engine đang giữ, báo lỗi', async () => {
    const env = await setup('vi');
    env.engine.handle('settings.update', () => {
      throw { error: { code: 'internal', message: 'x' } };
    });
    await env.user.click(await screen.findByRole('radio', { name: '日本語' }));
    await waitFor(() => expect(env.i18n.language).toBe('vi'));
    expect(await screen.findByText('Không lưu được (mã internal).')).toBeTruthy();
  });

  it('T-05-64: không nạp được chữ của ngôn ngữ vừa chọn → báo lỗi, giữ ngôn ngữ đang hiện, không lưu lựa chọn đó; chọn lại được thì hết báo', async () => {
    const env = await setup('vi');
    env.i18n.removeResourceBundle('ja', 'common');
    const load = vi.spyOn(bundled, 'loadStrings').mockRejectedValue(new Error('đọc tệp lỗi'));
    await env.user.click(await screen.findByRole('radio', { name: '日本語' }));
    await waitFor(() => expect(load).toHaveBeenCalledWith('ja'));
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Tiếng Việt' }).checked).toBe(true));
    expect(env.i18n.language).toBe('vi');
    expect(env.engine.calls.filter((c) => c.name === 'settings.update')).toEqual([]);
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Không đọc được tệp chữ của ngôn ngữ này nên chưa đổi\./);
    load.mockRestore();
    await env.user.click(screen.getByRole('radio', { name: '日本語' }));
    await waitFor(() => expect(env.settings.current().general.language).toBe('ja'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('F12 R13: theme đổi ngay (data-theme), nhãn icon + hành vi đóng cửa sổ lưu qua settings.update', async () => {
    const env = await setup();
    await env.user.click(await screen.findByRole('radio', { name: 'Tối' }));
    expect(document.documentElement.dataset['theme']).toBe('dark');
    await env.user.click(screen.getByRole('checkbox', { name: 'Hiện nhãn dưới icon' }));
    await env.user.click(screen.getByRole('radio', { name: 'Thoát app' }));
    await waitFor(() => expect(env.settings.current().general).toMatchObject({ theme: 'dark', iconLabels: true, closeAction: 'quit' }));
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
  });

  it('F12 R13, NFR-09: mỗi hàng lựa chọn là một nhóm radio có tên và giải thích, đúng mục đang chọn (T-12-55)', async () => {
    await setup('vi');
    const language = await screen.findByRole('radiogroup', { name: 'Ngôn ngữ giao diện' });
    expect(document.getElementById(language.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/^Đổi có hiệu lực ngay/);
    expect(within(language).getByText('日本語').lang).toBe('ja');
    const picked = (name: string) => within(screen.getByRole('radiogroup', { name })).getAllByRole<HTMLInputElement>('radio').filter((r) => r.checked).map((r) => r.labels?.[0]?.textContent);
    expect(picked('Ngôn ngữ giao diện')).toEqual(['Tiếng Việt']);
    expect(picked('Giao diện')).toEqual(['Theo hệ thống']);
    expect(picked('Khi đóng cửa sổ')).toEqual(['Thu xuống khay']);
  });

  it.each([['vi', 'Mở thư mục giấy phép', 'Không mở được thư mục (internal).'], ['ja', 'ライセンスのフォルダーを開く', 'フォルダーを開けませんでした（internal）。']] as const)('T-16-59 (%s): "Giấy phép thư viện" mở thư mục của bản cài; không mở được thì báo', async (lng, name, error) => {
    const openLicenses = vi.fn(async (): Promise<unknown> => ({ ok: true }));
    vi.stubGlobal('aidev', { shell: { openLicenses } });
    const { user } = await setup(lng);
    await user.click(await screen.findByRole('button', { name }));
    await waitFor(() => expect(openLicenses.mock.calls).toEqual([[]]));
    expect(screen.queryByRole('alert')).toBeNull();
    openLicenses.mockResolvedValueOnce({ ok: false, error: apiError('internal', 'x', { reason: 'open_failed' }) });
    await user.click(screen.getByRole('button', { name }));
    expect((await screen.findByRole('alert')).textContent).toBe(error);
  });

  it('T-16-59: chạy ngoài app desktop → không có nút mở thư mục giấy phép', async () => {
    await setup();
    await screen.findByRole('radio', { name: '日本語' });
    expect(screen.queryByText('Giấy phép thư viện')).toBeNull();
  });

  it('NFR-09: danh mục điều hướng bằng bàn phím, nhớ danh mục', async () => {
    const env = await setup();
    await screen.findByRole('heading', { name: 'Chung' });
    const nav = screen.getByRole('region', { name: 'Danh mục cài đặt' });
    expect(nav).toBeTruthy();
    screen.getByRole('button', { name: 'Jev' }).focus();
    await env.user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Jev' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Jev' }).getAttribute('aria-current')).toBe('page');
    await waitFor(() => expect(env.settings.current().ui.settings.category).toBe('jev'));
  });
});
