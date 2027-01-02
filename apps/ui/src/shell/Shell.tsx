// Khung ứng dụng (F16 R1): thanh icon (48 px) · sidebar · khung chính · thanh trạng thái.
// Cách một màn gắn vào khung: xem `context.tsx`. Cửa sổ hẹp (R15): xem `layout-mode.ts`.
import { Suspense, useCallback, useEffect, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { Tooltip } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../components/RenderGuard.tsx';
import { NewSessionShellBinding } from '../dialogs/new-session/ShellBinding.tsx';
import { getScreen, type ScreenId } from '../screens/registry.ts';
import { ScreenScope, ShellContext, type ShellApi } from './context.tsx';
import { AuditKeyBanner } from './audit/AuditKeyBanner.tsx';
import { AuditKeyProvider } from './audit/AuditKeyProvider.tsx';
import { IconBar } from './IconBar.tsx';
import { DataDirBanner } from './DataDirBanner.tsx';
import { EngineDownBanner } from './EngineDownBanner.tsx';
import { InterruptedBanner } from './InterruptedBanner.tsx';
import { OldDataBanner } from './OldDataBanner.tsx';
import { useLayoutMode } from './layout-mode.ts';
import { initialShellState, shellReducer, sidebarOf, type ShellState } from './layout-state.ts';
import { useProjectWindowApi } from './project-window.ts';
import { SidebarResizer } from './SidebarResizer.tsx';
import { StatusBar } from './status/StatusBar.tsx';
import { useGlobalShortcuts } from './useGlobalShortcuts.ts';
import { openFromMain, useOpenOldest } from './useOpenOldest.ts';
import { usePreloadScreens } from './usePreloadScreens.ts';
import { MAIN_WINDOW, useShellApi } from './useShellApi.ts';
import { useMainWindowNavigation } from './window-bridge.ts';
import './shell.css';

export interface ShellProps {
  initialScreen?: ScreenId;
  /** Trạng thái ban đầu đầy đủ (khôi phục bố cục, test). Ưu tiên hơn `initialScreen`. */
  initialState?: ShellState;
  /** "Hiện nhãn dưới icon" (F16 R2). */
  showIconLabels?: boolean;
  /** Gọi mỗi khi trạng thái khung đổi (lưu bố cục `ui.*`, T-16-09). */
  onStateChange?(state: ShellState): void;
  /** Cửa sổ của một project (F16 §4.9): khoá theo project này. Vắng = cửa sổ chính. */
  projectId?: string | undefined;
}

const SIDEBAR_ID = 'shell-sidebar';

export function Shell({ initialScreen, initialState, showIconLabels = false, onStateChange, projectId }: ShellProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(shellReducer, initialState ?? initialShellState(initialScreen));
  const targets = useSidebarTargets();
  const layout = useLayoutMode();
  const api = useProjectWindowApi(useShellApi(state, dispatch, layout, projectId === undefined ? MAIN_WINDOW : { kind: 'project', projectId }));
  const rootRef = useRef<HTMLDivElement>(null);
  useGlobalShortcuts(rootRef, api);
  useOpenOldest(api);
  usePreloadScreens(state.active);
  // Nhận điều hướng từ cửa sổ khác (focusMain → onNavigate, R12, R26) và từ thông báo OS (R11).
  useMainWindowNavigation((nav) => openFromMain(api, nav));
  const onChange = useRef(onStateChange);
  onChange.current = onStateChange;
  useEffect(() => void onChange.current?.(state), [state]);

  const active = getScreen(state.active);
  const shown = api.sidebarShown;
  const overlay = layout !== 'wide';
  const sidebar = sidebarOf(state, state.active);
  const overlayClose = useOverlayClose(api, rootRef);

  return (
    <ShellContext.Provider value={api}>
      {/* Khoá audit (F12 R12b): banner + Settings › Bảo mật dùng chung một hộp "Tạo khoá mới" (useAuditKeyReset). */}
      <AuditKeyProvider>
        {/* Hộp thoại Session mới (F02, luồng D): lệnh `session.new` (Ctrl+N, nút + của sidebar); màn mở bằng `useNewSessionDialog()`. */}
        <NewSessionShellBinding>
          <Tooltip.Provider delayDuration={400}>
            <div ref={rootRef} className="shell" data-window={api.windowKind} data-layout={layout} data-sidebar={shown ? 'visible' : 'hidden'} onKeyDown={overlayClose.onKeyDown}>
              <IconBar showLabels={showIconLabels} />
              <aside
                id={SIDEBAR_ID}
                className="shell-sidebar"
                aria-label={t(active.labelKey)}
                data-region="sidebar"
                tabIndex={-1}
                hidden={!shown}
                style={{ width: sidebar.width }}
              >
                <div className="shell-sidebar-title" aria-hidden="true">
                  {t(active.labelKey)}
                </div>
                {state.visited.map((id) => (
                  <div key={id} ref={targets.ref(id)} className="shell-sidebar-content" hidden={id !== state.active} data-screen={id} />
                ))}
              </aside>
              {shown && !overlay ? (
                <SidebarResizer width={sidebar.width} controls={SIDEBAR_ID} onResize={(width) => dispatch({ type: 'setSidebarWidth', screen: state.active, width })} />
              ) : null}
              <main className="shell-main" data-region="main" tabIndex={-1} onPointerDown={overlayClose.onMainPointerDown}>
                <RenderGuard area="banner">
                  <EngineDownBanner />
                  <AuditKeyBanner />
                  {api.windowKind === 'main' ? <OldDataBanner /> : null}
                  {api.windowKind === 'main' ? <DataDirBanner /> : null}
                  {api.windowKind === 'main' ? <InterruptedBanner /> : null}
                </RenderGuard>
                {state.visited.map((id) => (
                  <ScreenHost key={id} screen={id} active={id === state.active} sidebarTarget={targets.get(id)} />
                ))}
              </main>
              <footer className="shell-statusbar" aria-label={t('f16:statusBar.label')} data-region="statusbar" tabIndex={-1}>
                <RenderGuard area="statusbar">
                  <StatusBar />
                </RenderGuard>
              </footer>
            </div>
          </Tooltip.Provider>
        </NewSessionShellBinding>
      </AuditKeyProvider>
    </ShellContext.Provider>
  );
}

/**
 * Lớp phủ (R15): Esc trong sidebar đóng, bấm ra khung chính đóng. Nội dung sidebar gắn bằng portal (`ScreenSidebar`) nên sự
 * kiện của nó nổi lên theo cây React, qua khung chính chứ không qua sidebar: xét vị trí DOM của phần tử (T-16-51).
 */
function useOverlayClose(api: ShellApi, rootRef: RefObject<HTMLElement | null>) {
  const open = api.layout !== 'wide' && api.sidebarShown;
  return {
    onMainPointerDown: (e: PointerEvent<HTMLElement>): void => {
      if (open && e.currentTarget.contains(e.target as Node)) api.toggleSidebar(true);
    },
    onKeyDown: (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !open || e.defaultPrevented || !(e.target as Element).closest('[data-region="sidebar"]')) return;
      e.stopPropagation();
      api.toggleSidebar(true);
      rootRef.current?.querySelector<HTMLElement>('[data-region-focus]')?.focus();
    },
  };
}

