// `ShellApi` cho context (xem context.tsx): hàm ổn định, object đổi khi state đổi.
// Cửa sổ hẹp (R15): sidebar là lớp phủ — "ẩn / hiện" đổi lớp phủ thay vì trạng thái ẩn đã nhớ của màn.
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ShellApi } from './context.tsx';
import type { LayoutMode } from './layout-mode.ts';
import { canGoBack, canGoForward, isSidebarVisible, type ShellAction, type ShellState } from './layout-state.ts';
import { getScreen } from '../screens/registry.ts';

export function useShellApi(state: ShellState, dispatch: (action: ShellAction) => void, layout: LayoutMode, windowKind: ShellApi['windowKind'] = 'main'): ShellApi {
  const commands = useRef(new Map<string, Array<() => void>>());
  const [overlayOpen, setOverlayOpen] = useState(false);
  const registerCommand = useCallback((id: string, run: () => void) => {
    commands.current.set(id, [...(commands.current.get(id) ?? []), run]);
    return () => {
      commands.current.set(
        id,
        (commands.current.get(id) ?? []).filter((f) => f !== run),
      );
    };
  }, []);
  const runCommand = useCallback((id: string) => {
    const run = commands.current.get(id)?.at(-1);
    run?.();
    return run !== undefined;
  }, []);

  const overlay = layout !== 'wide';
  const sidebarShown = overlay ? overlayOpen && getScreen(state.active).hasSidebar : isSidebarVisible(state);

  return useMemo<ShellApi>(
    () => ({
      state,
      windowKind,
      layout,
      sidebarShown,
      activeScreen: state.active,
      selectedProjectId: state.selectedProjectId,
      canGoBack: canGoBack(state),
      canGoForward: canGoForward(state),
      navigate: (screen, objectId) => {
        // Lớp phủ đóng khi chọn xong (vd. bấm một session trong cây).
        if (overlay) setOverlayOpen(false);
        dispatch({ type: 'navigate', screen, objectId });
      },
      selectProject: (projectId) => dispatch({ type: 'selectProject', projectId }),
      setExtra: (patch) => dispatch({ type: 'setExtra', patch }),
      toggleSidebar: (hidden) => {
        if (overlay) setOverlayOpen((open) => (hidden === undefined ? !open : !hidden));
        else dispatch({ type: 'toggleSidebar', hidden });
      },
      back: () => dispatch({ type: 'back' }),
      forward: () => dispatch({ type: 'forward' }),
      registerCommand,
      runCommand,
    }),
    [state, windowKind, layout, sidebarShown, overlay, dispatch, registerCommand, runCommand],
  );
}
