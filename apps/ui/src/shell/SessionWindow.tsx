// Cửa sổ phụ "Mở trong cửa sổ mới" (F16 R12, AC-16-11): chỉ khung chính của màn Sessions với một session + thanh
// trạng thái. Không thanh icon, không sidebar, không banner gián đoạn (dòng báo engine dừng thì có, F16 R29), không lưu bố cục `ui.*` (bố cục là của cửa sổ
// chính). Kết nối engine là của renderer này; desktop gộp subscribe của mọi cửa sổ vào một kết nối (T-16-02, #54).
import { Tooltip } from 'radix-ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useReducer, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../components/RenderGuard.tsx';
import { NewSessionDialogProvider } from '../dialogs/new-session/index.ts';
import { useEngine } from '../engine/EngineProvider.tsx';
import { ShellContext, type ShellApi } from './context.tsx';
import { EngineDownBanner } from './EngineDownBanner.tsx';
import { useLayoutMode } from './layout-mode.ts';
import { initialShellState, shellReducer } from './layout-state.ts';
import { ScreenHost } from './Shell.tsx';
import { StatusBar } from './status/StatusBar.tsx';
import { useGlobalShortcuts } from './useGlobalShortcuts.ts';
import { useOpenOldest } from './useOpenOldest.ts';
import { useShellApi } from './useShellApi.ts';
import { navigateTarget, windowNavBridge } from './window-bridge.ts';
import './shell.css';

export interface SessionWindowProps {
  /** Session của cửa sổ; `null` (id sai) → trang trống của màn Sessions. */
  sessionId: string | null;
}

/** Project của session, để liên kết sang cửa sổ khác tới đúng cửa sổ project (R26). Chung cache với khung session. */
function useSessionProject(sessionId: string | null): string | null {
  const engine = useEngine();
  const q = useQuery({
    queryKey: ['session.get', sessionId],
    queryFn: () => engine.call('session.get', { sessionId: sessionId ?? '' }),
    enabled: sessionId !== null,
  });
  return q.data?.projectId ?? null;
}

export function SessionWindow({ sessionId }: SessionWindowProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(shellReducer, sessionId, (id) =>
    initialShellState('sessions', { locations: { sessions: id } }),
  );
  const layout = useLayoutMode();
  const projectId = useSessionProject(sessionId);
  const base = useShellApi(state, dispatch, layout, { kind: 'session', projectId });
  const api = useMemo<ShellApi>(
    () => ({
      ...base,
      sidebarShown: false,
      // Chỉ màn Sessions sống ở đây; màn khác (phím tắt, liên kết) mở ở cửa sổ chính qua bridge, không có bridge thì bỏ qua.
      navigate: (screen, objectId, target) => {
        if (screen === 'sessions') base.navigate(screen, objectId, target);
        else windowNavBridge()?.focusMain(navigateTarget(screen, objectId, target, projectId));
      },
      toggleSidebar: () => {},
    }),
    [base, projectId],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  useGlobalShortcuts(rootRef, api);
  useOpenOldest(api);

  return (
    <ShellContext.Provider value={api}>
      {/* "Chạy lại" (F03 R1) và "Chạy workflow…" (F04 R7) mở hộp thoại Session mới ngay ở đây; session vừa tạo mở ở cửa
          sổ làm việc của project (cửa sổ này chỉ của một session, R12). Ctrl+N vẫn chỉ có ở cửa sổ chính. */}
      <NewSessionDialogProvider
        onCreated={(s) => {
          const bridge = windowNavBridge();
          if (bridge) bridge.focusMain(navigateTarget('sessions', s.id, undefined, s.projectId));
          else api.navigate('sessions', s.id);
        }}
        onOpenSecurity={() => api.navigate('settings', 'security')}
        onOpenTrust={(projectId) => api.navigate('projects', projectId)}
      >
        <Tooltip.Provider delayDuration={400}>
          <div ref={rootRef} className="shell" data-window="session" data-layout={layout} data-sidebar="hidden">
            <main className="shell-main" data-region="main" tabIndex={-1}>
              <RenderGuard area="banner">
                <EngineDownBanner />
              </RenderGuard>
              <ScreenHost screen="sessions" active sidebarTarget={null} />
            </main>
            <footer className="shell-statusbar" aria-label={t('f16:statusBar.label')} data-region="statusbar" tabIndex={-1}>
              <RenderGuard area="statusbar">
                <StatusBar />
              </RenderGuard>
            </footer>
          </div>
        </Tooltip.Provider>
      </NewSessionDialogProvider>
    </ShellContext.Provider>
  );
}
