// Cửa sổ phụ → cửa sổ chính (F16 R7, R8, R12; T-16-11): bấm mục trên thanh trạng thái của cửa sổ phụ đưa cửa sổ chính
// lên trước và mở đúng nơi. `window.aidev.window.focusMain(target?)` → main focus cửa sổ chính, rồi gửi `aidev:navigate`
// (target đã kiểm) CHỈ tới renderer của cửa sổ chính; renderer nghe bằng `window.aidev.window.onNavigate(cb)` và gọi
// `navigate(screen, location)`. Không import electron.

/** Đích điều hướng. `screen` là id màn của `apps/ui/src/screens/registry.ts`; `location` do màn đó hiểu (vd. `{sessionId}`). */
export interface NavigateTarget {
  screen: string;
  location?: Record<string, string | number | boolean | null>;
}

const SCREEN_RE = /^[a-z][A-Za-z0-9]{0,31}$/;
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_KEYS = 20;
const MAX_STRING = 500;

/** Kiểm target từ renderer (dữ liệu không tin cậy). `undefined` → chỉ focus. Sai dạng → `null`. */
export function parseNavigateTarget(raw: unknown): NavigateTarget | undefined | null {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { screen, location, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof screen !== 'string' || !SCREEN_RE.test(screen)) return null;
  if (location === undefined) return { screen };
  if (typeof location !== 'object' || location === null || Array.isArray(location)) return null;
  const entries = Object.entries(location);
  if (entries.length > MAX_KEYS) return null;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of entries) {
    if (!KEY_RE.test(k)) return null;
    const ok =
      v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= MAX_STRING);
    if (!ok) return null;
    out[k] = v as string | number | boolean | null;
  }
  return { screen, location: out };
}

/** Phần cửa sổ chính mà focusMain cần. */
export interface MainWindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  webContents: { send(channel: string, ...args: unknown[]): void; isDestroyed(): boolean };
}

/** Focus cửa sổ chính (kể cả đang ẩn / thu nhỏ) rồi gửi điều hướng. `false` = target sai dạng hoặc không có cửa sổ chính. */
export function focusMainWindow(win: MainWindowLike | null, raw: unknown, navigateChannel: string): boolean {
  const target = parseNavigateTarget(raw);
  if (target === null || !win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (target && !win.webContents.isDestroyed()) win.webContents.send(navigateChannel, target);
  return true;
}
