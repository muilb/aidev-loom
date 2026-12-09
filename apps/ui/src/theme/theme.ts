// Áp theme lên <html>: `data-theme`, `color-scheme` và CSS variables từ tokens.ts.
// Chế độ `system` theo `prefers-color-scheme` và đổi ngay khi Windows đổi (F12 R13).
import { THEMES, cssVarName, type ThemeMode, type ThemeName, type ThemeTokens } from './tokens.ts';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ThemeName {
  if (mode === 'system') return prefersDark ? 'dark' : 'light';
  return mode;
}

export function setThemeVars(root: HTMLElement, name: ThemeName): void {
  const tokens = THEMES[name];
  for (const key of Object.keys(tokens) as Array<keyof ThemeTokens>) {
    root.style.setProperty(cssVarName(key), tokens[key]);
  }
  root.dataset['theme'] = name;
  root.style.colorScheme = name;
}

/**
 * Áp chế độ theme; trả hàm huỷ (gỡ listener của chế độ `system`).
 * `matchMedia` vắng (môi trường test cũ) → coi như sáng.
 */
export function applyTheme(mode: ThemeMode, root: HTMLElement = document.documentElement): () => void {
  const mql = typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;
  const apply = (): void => setThemeVars(root, resolveTheme(mode, mql?.matches ?? false));
  apply();
  if (mode !== 'system' || !mql) return () => undefined;
  mql.addEventListener('change', apply);
  return () => mql.removeEventListener('change', apply);
}
