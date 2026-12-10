// API của khung cho các màn (C2, D…). Một màn gắn vào khung bằng:
//   - component mặc định của `screens/<màn>/index.tsx` → khung chính;
//   - `<ScreenSidebar>…</ScreenSidebar>` (render ở bất kỳ đâu trong màn) → nội dung sidebar của màn đó;
//   - `useScreenLocation()` / `useShell().navigate(màn, id)` → đối tượng đang mở (session, project…), khung nhớ theo
//     màn (R4), ghi lịch sử lùi / tiến (R9) và lưu bố cục (R10);
//   - `useShell().selectProject(id)` → project đang chọn (R5).
// Màn được giữ sống (ẩn) khi chuyển màn khác, nên state cục bộ của màn (cuộn, ô nhập, bộ lọc) còn nguyên (R4).
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ScreenId } from '../screens/registry.ts';
import type { ShellState } from './layout-state.ts';

export interface ShellApi {
  readonly state: ShellState;
  /** Màn đang mở. */
  readonly activeScreen: ScreenId;
  readonly selectedProjectId: string | null;
  /** Mở một màn; `objectId` (session, project…) vắng = giữ đối tượng đang mở của màn đó, `null` = trang trống. */
  navigate(screen: ScreenId, objectId?: string | null): void;
  /** Đổi project đang chọn (R5). */
  selectProject(projectId: string | null): void;
  /** Ẩn / hiện sidebar của màn đang mở (R3); `hidden` vắng = đảo. */
  toggleSidebar(hidden?: boolean): void;
}

export const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const api = useContext(ShellContext);
  if (!api) throw new Error('useShell() outside <Shell>');
  return api;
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

/** Nội dung sidebar của màn (R2 cột "Sidebar"). Render qua portal vào vùng sidebar của khung. */
export function ScreenSidebar({ children }: { children: ReactNode }) {
  const { sidebarTarget } = useScreenScope('<ScreenSidebar>');
  return sidebarTarget ? createPortal(children, sidebarTarget) : null;
}
