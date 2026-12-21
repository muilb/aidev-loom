// Trạng thái khung (F16 R1–R5, R9): màn đang mở, màn đã mở (giữ sống để nhớ vị trí, R4), sidebar theo màn (R3),
// đối tượng đang mở của từng màn (R4), project đang chọn (R5) và lịch sử lùi / tiến (R9). Reducer thuần.
import type { UiSettings } from '@aidev/contracts';
import { DEFAULT_SCREEN, screenHasSidebar, type ScreenId } from '../screens/ids.ts';

/** F16 R3: sidebar kéo rộng 200–480 px. */
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 480;
export const SIDEBAR_DEFAULT_WIDTH = 280;
/** F16 R9: tối đa 50 mục lịch sử. */
export const HISTORY_LIMIT = 50;

export interface SidebarState {
  width: number;
  hidden: boolean;
}

export const DEFAULT_SIDEBAR: SidebarState = { width: SIDEBAR_DEFAULT_WIDTH, hidden: false };

/** Một vị trí đã mở: màn + đối tượng (R9). */
export interface ShellLocation {
  screen: ScreenId;
  objectId: string | null;
}

/**
 * Phần vị trí riêng của từng màn, lưu trong `ui.<màn>` cùng id đối tượng (F16 §6). Khung là nơi DUY NHẤT ghi
 * `ui.<màn>`; màn chỉ đặt phần này qua `useScreenExtra`. Thêm màn = thêm khoá ở đây + ánh xạ ở `persist.ts`.
 */
export interface ScreenExtraMap {
  /** `chats` = danh sách chat (F04); `session` / `empty` khung tự suy từ session đang mở khi màn chưa đặt. */
  sessions: { view: UiSettings['sessions']['view'] };
  /** Tab chi tiết project (F12 R23). */
  projects: { tab: UiSettings['projects']['tab'] };
  /** Project riêng của màn (R5), đọc / đổi bằng `useScreenProject`; `null` = theo project đang chọn. */
  workflows: UiSettings['workflows'];
  memory: UiSettings['memory'];
  audit: UiSettings['audit'];
}
/** Màn có project riêng (R5, T-16-19). */
export const PROJECT_SCREENS = ['workflows', 'memory', 'audit'] as const;
export type ProjectScreen = (typeof PROJECT_SCREENS)[number];
export const isProjectScreen = (s: ScreenId): s is ProjectScreen => (PROJECT_SCREENS as readonly ScreenId[]).includes(s);
export type ExtraScreen = keyof ScreenExtraMap;
export type ScreenExtras = { [S in ExtraScreen]?: Partial<ScreenExtraMap[S]> };

export interface ShellHistory {
  entries: ShellLocation[];
  index: number;
}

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
  history: ShellHistory;
  /** Phần vị trí riêng của màn ngoài đối tượng đang mở (lưu cùng `ui.<màn>`, R4) — màn đặt qua `useScreenExtra`. */
  extras: ScreenExtras;
}

export type ShellAction =
  /** Mở màn; `objectId` vắng = giữ đối tượng đang mở của màn đó. */
  | { type: 'navigate'; screen: ScreenId; objectId?: string | null }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'setSidebarWidth'; screen: ScreenId; width: number }
  /** Ẩn / hiện sidebar của màn (mặc định màn đang mở); `hidden` vắng = đảo. */
  | { type: 'toggleSidebar'; screen?: ScreenId; hidden?: boolean }
  | { type: 'selectProject'; projectId: string | null }
  | { type: 'setExtra'; patch: ScreenExtras };

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export function initialShellState(
  screen: ScreenId = DEFAULT_SCREEN,
  init: Partial<Pick<ShellState, 'sidebar' | 'locations' | 'selectedProjectId' | 'extras'>> = {},
): ShellState {
  const locations = init.locations ?? {};
  return {
    active: screen,
    visited: [screen],
    sidebar: init.sidebar ?? {},
    locations,
    selectedProjectId: init.selectedProjectId ?? null,
    extras: init.extras ?? {},
    history: { entries: [{ screen, objectId: locations[screen] ?? null }], index: 0 },
  };
}

