// `ShellApi` cho context (xem context.tsx): hàm ổn định, object đổi khi state đổi.
// Cửa sổ hẹp (R15): sidebar là lớp phủ — "ẩn / hiện" đổi lớp phủ thay vì trạng thái ẩn đã nhớ của màn.
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ScreenTarget, ShellApi } from './context.tsx';
import type { LayoutMode } from './layout-mode.ts';
import { canGoBack, canGoForward, isSidebarVisible, type ShellAction, type ShellState } from './layout-state.ts';
import { getScreen } from '../screens/registry.ts';

/** Loại cửa sổ và project của nó (xem `ShellApi`). */
export interface ShellWindow {
  kind: ShellApi['windowKind'];
  projectId: string | null;
}
export const MAIN_WINDOW: ShellWindow = { kind: 'main', projectId: null };

export function useShellApi(state: ShellState, dispatch: (action: ShellAction) => void, layout: LayoutMode, { kind: windowKind, projectId: windowProjectId }: ShellWindow = MAIN_WINDOW): ShellApi {
  const commands = useRef(new Map<string, Array<() => void>>());
  const [overlayOpen, setOverlayOpen] = useState(false);
  // Ngoài reducer: đích tạm không thuộc trạng thái được lưu (R10) hay lịch sử (R9).
  const [target, setTarget] = useState<ScreenTarget | null>(null);
  const consumeTarget = useCallback((read: ScreenTarget) => setTarget((cur) => (cur === read ? null : cur)), []);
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
      windowProjectId,
      layout,
      sidebarShown,
      activeScreen: state.active,
      selectedProjectId: state.selectedProjectId,
      canGoBack: canGoBack(state),
      canGoForward: canGoForward(state),
      target,
      consumeTarget,
      navigate: (screen, objectId, to) => {
        setTarget(to ? { ...to } : null);
        // Lớp phủ đóng khi chọn xong (vd. bấm một session trong cây).
        if (overlay) setOverlayOpen(false);
        dispatch({ type: 'navigate', screen, objectId });
      },
      settlePending: (screen, from, to) => dispatch({ type: 'settlePending', screen, from, to }),
      selectProject: (projectId) => dispatch({ type: 'selectProject', projectId }),
      setExtra: (patch) => dispatch({ type: 'setExtra', patch }),
      toggleSidebar: (hidden) => {
        if (overlay) setOverlayOpen((open) => (hidden === undefined ? !open : !hidden));
        else dispatch({ type: 'toggleSidebar', hidden });
      },
      back: () => {
        setTarget(null);
        dispatch({ type: 'back' });
      },
      forward: () => {
        setTarget(null);
        dispatch({ type: 'forward' });
      },
      registerCommand,
      runCommand,
    }),
    [state, target, consumeTarget, windowKind, windowProjectId, layout, sidebarShown, overlay, dispatch, registerCommand, runCommand],
  );
}
