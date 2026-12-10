// Trạng thái khung (F16 R1–R5): màn đang mở, màn đã mở (giữ sống để nhớ vị trí, R4), sidebar theo màn (R3),
// đối tượng đang mở của từng màn (R4, R9) và project đang chọn (R5). Reducer thuần — test không cần DOM.
import { DEFAULT_SCREEN, getScreen, type ScreenId } from '../screens/registry.ts';

/** F16 R3: sidebar kéo rộng 200–480 px. */
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 480;
export const SIDEBAR_DEFAULT_WIDTH = 280;

export interface SidebarState {
  width: number;
  hidden: boolean;
}

export const DEFAULT_SIDEBAR: SidebarState = { width: SIDEBAR_DEFAULT_WIDTH, hidden: false };

export interface ShellState {
  active: ScreenId;
  /** Màn đã mở ít nhất một lần, theo thứ tự mở. Khung giữ chúng sống (ẩn) để nhớ vị trí (R4). */
  visited: ScreenId[];
  /** Độ rộng + trạng thái ẩn theo từng màn (R3); vắng = mặc định. */
  sidebar: Partial<Record<ScreenId, SidebarState>>;
  /** Đối tượng đang mở của từng màn (session, project…), `null` = trang trống. */
  locations: Partial<Record<ScreenId, string | null>>;
  /** Project đang chọn (R5). */
  selectedProjectId: string | null;
}

export type ShellAction =
  /** Mở màn; `objectId` vắng = giữ đối tượng đang mở của màn đó. */
  | { type: 'navigate'; screen: ScreenId; objectId?: string | null }
  | { type: 'setSidebarWidth'; screen: ScreenId; width: number }
  /** Ẩn / hiện sidebar của màn (mặc định màn đang mở); `hidden` vắng = đảo. */
  | { type: 'toggleSidebar'; screen?: ScreenId; hidden?: boolean }
  | { type: 'selectProject'; projectId: string | null };

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export function initialShellState(screen: ScreenId = DEFAULT_SCREEN, init: Partial<Omit<ShellState, 'active' | 'visited'>> = {}): ShellState {
  return {
    active: screen,
    visited: [screen],
    sidebar: init.sidebar ?? {},
    locations: init.locations ?? {},
    selectedProjectId: init.selectedProjectId ?? null,
  };
}

export function sidebarOf(state: ShellState, screen: ScreenId): SidebarState {
  return state.sidebar[screen] ?? DEFAULT_SIDEBAR;
}

/** Màn có sidebar (R2: Cần bạn không có) và sidebar đang hiện. */
export function isSidebarVisible(state: ShellState, screen: ScreenId = state.active): boolean {
  return getScreen(screen).hasSidebar && !sidebarOf(state, screen).hidden;
}

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case 'navigate': {
      const { screen, objectId } = action;
      const visited = state.visited.includes(screen) ? state.visited : [...state.visited, screen];
      const locations = objectId === undefined || state.locations[screen] === objectId ? state.locations : { ...state.locations, [screen]: objectId };
      if (screen === state.active && visited === state.visited && locations === state.locations) return state;
      return { ...state, active: screen, visited, locations };
    }
    case 'setSidebarWidth': {
      const cur = sidebarOf(state, action.screen);
      const width = clampSidebarWidth(action.width);
      if (width === cur.width) return state;
      return { ...state, sidebar: { ...state.sidebar, [action.screen]: { ...cur, width } } };
    }
    case 'toggleSidebar': {
      const screen = action.screen ?? state.active;
      if (!getScreen(screen).hasSidebar) return state;
      const cur = sidebarOf(state, screen);
      const hidden = action.hidden ?? !cur.hidden;
      if (hidden === cur.hidden) return state;
      return { ...state, sidebar: { ...state.sidebar, [screen]: { ...cur, hidden } } };
    }
    case 'selectProject':
      return state.selectedProjectId === action.projectId ? state : { ...state, selectedProjectId: action.projectId };
  }
}
