// @vitest-environment jsdom
// T-16-11 (phần UI): cửa sổ phụ "Mở trong cửa sổ mới" — F16 R12, AC-16-11.
import { act, cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { parseWindowMode } from '../../src/app/window-mode.ts';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenLocation, useShell } from '../../src/shell/context.tsx';
import { SAVE_DEBOUNCE_MS } from '../../src/shell/PersistedShell.tsx';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const S1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const S2 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D5';

/** Màn Sessions thử: session đang mở, loại cửa sổ, nút mở session khác / chuyển màn. */
function SessionsProbe() {
  const [loc, setLoc] = useScreenLocation();
  const shell = useShell();
  return (
    <section>
      <output aria-label="open-session">{loc ?? 'empty'}</output>
      <output aria-label="window-kind">{shell.windowKind}</output>
      <button type="button" onClick={() => setLoc(S2)}>
        open-S2
      </button>
      <button type="button" onClick={() => shell.navigate('settings')}>
        go-settings
      </button>
    </section>
  );
}

async function withSessionsProbe(run: () => Promise<void>): Promise<void> {
  const def = getScreen('sessions');
  const original = def.component;
  (def as { component: unknown }).component = SessionsProbe;
  try {
    await run();
  } finally {
    (def as { component: unknown }).component = original;
  }
}

describe('F16 R12: đọc loại cửa sổ từ query', () => {
  it('không có window → cửa sổ chính; window=session + ULID → cửa sổ phụ; id sai → trang trống', () => {
    expect(parseWindowMode('')).toEqual({ kind: 'main' });
    expect(parseWindowMode('?window=other')).toEqual({ kind: 'main' });
    expect(parseWindowMode(`?window=session&sessionId=${S1}`)).toEqual({ kind: 'session', sessionId: S1 });
    expect(parseWindowMode('?window=session&sessionId=../x')).toEqual({ kind: 'session', sessionId: null });
    expect(parseWindowMode('?window=session')).toEqual({ kind: 'session', sessionId: null });
  });
});

describe('AC-16-11: cửa sổ phụ chỉ có khung chính của session + thanh trạng thái', () => {
  it('không thanh icon, không sidebar; session đúng; không chuyển màn khác; không ghi bố cục ui.*', async () => {
    const engine = createFakeEngine();
    await withSessionsProbe(async () => {
      render(
        <App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: S1 }} />,
      );
      expect((await screen.findByRole('status', { name: 'open-session' })).textContent).toBe(S1);
      expect(screen.getByRole('status', { name: 'window-kind' }).textContent).toBe('session');
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryByRole('complementary')).toBeNull();
      expect(screen.getByRole('contentinfo')).toBeTruthy();

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'open-S2' }));
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(S2);
      await user.click(screen.getByRole('button', { name: 'go-settings' }));
      await user.keyboard('{Control>}5{/Control}');
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(S2);

      await act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));
      const names = engine.calls.map((c) => c.name);
      expect(names).not.toContain('settings.get');
      expect(names).not.toContain('settings.update');
    });
  });

  it('AC-16-11: id sai → trang trống của màn Sessions', async () => {
    await withSessionsProbe(async () => {
      render(
        <App engine={createFakeEngine()} i18n={createI18n('ja')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: null }} />,
      );
      expect((await screen.findByRole('status', { name: 'open-session' })).textContent).toBe('empty');
    });
  });
});

describe('F16 R7/R12: điều hướng giữa cửa sổ phụ và cửa sổ chính qua bridge', () => {
  type Target = { screen: string; location?: string };
  const g = globalThis as { aidev?: unknown };
  function stubBridge() {
    const focused: Array<Target | undefined> = [];
    const listeners = new Set<(t: Target) => void>();
    g.aidev = {
      window: {
        focusMain: (t?: Target) => focused.push(t),
        onNavigate: (cb: (t: Target) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
    };
    return { focused, listeners, emit: (t: Target) => act(() => listeners.forEach((cb) => cb(t))) };
  }
  afterEach(() => {
    delete g.aidev;
  });

  it('AC-16-11: cửa sổ chính nghe onNavigate → mở đúng màn + vị trí; màn lạ bị bỏ qua; unmount huỷ đăng ký', async () => {
    const bridge = stubBridge();
    const { unmount } = await renderShellApp('vi');
    expect(bridge.listeners.size).toBe(1);
    await bridge.emit({ screen: 'settings', location: 'jev' });
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
    await bridge.emit({ screen: 'không-có' });
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
    unmount();
    expect(bridge.listeners.size).toBe(0);
  });

  it('AC-16-11: cửa sổ phụ — bấm mục thanh trạng thái / phím sang màn khác → focusMain, cửa sổ phụ đứng yên', async () => {
    const bridge = stubBridge();
    await withSessionsProbe(async () => {
      render(
        <App engine={createFakeEngine()} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: S1 }} />,
      );
      await screen.findByRole('status', { name: 'open-session' });
      // Cửa sổ phụ không nghe onNavigate (chỉ cửa sổ chính).
      expect(bridge.listeners.size).toBe(0);
      const user = userEvent.setup();
      await user.click(screen.getByTitle('Jev — mở Settings › Jev'));
      await user.click(screen.getByRole('button', { name: /^▶/ }));
      await user.click(screen.getByRole('button', { name: 'go-settings' }));
      expect(bridge.focused).toEqual([{ screen: 'settings', location: 'jev' }, { screen: 'sessions' }, { screen: 'settings' }]);
      expect(screen.getByRole('status', { name: 'open-session' }).textContent).toBe(S1);
    });
  });
});
