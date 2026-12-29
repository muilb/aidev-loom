// Bảng phím tắt dùng chung (F16 R13, R14): nguồn DUY NHẤT của phím toàn cục + phím theo vùng của feature.
// Test (AC-16-08) kiểm không có tổ hợp nào khai báo hai lần, kể cả phím theo vùng trùng phím toàn cục.

/** Vùng có phím riêng khi đang focus. `global` = mọi nơi trong cửa sổ. */
export const SHORTCUT_SCOPES = ['global', 'session-tree', 'new-session-dialog', 'composer'] as const;
export type ShortcutScope = (typeof SHORTCUT_SCOPES)[number];

export interface ShortcutDef {
  /** Id hành động (khoá i18n `shortcuts.<id>`). */
  readonly id: string;
  /** Tổ hợp dạng chuẩn: `Ctrl+Alt+Shift+Meta+<phím>` theo thứ tự đó (xem `normalizeKeys`). */
  readonly keys: string;
  readonly scope: ShortcutScope;
  /** Nguồn trong spec. */
  readonly spec: string;
}

const def = (scope: ShortcutScope, spec: string) => (id: string, keys: string): ShortcutDef => ({ id, keys, scope, spec });

const g = def('global', 'F16 R13');
/** Phím toàn cục (F16 R13). */
export const GLOBAL_SHORTCUTS: readonly ShortcutDef[] = [
  g('session.new', 'Ctrl+N'),
  g('needsYou.openOldest', 'Ctrl+Shift+N'),
  g('screen.sessions', 'Ctrl+1'),
  g('screen.workflows', 'Ctrl+2'),
  g('screen.projects', 'Ctrl+3'),
  g('screen.memory', 'Ctrl+4'),
  g('screen.audit', 'Ctrl+5'),
  g('screen.board', 'Ctrl+6'),
  g('screen.settings', 'Ctrl+,'),
  g('screen.needsYou', 'Ctrl+Shift+U'),
  g('sidebar.toggle', 'Ctrl+B'),
  g('sidebar.find', 'Ctrl+F'),
  g('nav.back', 'Alt+ArrowLeft'),
  g('nav.forward', 'Alt+ArrowRight'),
  g('focus.nextRegion', 'F6'),
  g('focus.prevRegion', 'Shift+F6'),
];

const tree = def('session-tree', 'F01 §5');
const dialog = def('new-session-dialog', 'F02 R8, R11');
const composer = def('composer', 'F03, F04 R4');
/** Phím theo vùng (chỉ khi vùng đang focus). */
export const SCOPED_SHORTCUTS: readonly ShortcutDef[] = [
  tree('tree.up', 'ArrowUp'),
  tree('tree.down', 'ArrowDown'),
  tree('tree.collapse', 'ArrowLeft'),
  tree('tree.expand', 'ArrowRight'),
  tree('tree.open', 'Enter'),
  tree('tree.rename', 'F2'),
  tree('tree.contextMenu', 'Shift+F10'),
  tree('tree.contextMenuKey', 'ContextMenu'),
  dialog('newSession.start', 'Ctrl+Enter'),
  /** Workflow `chat`: Enter gửi, Shift+Enter xuống dòng (F02 R8). */
  dialog('newSession.startChat', 'Enter'),
  dialog('newSession.newlineChat', 'Shift+Enter'),
  /** Gọi lại yêu cầu gần đây (F02 R11). */
  dialog('newSession.historyPrev', 'ArrowUp'),
  composer('composer.send', 'Enter'),
  composer('composer.newline', 'Shift+Enter'),
  /** Ký tự `@` mở gợi ý đường dẫn file (F04 R4) — ký tự gõ, không phải tổ hợp. */
  composer('composer.mention', '@'),
];

export const ALL_SHORTCUTS: readonly ShortcutDef[] = [...GLOBAL_SHORTCUTS, ...SCOPED_SHORTCUTS];

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];
const MODIFIER_ALIASES: Readonly<Record<string, Modifier>> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
  cmd: 'Meta',
  win: 'Meta',
};
const KEY_ALIASES: Readonly<Record<string, string>> = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', esc: 'Escape', ' ': 'Space' };

