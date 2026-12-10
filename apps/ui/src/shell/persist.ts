// Lưu / khôi phục bố cục (F16 §6, R3, R4, R10; AC-16-07): trạng thái khung ↔ nhóm `ui.*` của `settings`.
// Khung chỉ ghi phần của mình: `lastScreen`, `selectedProjectId`, `sidebar`, `sessions`, `projects`, `settings`.
// `collapsedProjects`, `lastWorkflow` do màn khác ghi — không gửi (patch theo khoá cấp một của `ui`).
import { ScreenSchema, SettingsCategorySchema, type Screen, type UiSettings } from '@aidev/contracts';
import { SCREEN_IDS, type ScreenId } from '../screens/registry.ts';
import { clampSidebarWidth, initialShellState, type ShellState, type SidebarState } from './layout-state.ts';

/** UI dùng `needsYou`, contracts dùng `needs-you`; các màn khác trùng tên. */
export function toSettingsScreen(id: ScreenId): Screen {
  return id === 'needsYou' ? 'needs-you' : id;
}

export function fromSettingsScreen(s: Screen): ScreenId {
  return s === 'needs-you' ? 'needsYou' : s;
}

export type UiPatch = Pick<UiSettings, 'lastScreen' | 'selectedProjectId' | 'sidebar' | 'sessions' | 'projects' | 'settings'>;

/** Trạng thái khung từ `ui.*` đã lưu. Id đối tượng đã kiểm tồn tại ở `restoreLayout` (R10). */
export function stateFromSettings(ui: UiSettings): ShellState {
  const sidebar: Partial<Record<ScreenId, SidebarState>> = {};
  for (const [k, v] of Object.entries(ui.sidebar)) {
    const parsed = ScreenSchema.safeParse(k);
    if (parsed.success && v) sidebar[fromSettingsScreen(parsed.data)] = { width: clampSidebarWidth(v.width), hidden: v.hidden };
  }
  const locations: ShellState['locations'] = {};
  if (ui.sessions.openSessionId) locations.sessions = ui.sessions.openSessionId;
  if (ui.projects.projectId) locations.projects = ui.projects.projectId;
  locations.settings = ui.settings.category;
  return initialShellState(fromSettingsScreen(ui.lastScreen), { sidebar, locations, selectedProjectId: ui.selectedProjectId });
}

/**
 * Patch `ui.*` từ trạng thái khung. `prev` (giá trị đã lưu) giữ phần thuộc màn khác trong cùng object:
 * `sessions.view = 'chats'` (danh sách chat, F04) và `projects.tab` (F12 R23).
 */
export function uiPatchFromState(state: ShellState, prev: UiSettings | null): UiPatch {
  const sidebar: UiPatch['sidebar'] = {};
  for (const id of SCREEN_IDS) {
    const s = state.sidebar[id];
    if (s) sidebar[toSettingsScreen(id)] = { width: s.width, hidden: s.hidden };
  }
  const openSessionId = state.locations.sessions ?? null;
  const category = SettingsCategorySchema.safeParse(state.locations.settings);
  return {
    lastScreen: toSettingsScreen(state.active),
    selectedProjectId: state.selectedProjectId,
    sidebar,
    sessions: { view: openSessionId ? 'session' : prev?.sessions.view === 'chats' ? 'chats' : 'empty', openSessionId },
    projects: { projectId: state.locations.projects ?? null, tab: prev?.projects.tab ?? 'overview' },
    settings: { category: category.success ? category.data : (prev?.settings.category ?? 'general') },
  };
}
