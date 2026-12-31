// Cửa sổ phụ → cửa sổ chính (F16 R7, R8, R12; T-16-11): bấm mục trên thanh trạng thái của cửa sổ phụ đưa cửa sổ chính
// lên trước và mở đúng nơi. `window.aidev.window.focusMain(target?)` → main focus cửa sổ chính, rồi gửi `aidev:navigate`
// (target đã kiểm) CHỈ tới renderer của cửa sổ chính; renderer nghe bằng `window.aidev.window.onNavigate(cb)` và gọi
// `navigate(screen, location, target)` (thông báo OS dùng chung đường này, T-16-33). Không import electron.

/** Chỗ cần tới trong màn (`ScreenTarget` của khung UI): thẻ approval, provider ở Settings › Agent, thẻ ở Bảng việc, lượt chat có workflow nháp. */
export interface NavigateCard {
  kind: 'approval' | 'provider' | 'card' | 'draft';
  id: string;
}

/**
 * Đích điều hướng, khớp `navigate(screen, location?, target?)` của khung UI. `screen` là id màn của
 * `apps/ui/src/screens/registry.ts`; `location` là chuỗi màn đó hiểu (sessionId, projectId, danh mục Settings…).
 * `target`: chỗ cần tới trong màn (F16 R11, T-16-33); `projectId`: project của session, để mở như bấm trong cây (R5).
 */
export interface NavigateTarget {
  screen: string;
  location?: string;
  target?: NavigateCard;
  projectId?: string;
}

const SCREEN_RE = /^[a-z][A-Za-z0-9]{0,31}$/;
const LOCATION_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Kiểm target từ renderer (dữ liệu không tin cậy). `undefined` → chỉ focus. Sai dạng → `null`. */
export function parseNavigateTarget(raw: unknown): NavigateTarget | undefined | null {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { screen, location, target, projectId, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof screen !== 'string' || !SCREEN_RE.test(screen)) return null;
  const out: NavigateTarget = { screen };
  if (location !== undefined) {
    if (!isToken(location)) return null;
    out.location = location;
  }
  if (target !== undefined) {
    const card = parseCard(target);
    if (!card) return null;
    out.target = card;
  }
  if (projectId !== undefined) {
    if (!isToken(projectId)) return null;
    out.projectId = projectId;
  }
  return out;
}

function isToken(v: unknown): v is string {
  return typeof v === 'string' && LOCATION_RE.test(v);
}

const CARD_KINDS = new Set<unknown>(['approval', 'provider', 'card', 'draft'] satisfies NavigateCard['kind'][]);

function parseCard(raw: unknown): NavigateCard | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { kind, id, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !CARD_KINDS.has(kind)  || !isToken(id)) return null;
  return { kind: kind as NavigateCard['kind'], id };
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
