// @vitest-environment jsdom
// T-12-07: Settings › Chung trên engine giả.
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import SettingsScreen from '../src/screens/settings/index.tsx';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);

function setup(lng: 'vi' | 'ja' = 'vi') {
  const settings = createFakeSettings(defaultFakeSettings(lng));
  const engine = createFakeEngine({ handlers: { ...settings.handlers } });
  const i18n = createI18n(lng);
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={i18n}>
          <SettingsScreen />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  return { settings, engine, i18n, user: userEvent.setup() };
}

describe('Settings › Chung (T-12-07)', () => {
  it('AC-12-09: chọn 日本語 → giao diện đổi sang tiếng Nhật ngay và lưu vào cài đặt', async () => {
    const env = setup('vi');
    await env.user.click(await screen.findByRole('radio', { name: '日本語' }));
    expect(await screen.findByRole('heading', { name: '一般' })).toBeTruthy();
    expect(screen.getByRole('group', { name: '表示言語' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('ja');
    expect(env.i18n.language).toBe('ja');
    await waitFor(() => expect(env.settings.current().general.language).toBe('ja'));
    // Đổi lại tiếng Việt cũng ngay.
    await env.user.click(screen.getByRole('radio', { name: 'Tiếng Việt' }));
    expect(await screen.findByRole('heading', { name: 'Chung' })).toBeTruthy();
    await waitFor(() => expect(env.settings.current().general.language).toBe('vi'));
  });

  it('AC-12-09: lưu lỗi → ngôn ngữ trả về giá trị engine đang giữ, báo lỗi', async () => {
    const env = setup('vi');
    env.engine.handle('settings.update', () => {
      throw { error: { code: 'internal', message: 'x' } };
    });
    await env.user.click(await screen.findByRole('radio', { name: '日本語' }));
    await waitFor(() => expect(env.i18n.language).toBe('vi'));
    expect(await screen.findByText('Không lưu được (mã internal).')).toBeTruthy();
  });

  it('F12 R13: theme đổi ngay (data-theme), nhãn icon + hành vi đóng cửa sổ lưu qua settings.update', async () => {
    const env = setup();
    await env.user.click(await screen.findByRole('radio', { name: 'Tối' }));
    expect(document.documentElement.dataset['theme']).toBe('dark');
    await env.user.click(screen.getByRole('checkbox', { name: 'Hiện nhãn dưới icon' }));
    await env.user.click(screen.getByRole('radio', { name: 'Thoát app' }));
    await waitFor(() => expect(env.settings.current().general).toMatchObject({ theme: 'dark', iconLabels: true, closeAction: 'quit' }));
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
  });

  it('NFR-09: danh mục điều hướng bằng bàn phím, nhớ danh mục; Jev / Giới hạn hiện "có ở phase sau"', async () => {
    const env = setup();
    await screen.findByRole('heading', { name: 'Chung' });
    const nav = screen.getByRole('navigation', { name: 'Danh mục cài đặt' });
    expect(nav).toBeTruthy();
    screen.getByRole('button', { name: 'Jev' }).focus();
    await env.user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Jev' })).toBeTruthy();
    expect(screen.getByText('Tính năng này có ở phase sau.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Jev' }).getAttribute('aria-current')).toBe('page');
    await waitFor(() => expect(env.settings.current().ui.settings.category).toBe('jev'));
  });
});
