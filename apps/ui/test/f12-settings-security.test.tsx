// @vitest-environment jsdom
// T-12-09: Settings › Bảo mật (Phase 1) trên engine giả.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';
import SettingsScreen from '../src/screens/settings/index.tsx';

afterEach(cleanup);

function setup() {
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...createFakeAgents().handlers } });
  const i18n = createI18n('vi');
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={i18n}>
          <SettingsScreen category="security" />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  return { engine, i18n };
}

describe('Settings › Bảo mật (T-12-09)', () => {
  it('F12 R10: hiện mức cô lập đang dùng (Mức A) + ngăn được / không ngăn được / quy tắc; không có lựa chọn mức khác', async () => {
    const env = setup();
    expect(await screen.findByText('Mức A — Hậu kiểm: agent có quyền như tài khoản Windows của bạn')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Không ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Quy tắc sử dụng' })).toBeTruthy();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(env.engine.calls.some((c) => c.name === 'isolation.status')).toBe(true);
  });

  it('F12 R12b (điều hướng): prop category mở thẳng Bảo mật; NFR-10 đổi JA ngay', async () => {
    const env = setup();
    expect(await screen.findByRole('heading', { name: 'Bảo mật' })).toBeTruthy();
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('heading', { name: 'セキュリティ' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '防げること' })).toBeTruthy();
  });

  it('F12 plan §1: Jev và Giới hạn hiện "có ở phase sau" (T-12-09)', async () => {
    cleanup();
    const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers } });
    for (const category of ['jev', 'limits'] as const) {
      render(
        <EngineProvider transport={engine}>
          <QueryClientProvider client={createQueryClient()}>
            <I18nextProvider i18n={createI18n('vi')}>
              <SettingsScreen category={category} />
            </I18nextProvider>
          </QueryClientProvider>
        </EngineProvider>,
      );
      expect(await screen.findByText('Tính năng này có ở phase sau.')).toBeTruthy();
      cleanup();
    }
  });
});