export function sidebarOf(state: ShellState, screen: ScreenId): SidebarState {
  return state.sidebar[screen] ?? DEFAULT_SIDEBAR;
}

/** Màn có sidebar (R2: Cần bạn không có) và sidebar đang hiện. */
export function isSidebarVisible(state: ShellState, screen: ScreenId = state.active): boolean {
  return screenHasSidebar(screen) && !sidebarOf(state, screen).hidden;
}

export function canGoBack(state: ShellState): boolean {
  return state.history.index > 0;
}

export function canGoForward(state: ShellState): boolean {
  return state.history.index < state.history.entries.length - 1;
}

/** Đặt màn + đối tượng đang mở, không đụng lịch sử. */
function applyLocation(state: ShellState, loc: ShellLocation): ShellState {
  const visited = state.visited.includes(loc.screen) ? state.visited : [...state.visited, loc.screen];
  const locations = (state.locations[loc.screen] ?? null) === loc.objectId ? state.locations : { ...state.locations, [loc.screen]: loc.objectId };
  if (loc.screen === state.active && visited === state.visited && locations === state.locations) return state;
  return { ...state, active: loc.screen, visited, locations };
}

/** Ghi vị trí mới sau vị trí hiện tại (bỏ nhánh "tiến"), giữ tối đa 50 mục (R9). */
function pushHistory(history: ShellHistory, loc: ShellLocation): ShellHistory {
  const cur = history.entries[history.index];
  if (cur && cur.screen === loc.screen && cur.objectId === loc.objectId) return history;
  const entries = [...history.entries.slice(0, history.index + 1), loc].slice(-HISTORY_LIMIT);
  return { entries, index: entries.length - 1 };
}

function stepHistory(state: ShellState, delta: -1 | 1): ShellState {
  const index = state.history.index + delta;
  const loc = state.history.entries[index];
  if (!loc) return state;
  return { ...applyLocation(state, loc), history: { ...state.history, index } };
}

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case 'navigate': {
      const objectId = action.objectId === undefined ? (state.locations[action.screen] ?? null) : action.objectId;
      const loc = { screen: action.screen, objectId };
      const next = applyLocation(state, loc);
      const history = pushHistory(state.history, loc);
      return next === state && history === state.history ? state : { ...next, history };
    }
    case 'back':
      return stepHistory(state, -1);
    case 'forward':
      return stepHistory(state, 1);
    case 'setSidebarWidth': {
      const cur = sidebarOf(state, action.screen);
      const width = clampSidebarWidth(action.width);
      if (width === cur.width) return state;
      return { ...state, sidebar: { ...state.sidebar, [action.screen]: { ...cur, width } } };
    }
    case 'toggleSidebar': {
      const screen = action.screen ?? state.active;
      if (!screenHasSidebar(screen)) return state;
      const cur = sidebarOf(state, screen);
      const hidden = action.hidden ?? !cur.hidden;
      if (hidden === cur.hidden) return state;
      return { ...state, sidebar: { ...state.sidebar, [screen]: { ...cur, hidden } } };
    }
    case 'selectProject':
      return state.selectedProjectId === action.projectId ? state : { ...state, selectedProjectId: action.projectId };
    case 'setExtra': {
      let extras = state.extras;
      for (const [screen, patch] of Object.entries(action.patch) as [ExtraScreen, object | undefined][]) {
        if (!patch) continue;
        const cur = extras[screen] ?? {};
        if (Object.entries(patch).every(([k, v]) => (cur as Record<string, unknown>)[k] === v)) continue;
        extras = { ...extras, [screen]: { ...cur, ...patch } };
      }
      return extras === state.extras ? state : { ...state, extras };
    }
  }
}