function normalizeKey(key: string): string {
  const alias = KEY_ALIASES[key.toLowerCase()] ?? KEY_ALIASES[key];
  if (alias) return alias;
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** Đưa tổ hợp về dạng chuẩn (`shift+ctrl+n` → `Ctrl+Shift+N`). Ném lỗi khi thiếu phím chính hoặc modifier lặp / lạ. */
export function normalizeKeys(combo: string): string {
  const parts = combo.split('+');
  // `Ctrl++` không dùng; dấu `+` cuối nghĩa là phím `+` bị tách rỗng
  const key = parts.pop();
  if (key === undefined || key === '') throw new Error(`phím tắt "${combo}": thiếu phím chính`);
  const mods = new Set<Modifier>();
  for (const p of parts) {
    const m = MODIFIER_ALIASES[p.trim().toLowerCase()];
    if (!m) throw new Error(`phím tắt "${combo}": modifier lạ "${p}"`);
    if (mods.has(m)) throw new Error(`phím tắt "${combo}": modifier lặp "${m}"`);
    mods.add(m);
  }
  if (MODIFIER_ALIASES[key.toLowerCase()]) throw new Error(`phím tắt "${combo}": thiếu phím chính`);
  return [...MODIFIER_ORDER.filter((m) => mods.has(m)), normalizeKey(key)].join('+');
}

/** Tập con của `KeyboardEvent` (contracts không kéo type DOM). */
export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * Tổ hợp chuẩn của một sự kiện phím. Ký tự in được không phải chữ / số (`@`, `,`) bỏ `Shift` — Shift đã nằm trong
 * ký tự (bàn phím US: `@` = Shift+2, JIS: `@` không cần Shift), nên so theo ký tự cho đúng mọi bố cục.
 */
export function comboFromEvent(e: KeyEventLike): string {
  const printableSymbol = e.key.length === 1 && !/[\p{L}\p{N}]/u.test(e.key);
  const mods: Modifier[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && !printableSymbol) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  return [...mods, normalizeKey(e.key)].join('+');
}

/**
 * Hành động ứng với một sự kiện phím: xét vùng đang focus (trong cùng trước) rồi tới phím toàn cục.
 * `scopes` không cần chứa `global`.
 */
export function findShortcut(e: KeyEventLike, scopes: readonly ShortcutScope[]): ShortcutDef | undefined {
  const combo = comboFromEvent(e);
  for (const scope of [...scopes.filter((s) => s !== 'global'), 'global' as const]) {
    const hit = ALL_SHORTCUTS.find((s) => s.scope === scope && s.keys === combo);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Tổ hợp bị khai báo trùng (AC-16-08): trùng trong cùng vùng, hoặc phím theo vùng trùng phím toàn cục (F16 R13).
 * Hai vùng khác nhau (không phải global) được dùng cùng phím vì không focus cùng lúc. Trả mô tả từng chỗ trùng.
 */
export function shortcutConflicts(defs: readonly ShortcutDef[] = ALL_SHORTCUTS): string[] {
  const out: string[] = [];
  const globals = new Map(defs.filter((d) => d.scope === 'global').map((d) => [normalizeKeys(d.keys), d.id]));
  const seen = new Map<string, string>();
  for (const d of defs) {
    const keys = normalizeKeys(d.keys);
    const slot = `${d.scope}|${keys}`;
    const prev = seen.get(slot);
    if (prev !== undefined) out.push(`${keys}: ${prev} và ${d.id} cùng vùng ${d.scope}`);
    else seen.set(slot, d.id);
    const global = globals.get(keys);
    if (d.scope !== 'global' && global !== undefined) out.push(`${keys}: ${d.id} (${d.scope}) trùng phím toàn cục ${global}`);
  }
  return out;
}
