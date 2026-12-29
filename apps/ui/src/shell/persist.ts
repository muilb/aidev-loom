// Lưu / khôi phục bố cục (F16 §6, R3, R4, R10; AC-16-07): trạng thái khung ↔ nhóm `ui.*` của `settings`.
// Khung là nơi duy nhất ghi `lastScreen`, `selectedProjectId`, `sidebar` và object `ui.<màn>` (`sessions`, `projects`,
// `settings`, `workflows`, `memory`, `audit`). `collapsedProjects`, `lastWorkflow` là khoá riêng của màn khác — khung không gửi.
import { ScreenSchema, SettingsCategorySchema, type ProjectWindow, type Screen, type UiSettings } from '@aidev/contracts';
import { DEFAULT_SCREEN, isScreenId, SCREEN_IDS, type ScreenId } from '../screens/registry.ts';
import { clampSidebarWidth, initialShellState, isPendingObject, type ShellState, type SidebarState } from './layout-state.ts';

/** UI dùng `needsYou`, contracts dùng `needs-you`; các màn khác trùng tên. */
export function toSettingsScreen(id: ScreenId): Screen {
  return id === 'needsYou' ? 'needs-you' : id;
}

/** `null`: màn đã khai báo ở contracts nhưng bản UI này chưa có (Bảng việc, F17). */
function screenFrom(s: Screen): ScreenId | null {
  if (s === 'needs-you') return 'needsYou';
  return isScreenId(s) ? s : null;
}

export function fromSettingsScreen(s: Screen): ScreenId {
  return screenFrom(s) ?? DEFAULT_SCREEN;
}

export type UiPatch = Pick<UiSettings, 'lastScreen' | 'selectedProjectId' | 'sidebar' | 'sessions' | 'projects' | 'settings' | 'workflows' | 'memory' | 'audit'>;

function sidebarFrom(saved: UiSettings['sidebar']): Partial<Record<ScreenId, SidebarState>> {
  const sidebar: Partial<Record<ScreenId, SidebarState>> = {};
  for (const [k, v] of Object.entries(saved)) {
    const parsed = ScreenSchema.safeParse(k);
    const id = parsed.success ? screenFrom(parsed.data) : null;
    if (id && v) sidebar[id] = { width: clampSidebarWidth(v.width), hidden: v.hidden };
  }
  return sidebar;
}

function sidebarPatch(state: ShellState): UiPatch['sidebar'] {
  const sidebar: UiPatch['sidebar'] = {};
  for (const id of SCREEN_IDS) {
    const s = state.sidebar[id];
    if (s) sidebar[toSettingsScreen(id)] = { width: s.width, hidden: s.hidden };
  }
  return sidebar;
}

/** Vị trí cửa sổ project khung ghi (R25). `open` do desktop ghi, khung không gửi. */
export type ProjectWindowPatch = Omit<ProjectWindow, 'open'>;

/** Trạng thái khung của cửa sổ project; `saved` vắng (mở lần đầu) → mặc định. */
export function stateFromProjectWindow(projectId: string, saved: ProjectWindowPatch | undefined, fallback?: ScreenId): ShellState {
  const locations: ShellState['locations'] = { projects: projectId };
  if (saved?.sessions?.openSessionId) locations.sessions = saved.sessions.openSessionId;
  const extras: ShellState['extras'] = {};
  if (saved?.sessions) extras.sessions = { view: saved.sessions.view };
  if (saved?.projects) extras.projects = { tab: saved.projects.tab };
  if (saved?.workflows) extras.workflows = { workflow: saved.workflows.workflow };
  if (saved?.board) extras.board = { hiddenColumns: { [projectId]: saved.board.hiddenColumns } };
  const screen = saved?.lastScreen ? fromSettingsScreen(saved.lastScreen) : fallback;
  return initialShellState(screen, { sidebar: sidebarFrom(saved?.sidebar ?? {}), locations, selectedProjectId: projectId, extras });
}

/** Vị trí cửa sổ project từ trạng thái khung. Màn Settings không mở được ở cửa sổ này (R24). */
export function projectWindowPatchFromState(projectId: string, state: ShellState): ProjectWindowPatch {
  const screen = toSettingsScreen(state.active);
  const openSessionId = openSession(state);
  return {
    ...(screen === 'settings' ? {} : { lastScreen: screen }),
    sidebar: sidebarPatch(state),
    sessions: { view: sessionsView(state.extras.sessions?.view, openSessionId), openSessionId },
    projects: { tab: state.extras.projects?.tab ?? 'overview' },
    workflows: { workflow: state.extras.workflows?.workflow ?? null },
    ...(state.extras.board && { board: { hiddenColumns: state.extras.board.hiddenColumns?.[projectId] ?? [] } }),
  };
}

/** Trạng thái khung từ `ui.*` đã lưu. Id đối tượng đã kiểm tồn tại ở `restoreLayout` (R10). */
export function stateFromSettings(ui: UiSettings): ShellState {
  const locations: ShellState['locations'] = {};
  if (ui.sessions.openSessionId) locations.sessions = ui.sessions.openSessionId;
  if (ui.projects.projectId) locations.projects = ui.projects.projectId;
  locations.settings = ui.settings.category;
  const extras = { sessions: { view: ui.sessions.view }, projects: { tab: ui.projects.tab }, workflows: ui.workflows, memory: ui.memory, audit: ui.audit, board: ui.board };
  return initialShellState(fromSettingsScreen(ui.lastScreen), { sidebar: sidebarFrom(ui.sidebar), locations, selectedProjectId: ui.selectedProjectId, extras });
}

/**
 * Patch `ui.*` từ trạng thái khung — khung là nơi DUY NHẤT ghi `ui.<màn>`: id đối tượng (`useScreenLocation`) gộp
 * với phần riêng của màn (`useScreenExtra`). `sessions.view` luôn khớp session đang mở: `chats` giữ nguyên, còn lại
 * có session → `session`, không có → `empty`.
 */
export function uiPatchFromState(state: ShellState): UiPatch {
  const openSessionId = openSession(state);
  const category = SettingsCategorySchema.safeParse(state.locations.settings);
  return {
    lastScreen: toSettingsScreen(state.active),
    selectedProjectId: state.selectedProjectId,
    sidebar: sidebarPatch(state),
    sessions: { view: sessionsView(state.extras.sessions?.view, openSessionId), openSessionId },
    projects: { projectId: state.locations.projects ?? null, tab: state.extras.projects?.tab ?? 'overview' },
    settings: { category: category.success ? category.data : 'general' },
    // Cả object: engine thay nguyên `ui.<màn>`, thiếu `workflow` là mất workflow đang xem.
    workflows: { projectId: state.extras.workflows?.projectId ?? null, workflow: state.extras.workflows?.workflow ?? null },
    memory: { projectId: state.extras.memory?.projectId ?? null },
    audit: { projectId: state.extras.audit?.projectId ?? null },
    // Vắng = chưa chọn riêng lần nào (F17 §5).
    ...(state.extras.board && { board: { projectId: null, ...state.extras.board } }),
  };
}

/** Session đang mở để lưu; session đang tạo (id tạm) → `null`. */
function openSession(state: ShellState): string | null {
  const id = state.locations.sessions ?? null;
  return isPendingObject(id) ? null : id;
}

function sessionsView(view: UiSettings['sessions']['view'] | undefined, openSessionId: string | null): UiSettings['sessions']['view'] {
  if (view === 'chats') return 'chats';
  return openSessionId ? 'session' : 'empty';
}
