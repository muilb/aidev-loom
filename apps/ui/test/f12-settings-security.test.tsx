// @vitest-environment jsdom
// T-12-09: Settings › Bảo mật (Phase 1) trên engine giả, gắn trong khung thật (danh mục = `useScreenLocation`).
import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

type Category = 'general' | 'agent' | 'jev' | 'limits' | 'security';

function setup(category: Category = 'security') {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
  return renderInShell({ ...settings.handlers, ...createFakeAgents().handlers });
}

describe('Settings › Bảo mật (T-12-09)', () => {
  it('F12 R10: hiện mức cô lập đang dùng (Mức A) + ngăn được / không ngăn được / quy tắc; không có lựa chọn mức khác', async () => {
    const env = await setup();
    expect(await screen.findByText('Mức A — Hậu kiểm: agent có quyền như tài khoản Windows của bạn')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Không ngăn được' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Quy tắc sử dụng' })).toBeTruthy();
    expect(within(screen.getByRole('main')).queryAllByRole('radio')).toHaveLength(0);
    expect(env.engine.calls.some((c) => c.name === 'isolation.status')).toBe(true);
  });

  it('F12 R12b (điều hướng), F16 R2: danh mục trong sidebar của màn; mở thẳng Bảo mật; NFR-10 đổi JA ngay', async () => {
    const env = await setup();
    expect(await screen.findByRole('heading', { name: 'Bảo mật' })).toBeTruthy();
    const categories = within(screen.getByRole('complementary')).getByRole('region', { name: 'Danh mục cài đặt' });
    expect(within(categories).getByRole('button', { name: 'Bảo mật' }).getAttribute('aria-current')).toBe('page');
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('heading', { name: 'セキュリティ' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '防げること' })).toBeTruthy();
  });

  it('F12 plan §1: Jev và Giới hạn hiện "có ở phase sau" (T-12-09)', async () => {
    for (const category of ['jev', 'limits'] as const) {
      await setup(category);
      expect(await screen.findByText('Tính năng này có ở phase sau.')).toBeTruthy();
      cleanup();
    }
  });
});
