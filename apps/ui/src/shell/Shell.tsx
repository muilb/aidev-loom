// Khung ứng dụng (F16 R1): thanh icon (48 px) · sidebar · khung chính · thanh trạng thái.
// Cách một màn gắn vào khung: xem `context.tsx`.
import { Suspense, useCallback, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Tooltip } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { getScreen, type ScreenId } from '../screens/registry.ts';
import { ScreenScope, ShellContext, type ShellApi } from './context.tsx';
import { IconBar } from './IconBar.tsx';
import {
  canGoBack,
  canGoForward,
  initialShellState,
  isSidebarVisible,
  shellReducer,
  sidebarOf,
  type ShellAction,
  type ShellState,
} from './layout-state.ts';
import { SidebarResizer } from './SidebarResizer.tsx';
import { StatusBar } from './status/StatusBar.tsx';
import { useGlobalShortcuts } from './useGlobalShortcuts.ts';
import './shell.css';

export interface ShellProps {
  initialScreen?: ScreenId;
  /** Trạng thái ban đầu đầy đủ (khôi phục bố cục, test). Ưu tiên hơn `initialScreen`. */
  initialState?: ShellState;
  /** "Hiện nhãn dưới icon" (F16 R2). */
  showIconLabels?: boolean;
}

const SIDEBAR_ID = 'shell-sidebar';

export function Shell({ initialScreen, initialState, showIconLabels = false }: ShellProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(shellReducer, initialState ?? initialShellState(initialScreen));
  const targets = useSidebarTargets();
  const api = useShellApi(state, dispatch);
  const rootRef = useRef<HTMLDivElement>(null);
  useGlobalShortcuts(rootRef, api);

  const active = getScreen(state.active);
  const sidebarVisible = isSidebarVisible(state);
  const sidebar = sidebarOf(state, state.active);

  return (
    <ShellContext.Provider value={api}>
      <Tooltip.Provider delayDuration={400}>
        <div ref={rootRef} className="shell" data-sidebar={sidebarVisible ? 'visible' : 'hidden'}>
          <IconBar showLabels={showIconLabels} />
          <aside
            id={SIDEBAR_ID}
            className="shell-sidebar"
            aria-label={t(active.labelKey)}
            data-region="sidebar"
            tabIndex={-1}
            hidden={!sidebarVisible}
            style={{ width: sidebar.width }}
          >
            <div className="shell-sidebar-title" aria-hidden="true">
              {t(active.labelKey)}
            </div>
            {state.visited.map((id) => (
              <div key={id} ref={targets.ref(id)} className="shell-sidebar-content" hidden={id !== state.active} data-screen={id} />
            ))}
          </aside>
          {sidebarVisible ? (
            <SidebarResizer width={sidebar.width} controls={SIDEBAR_ID} onResize={(width) => dispatch({ type: 'setSidebarWidth', screen: state.active, width })} />
          ) : null}
          <main className="shell-main" data-region="main" tabIndex={-1}>
            {state.visited.map((id) => (
              <ScreenHost key={id} screen={id} active={id === state.active} sidebarTarget={targets.get(id)} />
            ))}
          </main>
          <footer className="shell-statusbar" aria-label={t('f16:statusBar.label')} data-region="statusbar" tabIndex={-1}>
            <StatusBar />
          </footer>
        </div>
      </Tooltip.Provider>
    </ShellContext.Provider>
  );
}

type Dispatch = (action: ShellAction) => void;

/** `ShellApi` cho context: hàm ổn định, đổi object khi state đổi. */
function useShellApi(state: ShellState, dispatch: Dispatch): ShellApi {
  const commands = useRef(new Map<string, Array<() => void>>());
  const registerCommand = useCallback((id: string, run: () => void) => {
    const list = commands.current.get(id) ?? [];
    commands.current.set(id, [...list, run]);
    return () => {
      const cur = commands.current.get(id) ?? [];
      commands.current.set(
        id,
        cur.filter((f) => f !== run),
      );
    };
  }, []);
  const runCommand = useCallback((id: string) => {
    const run = commands.current.get(id)?.at(-1);
    run?.();
    return run !== undefined;
  }, []);
  return useMemo<ShellApi>(
    () => ({
      state,
      activeScreen: state.active,
      selectedProjectId: state.selectedProjectId,
      canGoBack: canGoBack(state),
      canGoForward: canGoForward(state),
      navigate: (screen, objectId) => dispatch({ type: 'navigate', screen, objectId }),
      selectProject: (projectId) => dispatch({ type: 'selectProject', projectId }),
      toggleSidebar: (hidden) => dispatch({ type: 'toggleSidebar', hidden }),
      back: () => dispatch({ type: 'back' }),
      forward: () => dispatch({ type: 'forward' }),
      registerCommand,
      runCommand,
    }),
    [state, dispatch, registerCommand, runCommand],
  );
}

/** Một màn trong khung chính; màn không mở thì ẩn nhưng vẫn sống (R4). */
function ScreenHost({ screen, active, sidebarTarget }: { screen: ScreenId; active: boolean; sidebarTarget: HTMLElement | null }): ReactNode {
  const { t } = useTranslation();
  const Screen = getScreen(screen).component;
  return (
    <div className="shell-screen" hidden={!active} data-screen={screen}>
      <ScreenScope screen={screen} sidebarTarget={sidebarTarget}>
        <Suspense fallback={<p role="status">{t('common:status.loading')}</p>}>
          <Screen />
        </Suspense>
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
