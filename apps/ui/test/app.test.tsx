// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App.tsx';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n, setLanguage } from '../src/i18n/i18n.ts';
import { DEFAULT_SCREEN, SCREENS, SCREEN_IDS, getScreen, isScreenId } from '../src/screens/registry.ts';

afterEach(cleanup);

// Màn nạp lười (mỗi màn một chunk): máy quá tải có thể mất > 1 s (mặc định của findBy*). Không phải ngưỡng NFR.
const LAZY = { timeout: 5000 };

function renderApp(lng: 'vi' | 'ja' = 'vi') {
  const i18n = createI18n(lng);
  render(<App engine={createFakeEngine()} i18n={i18n} queryClient={createQueryClient()} />);
  return i18n;
}

describe('screens/registry (T-16-03)', () => {
  it('7 màn theo thứ tự F16 R2, Cần bạn + Settings ở đáy, Cần bạn không có sidebar', () => {
    expect(SCREENS.map((s) => s.id)).toEqual([...SCREEN_IDS]);
    expect(SCREENS).toHaveLength(7);
    expect(SCREENS.filter((s) => s.placement === 'bottom').map((s) => s.id)).toEqual(['needsYou', 'settings']);
    expect(SCREENS.filter((s) => !s.hasSidebar).map((s) => s.id)).toEqual(['needsYou']);
    expect(DEFAULT_SCREEN).toBe('sessions');
    expect(getScreen('audit').labelKey).toBe('f16:screen.audit');
    expect(isScreenId('memory')).toBe(true);
    expect(isScreenId('nope')).toBe(false);
    expect(() => getScreen('nope' as never)).toThrow();
  });

  it('NFR-10: nhãn mọi màn có ở cả vi và ja', () => {
    const i18n = createI18n('vi');
    for (const s of SCREENS) {
      expect(i18n.exists(s.labelKey, { lng: 'vi' }), `vi ${s.labelKey}`).toBe(true);
      expect(i18n.exists(s.labelKey, { lng: 'ja' }), `ja ${s.labelKey}`).toBe(true);
    }
  });
});

describe('App với engine giả', () => {
  it('mở màn mặc định Sessions, điều hướng được sang mọi màn bằng bàn phím (NFR-09)', { timeout: 20_000 }, async () => {
    renderApp('vi');
    const nav = await screen.findByRole('navigation', { name: 'Điều hướng chính' }, LAZY);
    expect(nav).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Sessions' }, LAZY)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page');

    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Workflows' }, LAZY)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Workflows' }).getAttribute('aria-current')).toBe('page');

    await user.click(screen.getByRole('button', { name: 'Memory' }));
    expect(await screen.findByRole('heading', { name: 'Memory' }, LAZY)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Memory' }).getAttribute('aria-current')).toBe('page');
  });

  it('AC-12-09: đổi VI → JA thì giao diện đổi ngay, không dựng lại App', { timeout: 20_000 }, async () => {
    const i18n = renderApp('vi');
    expect(await screen.findByRole('heading', { name: 'Sessions' }, LAZY)).toBeTruthy();
    await act(() => setLanguage(i18n, 'ja'));
    expect(screen.getByRole('navigation', { name: 'メインナビゲーション' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'セッション' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '要対応' })).toBeTruthy();
    // Màn nạp lười sau khi đổi ngôn ngữ cũng ra tiếng Nhật (Memory là màn thật từ T-15-17, không còn chuỗi giữ chỗ).
    await act(async () => screen.getByRole('button', { name: 'メモリ' }).click());
    expect(await screen.findByRole('heading', { name: 'メモリ' }, LAZY)).toBeTruthy();
  });
});
