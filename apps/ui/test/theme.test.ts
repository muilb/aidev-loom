// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, resolveTheme } from '../src/theme/theme.ts';
import { CONTRAST_PAIRS, THEMES, contrastRatio, cssVarName, type ThemeName } from '../src/theme/tokens.ts';

function stubMatchMedia(dark: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches: dark,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  };
  vi.stubGlobal('matchMedia', () => mql);
  return {
    set(next: boolean) {
      mql.matches = next;
      for (const cb of listeners) cb();
    },
    listeners,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('theme sáng / tối / theo hệ thống (F12 R13)', () => {
  it('resolveTheme theo chế độ và prefers-color-scheme', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('applyTheme đặt data-theme, color-scheme và CSS variables', () => {
    stubMatchMedia(false);
    const root = document.createElement('html');
    applyTheme('dark', root);
    expect(root.dataset['theme']).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.getPropertyValue('--surface-raised')).toBe(THEMES.dark.surfaceRaised);
    expect(root.style.getPropertyValue('--accent-fg')).toBe(THEMES.dark.accentFg);
  });

  it('chế độ system đổi ngay khi Windows đổi, huỷ thì gỡ listener', () => {
    const mm = stubMatchMedia(false);
    const root = document.createElement('html');
    const dispose = applyTheme('system', root);
    expect(root.dataset['theme']).toBe('light');
    mm.set(true);
    expect(root.dataset['theme']).toBe('dark');
    dispose();
    expect(mm.listeners.size).toBe(0);
  });

  it('cssVarName đổi camelCase sang kebab-case', () => {
    expect(cssVarName('fgMuted')).toBe('--fg-muted');
    expect(cssVarName('bg')).toBe('--bg');
  });
});

describe('NFR-09: tương phản WCAG AA', () => {
  it.each(['light', 'dark'] as ThemeName[])('theme %s: mọi cặp chữ / nền ≥ 4.5 : 1', (name) => {
    for (const [fg, bg] of CONTRAST_PAIRS) {
      const ratio = contrastRatio(THEMES[name][fg], THEMES[name][bg]);
      expect(ratio, `${name}: ${fg} trên ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('contrastRatio khớp giá trị chuẩn', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
});
