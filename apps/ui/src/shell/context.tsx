// API của khung cho các màn (C2, D…). Một màn gắn vào khung bằng:
//   - component mặc định của `screens/<màn>/index.tsx` → khung chính;
//   - `<ScreenSidebar>…</ScreenSidebar>` (render ở bất kỳ đâu trong màn) → nội dung sidebar của màn đó;
//   - `<RenderGuard area="main">` quanh khung chính của màn có sidebar: khung chính lỗi lúc vẽ thì sidebar còn dùng được (T-12-72);
//   - `useScreenLocation()` / `useShell().navigate(màn, id)` → đối tượng đang mở (session, project…), khung nhớ theo
//     màn (R4), ghi lịch sử lùi / tiến (R9) và lưu bố cục (R10);
//   - `useScreenTarget(kind, id, run)` → phần tử là đích của lần điều hướng này (thẻ approval, provider…) tự cuộn tới;
//   - `useScreenExtra('projects')` → phần vị trí riêng của màn (tab, view…) lưu cùng `ui.<màn>`;
//   - `useScreenProject()`, `<ScreenProjectSwitcher>`, `<NoProjectGate>` (`screen-project/`) → project riêng của màn Workflows,
//     Memory, Audit (R5);
//   - `useShell().selectProject(id)` → project đang chọn (R5);
//   - `useShortcutCommand('session.new', fn)` → xử lý một phím toàn cục mà khung không tự làm (R13);
//   - ô tìm trong sidebar gắn `data-sidebar-search` → `Ctrl+F` focus vào đó; vùng có phím riêng gắn
//     `data-shortcut-scope="<scope>"` (scope trong `contracts/shortcuts.ts`).
// Màn được giữ sống (ẩn) khi chuyển màn khác, nên state cục bộ của màn (cuộn, ô nhập, bộ lọc) còn nguyên (R4).
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RenderGuard } from '../components/RenderGuard.tsx';
import type { ScreenId } from '../screens/ids.ts';
import type { LayoutMode } from './layout-mode.ts';
import type { ExtraScreen, ScreenExtraMap, ScreenExtras, ShellState } from './layout-state.ts';

/**
 * Đích tạm trong một màn khi điều hướng: thẻ approval (`id` = approval), provider ở Settings › Agent (`id` = provider), thẻ ở Bảng việc,
 * event trong tab Sự kiện của session (`id` = id event; chỉ trong cùng cửa sổ, main chưa nhận loại này).
 * Dùng một lần: không lưu `ui.*`, không vào lịch sử lùi / tiến (R9).
 */
export interface ScreenTarget {
  /** `plan`: màn Lập sprint của project có id này. `draft`: workflow nháp trong một chat, mở ở màn Workflows (F05 R12). */
  kind: 'approval' | 'provider' | 'card' | 'draft' | 'event' | 'plan';
  id: string;
}

export interface ShellApi {
  readonly state: ShellState;
  /**
   * `main`: cửa sổ chính. `session`: cửa sổ phụ "Mở trong cửa sổ mới" (R12) — chỉ khung chính của màn Sessions + thanh
   * trạng thái; không sidebar, không chuyển màn khác, không lưu bố cục. Màn ẩn mục "Mở trong cửa sổ mới" khi ở đây.
   * `project`: cửa sổ của một project (§4.9) — đủ khung như cửa sổ chính nhưng khoá theo `windowProjectId`.
   */
  readonly windowKind: 'main' | 'session' | 'project';
  /** Project của cửa sổ: `project` → project bị khoá; `session` → project của session (`null` = chưa biết / không có); `main` → `null`. */
  readonly windowProjectId: string | null;
  /** Bố cục theo độ rộng cửa sổ (R15). */
  readonly layout: LayoutMode;
  /** Sidebar đang hiện (cạnh khung chính, hoặc lớp phủ đang mở khi cửa sổ hẹp). */
  readonly sidebarShown: boolean;
  /** Màn đang mở. */
  readonly activeScreen: ScreenId;
  readonly selectedProjectId: string | null;
  /** Mở một màn; `objectId` (session, project…) vắng = giữ đối tượng đang mở của màn đó, `null` = trang trống.
   * `target`: chỗ cần tới trong màn, phần tử đọc bằng `useScreenTarget`; lần điều hướng sau xoá đích chưa đọc. */
  navigate(screen: ScreenId, objectId?: string | null, target?: ScreenTarget): void;
  /** Đối tượng đang tạo (id tạm `from`) đã có id thật `to`, thay cả trong lịch sử; `null` = không tạo được, đang xem nó thì về vị trí trước đó. */
  settlePending(screen: ScreenId, from: string, to: string | null): void;
  /** Đích chưa đọc của màn đang mở; object mới cho mỗi lần điều hướng. Màn dùng `useScreenTarget`. */
  readonly target: ScreenTarget | null;
  /** Đánh dấu đích đã đọc. */
  consumeTarget(target: ScreenTarget): void;
  /** Đặt phần vị trí riêng của màn (lưu cùng `ui.<màn>`); dùng `useScreenExtra`. */
  setExtra(patch: ScreenExtras): void;
  /** Đổi project đang chọn (R5). */
  selectProject(projectId: string | null): void;
  /** Ẩn / hiện sidebar của màn đang mở (R3); `hidden` vắng = đảo. */
  toggleSidebar(hidden?: boolean): void;
  /** Lùi / tiến giữa các vị trí đã mở (R9). */
  back(): void;
  forward(): void;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /**
   * Đăng ký xử lý cho một hành động toàn cục mà khung không tự làm (vd. `session.new` → hộp thoại F02,
   * `needsYou.openOldest`). Trả hàm huỷ. Đăng ký sau thắng đăng ký trước.
   */
  registerCommand(id: string, run: () => void): () => void;
  /** Chạy hành động đã đăng ký; `false` nếu chưa ai đăng ký. */
  runCommand(id: string): boolean;
}

