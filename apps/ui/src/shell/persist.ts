// Lưu / khôi phục bố cục (F16 §6, R3, R4, R10; AC-16-07): trạng thái khung ↔ nhóm `ui.*` của `settings`.
// Khung là nơi duy nhất ghi `lastScreen`, `selectedProjectId`, `sidebar` và object `ui.<màn>` (`sessions`, `projects`,
// `settings`, `workflows`, `memory`, `audit`). `collapsedProjects`, `lastWorkflow` là khoá riêng của màn khác — khung không gửi.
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

export type UiPatch = Pick<UiSettings, 'lastScreen' | 'selectedProjectId' | 'sidebar' | 'sessions' | 'projects' | 'settings' | 'workflows' | 'memory' | 'audit'>;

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
  const extras = { sessions: { view: ui.sessions.view }, projects: { tab: ui.projects.tab }, workflows: ui.workflows, memory: ui.memory, audit: ui.audit };
  return initialShellState(fromSettingsScreen(ui.lastScreen), { sidebar, locations, selectedProjectId: ui.selectedProjectId, extras });
}

/**
 * Patch `ui.*` từ trạng thái khung — khung là nơi DUY NHẤT ghi `ui.<màn>`: id đối tượng (`useScreenLocation`) gộp
 * với phần riêng của màn (`useScreenExtra`). `sessions.view` luôn khớp session đang mở: `chats` giữ nguyên, còn lại
 * có session → `session`, không có → `empty`.
 */
export function uiPatchFromState(state: ShellState): UiPatch {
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
    sessions: { view: sessionsView(state.extras.sessions?.view, openSessionId), openSessionId },
    projects: { projectId: state.locations.projects ?? null, tab: state.extras.projects?.tab ?? 'overview' },
    settings: { category: category.success ? category.data : 'general' },
    // Cả object: engine thay nguyên `ui.<màn>`, thiếu `workflow` là mất workflow đang xem.
    workflows: { projectId: state.extras.workflows?.projectId ?? null, workflow: state.extras.workflows?.workflow ?? null },
    memory: { projectId: state.extras.memory?.projectId ?? null },
    audit: { projectId: state.extras.audit?.projectId ?? null },
  };
}

function sessionsView(view: UiSettings['sessions']['view'] | undefined, openSessionId: string | null): UiSettings['sessions']['view'] {
  if (view === 'chats') return 'chats';
  return openSessionId ? 'session' : 'empty';
}
