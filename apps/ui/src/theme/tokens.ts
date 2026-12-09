// Theme sáng / tối bằng CSS variables (F12 R13). Một nguồn màu duy nhất; tương phản WCAG AA (NFR-09)
// được kiểm trong test/theme.test.ts. Component chỉ dùng `var(--…)`, không dùng mã màu trực tiếp.

export type ThemeName = 'light' | 'dark';
export type ThemeMode = ThemeName | 'system';
export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];

export interface ThemeTokens {
  bg: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  fg: string;
  fgMuted: string;
  accent: string;
  accentFg: string;
  danger: string;
  warning: string;
  success: string;
  focus: string;
}

export const THEMES: Record<ThemeName, ThemeTokens> = {
  light: {
    bg: '#ffffff',
    surface: '#f5f6f8',
    surfaceRaised: '#ffffff',
    border: '#d0d7de',
    fg: '#1f2328',
    fgMuted: '#57606a',
    accent: '#0a5bb0',
    accentFg: '#ffffff',
    danger: '#b42318',
    warning: '#8a5a00',
    success: '#1a7f37',
    focus: '#0a5bb0',
  },
  dark: {
    bg: '#17191c',
    surface: '#1f2226',
    surfaceRaised: '#272b30',
    border: '#3d444d',
    fg: '#e6e8eb',
    fgMuted: '#a5adb8',
    accent: '#6cb2ff',
    accentFg: '#0b1220',
    danger: '#ff8a80',
    warning: '#f2c14e',
    success: '#5fd38a',
    focus: '#6cb2ff',
  },
};

/** `surfaceRaised` → `--surface-raised`. */
export function cssVarName(token: keyof ThemeTokens): string {
  return `--${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** Cặp chữ / nền phải đạt WCAG AA (4.5 : 1 cho chữ thường). */
export const CONTRAST_PAIRS: ReadonlyArray<[keyof ThemeTokens, keyof ThemeTokens]> = [
  ['fg', 'bg'],
  ['fg', 'surface'],
  ['fg', 'surfaceRaised'],
  ['fgMuted', 'bg'],
  ['fgMuted', 'surface'],
  ['accent', 'bg'],
  ['accent', 'surface'],
  ['accentFg', 'accent'],
  ['danger', 'bg'],
  ['warning', 'bg'],
  ['success', 'bg'],
];

function channel(hex: string, i: number): number {
  const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

/** Tỉ lệ tương phản WCAG 2.x giữa hai màu `#rrggbb`. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