export const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const api = useContext(ShellContext);
  if (!api) throw new Error('useShell() outside <Shell>');
  return api;
}

/** Project mà cửa sổ bị khoá theo (F16 R24); `null` = cửa sổ này xem được mọi project. */
export function useLockedProjectId(): string | null {
  const { windowKind, windowProjectId } = useShell();
  return windowKind === 'project' ? windowProjectId : null;
}

interface ScreenScopeValue {
  screen: ScreenId;
  /** Ô sidebar của màn (null tới khi khung gắn DOM). */
  sidebarTarget: HTMLElement | null;
}

const ScreenScopeContext = createContext<ScreenScopeValue | null>(null);

export function ScreenScope({ screen, sidebarTarget, children }: ScreenScopeValue & { children: ReactNode }) {
  return <ScreenScopeContext.Provider value={{ screen, sidebarTarget }}>{children}</ScreenScopeContext.Provider>;
}

function useScreenScope(hook: string): ScreenScopeValue {
  const scope = useContext(ScreenScopeContext);
  if (!scope) throw new Error(`${hook} outside a screen of <Shell>`);
  return scope;
}

/** Id của màn chứa component này. */
export function useScreenId(): ScreenId {
  return useScreenScope('useScreenId()').screen;
}

/**
 * Đối tượng đang mở của màn chứa component (R4): `[id, setId]`. `setId` = `navigate(mànNày, id)` — ghi lịch sử
 * lùi / tiến. `null` = trang trống.
 */
export function useScreenLocation(): [string | null, (objectId: string | null) => void] {
  const { screen } = useScreenScope('useScreenLocation()');
  const shell = useShell();
  return [shell.state.locations[screen] ?? null, (id) => shell.navigate(screen, id)];
}

/**
 * Phần vị trí riêng của màn ngoài đối tượng đang mở (F16 R4, §6): `sessions: {view}`, `projects: {tab}`. Khung là
 * nơi duy nhất ghi `ui.<màn>` — màn gọi `setExtra({ tab: 'agent' })`, khung gộp với id đang mở rồi lưu (gộp 300 ms).
 */
export function useScreenExtra<S extends ExtraScreen>(screen: S): [Partial<ScreenExtraMap[S]>, (patch: Partial<ScreenExtraMap[S]>) => void] {
  const shell = useShell();
  const extra = (shell.state.extras[screen] ?? {}) as Partial<ScreenExtraMap[S]>;
  return [extra, (patch) => shell.setExtra({ [screen]: patch } as ScreenExtras)];
}

/**
 * Chạy `run` (cuộn tới, focus) khi phần tử `kind` + `id` là đích của lần điều hướng vừa rồi, kể cả khi phần tử gắn sau
 * (dữ liệu về muộn). Mỗi lần điều hướng chạy một lần; điều hướng lại tới cùng đích thì chạy lại.
 */
export function useScreenTarget(kind: ScreenTarget['kind'], id: string, run: () => void): void {
  useTargetWhere((t) => t.kind === kind && t.id === id, run);
}

/** Như `useScreenTarget` nhưng nhận mọi `id` của loại này: màn tự mở đích. `null` = màn chưa sẵn, đích đợi tới lúc sẵn. */
export function useAnyScreenTarget(kind: ScreenTarget['kind'] | null, run: (id: string) => void): void {
  useTargetWhere((t) => t.kind === kind, run);
}

function useTargetWhere(matches: (target: ScreenTarget) => boolean, run: (id: string) => void): void {
  const { screen } = useScreenScope('useScreenTarget()');
  const { target, activeScreen, consumeTarget } = useShell();
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  const hit = target !== null && activeScreen === screen && matches(target) ? target : null;
  useEffect(() => {
    if (!hit) return;
    consumeTarget(hit);
    runRef.current(hit.id);
  }, [hit, consumeTarget]);
}

/**
 * Gắn xử lý cho một hành động toàn cục (id trong `contracts/shortcuts.ts`, vd. `session.new`) trong lúc component
 * còn mount. Phím do khung bắt; component không tự nghe `keydown` cho phím toàn cục.
 */
export function useShortcutCommand(id: string, run: () => void): void {
  const { registerCommand } = useShell();
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(() => { return registerCommand(id, () => runRef.current()); }, [id, registerCommand]);
}

/** Nội dung sidebar của màn (R2 cột "Sidebar"). Render qua portal vào vùng sidebar của khung. */
export function ScreenSidebar({ children }: { children: ReactNode }) {
  const { sidebarTarget } = useScreenScope('<ScreenSidebar>');
  return sidebarTarget ? createPortal(<RenderGuard area="sidebar">{children}</RenderGuard>, sidebarTarget) : null;
}
