// Thân màn Sessions (F01 sidebar cây, F03 khung một session, F04 chat + danh sách Chats) gắn vào khung F16 (C1).
// Nạp lười từ index.tsx (tiêu đề màn có ngay, phần nặng — cây, transcript, markdown — tải sau):
// - sidebar: `<ScreenSidebar>` chứa `SessionSidebar` (ô tìm có `data-sidebar-search` cho Ctrl+F);
// - session đang mở = `useScreenLocation()` (khung nhớ, lùi / tiến, lưu `ui.sessions.openSessionId`);
// - đang xem danh sách Chats = `useScreenExtra('sessions').view === 'chats'` (khung lưu `ui.sessions.view`);
// - "+ Thêm project" (AC-01-14): hộp thoại thêm project của F12 → project mới thành project đang chọn, cây đọc lại;
// - lệnh khung: `sessions.showRunning` (bấm Slot, F16 R7) → lọc Đang chạy; `sessions.showFailed` (banner gián đoạn,
//   F16 R20) → lọc Lỗi;
// - cửa sổ phụ (`windowKind === 'session'`, F16 R12): không sidebar, chỉ vẽ khung session đang mở; không có
//   "Mở trong cửa sổ mới";
// - cửa sổ project (`windowKind === 'project'`, F16 R24): cây và Chats chỉ có project của cửa sổ.
import type { Id, TreeFilter } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { useNewSessionDialog } from '../../dialogs/new-session/index.ts';
import { ScreenSidebar, useLockedProjectId, useScreenExtra, useScreenLocation, useShell, useShortcutCommand, type ScreenTarget, type ShellApi } from '../../shell/context.tsx';
import { isPendingObject } from '../../shell/layout-state.ts';
import { navigateTarget, openProjectWindowFn, windowNavBridge } from '../../shell/window-bridge.ts';
import { tabForHealth } from '../projects/model.ts';
import { ChatsList } from './chats/ChatsList.tsx';
import { AddProjectDialog } from './tree/AddProjectDialog.tsx';
import { SessionSidebar } from './tree/SessionSidebar.tsx';
import { PendingSessionView } from './view/PendingSessionView.tsx';
import { SessionView } from './view/SessionView.tsx';

// Id lệnh khung (StatusBar / InterruptedBanner của C1); viết lại ở đây để màn không import component của khung.
const CMD_SESSIONS_SHOW_RUNNING = 'sessions.showRunning';
const CMD_SESSIONS_SHOW_FAILED = 'sessions.showFailed';

interface WindowBridge {
  aidev?: { window?: { openSession?: (sessionId: string) => unknown } };
}

/** "Mở trong cửa sổ mới" (F01 R8, F03 R1d, F16 R12): không có ở cửa sổ phụ; cần bridge Electron có `window.openSession`. */
function openInWindowFn(windowKind: ShellApi['windowKind']): ((sessionId: Id) => void) | undefined {
  if (windowKind === 'session') return undefined;
  const open = (globalThis as WindowBridge).aidev?.window?.openSession;
  return open ? (id) => void open(id) : undefined;
}

/** Cửa sổ phụ chỉ của một session (R12): session khác (cùng project) mở ở cửa sổ làm việc; không có bridge thì mở tại chỗ. */
function openFromSessionWindow(id: Id, projectId: Id | null, openHere: (id: Id) => void): void {
  const bridge = windowNavBridge();
  if (bridge) bridge.focusMain(navigateTarget('sessions', id, undefined, projectId));
  else openHere(id);
}

/** Trang trống (tiêu đề màn là `<h1>` của index.tsx). */
function EmptyState() {
  const { t } = useTranslation('f01');
  return <p className="ss-empty">{t('screen.empty')}</p>;
}

interface MainAreaProps {
  sessionId: Id | null;
  chatsView: boolean;
  onlyProject: Id | undefined;
  openInWindow: ((id: Id) => void) | undefined;
  openSession(id: Id): void;
  eventTarget: ScreenTarget | null;
}