/** Một màn trong khung chính; màn không mở thì ẩn nhưng vẫn sống (R4). */
export function ScreenHost({ screen, active, sidebarTarget }: { screen: ScreenId; active: boolean; sidebarTarget: HTMLElement | null }): ReactNode {
  const { t } = useTranslation();
  const Screen = getScreen(screen).component;
  return (
    <div className="shell-screen" hidden={!active} data-screen={screen}>
      <ScreenScope screen={screen} sidebarTarget={sidebarTarget}>
        <RenderGuard area="screen">
          <Suspense fallback={<p role="status">{t('common:status.loading')}</p>}>
            <Screen />
          </Suspense>
        </RenderGuard>
      </ScreenScope>
    </div>
  );
}

/** Ô sidebar DOM của từng màn (đích portal của `<ScreenSidebar>`), callback ref ổn định theo màn. */
function useSidebarTargets() {
  const [els, setEls] = useState<Partial<Record<ScreenId, HTMLElement | undefined>>>({});
  const refs = useRef(new Map<ScreenId, (el: HTMLElement | null) => void>());
  const ref = useCallback((screen: ScreenId) => {
    let cb = refs.current.get(screen);
    if (!cb) {
      cb = (el) =>
        setEls((prev) => {
          if ((prev[screen] ?? null) === el) return prev;
          return { ...prev, [screen]: el ?? undefined };
        });
      refs.current.set(screen, cb);
    }
    return cb;
  }, []);
  return { ref, get: (screen: ScreenId): HTMLElement | null => els[screen] ?? null };
}