/** Khung chính: session đang mở, danh sách Chats hoặc trang trống. */
function MainArea(props: MainAreaProps) {
  return (
    <RenderGuard area="main" resetKey={props.sessionId ?? String(props.chatsView)}>
      <MainContent {...props} />
    </RenderGuard>
  );
}

function MainContent({ sessionId, chatsView, onlyProject, openInWindow, openSession, eventTarget }: MainAreaProps) {
  if (sessionId !== null && isPendingObject(sessionId)) return <PendingSessionView id={sessionId} />;
  if (sessionId !== null) return <SessionView sessionId={sessionId} onOpenInNewWindow={openInWindow} onOpenSession={openSession} eventTarget={eventTarget} />;
  return chatsView ? <ChatsList onOpen={openSession} onlyProject={onlyProject} /> : <EmptyState />;
}

export default function SessionsBody() {
  const shell = useShell();
  const onlyProject = useLockedProjectId() ?? undefined;
  const [sessionId, setSessionId] = useScreenLocation();
  const [extra, setExtra] = useScreenExtra('sessions');
  const chatsView = extra.view === 'chats';
  const [filter, setFilter] = useState<TreeFilter>('all');
  const [addingProject, setAddingProject] = useState(false);
  const [treeReload, setTreeReload] = useState(0);
  const { open: openNewSession } = useNewSessionDialog();

  const showFilter = (f: TreeFilter) => {
    setFilter(f);
    shell.navigate('sessions');
  };
  useShortcutCommand(CMD_SESSIONS_SHOW_RUNNING, () => showFilter('running'));
  useShortcutCommand(CMD_SESSIONS_SHOW_FAILED, () => showFilter('failed'));

  const openSession = (id: Id) => {
    setExtra({ view: 'session' });
    setSessionId(id);
  };

  if (shell.windowKind === 'session') {
    return sessionId !== null ? <SessionView sessionId={sessionId} onOpenSession={(id) => openFromSessionWindow(id, shell.windowProjectId, setSessionId)} /> : <EmptyState />;
  }

  const openInWindow = openInWindowFn(shell.windowKind);
  const eventTarget = shell.target?.kind === 'event' ? shell.target : null;
  return (
    <>
      <ScreenSidebar>
        <SessionSidebar
          filter={filter}
          onFilterChange={setFilter}
          selectedSessionId={sessionId}
          chatsSelected={sessionId === null && chatsView}
          onOpenSession={(node, projectId) => {
            if (projectId !== null) shell.selectProject(projectId);
            openSession(node.id);
          }}
          onOpenChats={() => {
            setSessionId(null);
            setExtra({ view: 'chats' });
          }}
          onSelectProject={(projectId) => shell.selectProject(projectId)}
          // Nút "+" của thư mục: đưa thẳng project cho hộp thoại, vì lệnh `session.new` (Ctrl+N) đọc project đang chọn của lần vẽ trước.
          onNewSession={(projectId) => {
            if (projectId === null) return void shell.runCommand('session.new');
            shell.selectProject(projectId);
            openNewSession({ projectId });
          }}
          onAddProject={() => setAddingProject(true)}
          reloadKey={treeReload}
          onOpenProjectSettings={(projectId) => shell.navigate('projects', projectId)}
          onOpenProjectHealth={(projectId, health) => {
            // AC-01-10: tab chứa lý do ⚠ đầu tiên (cùng quy tắc với màn Projects, AC-12-30).
            shell.navigate('projects', projectId);
            shell.setExtra({ projects: { tab: tabForHealth(health) } });
          }}
          onOpenInNewWindow={openInWindow && ((node) => openInWindow(node.id))}
          onOpenProjectWindow={openProjectWindowFn(shell)}
          onlyProject={onlyProject}
        />
      </ScreenSidebar>
      {addingProject && (
        <AddProjectDialog
          onClose={() => setAddingProject(false)}
          onAdded={(projectId) => {
            setAddingProject(false);
            shell.selectProject(projectId);
            setTreeReload((n) => n + 1);
          }}
        />
      )}
      <MainArea sessionId={sessionId} chatsView={chatsView} onlyProject={onlyProject} openInWindow={openInWindow} openSession={openSession} eventTarget={eventTarget} />
    </>
  );
}
