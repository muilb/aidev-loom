// Khung có lưu / khôi phục bố cục (F16 R10, AC-16-07): đọc `settings.get` lúc mở, kiểm session / project đã lưu
// còn tồn tại, dựng khung; mỗi khi bố cục đổi thì ghi `settings.update({ ui })` (gộp 300 ms, ghi nốt khi đóng).
// Cửa sổ project (R25) đọc và ghi riêng ở `ui.projectWindows[projectId]`, không đụng vị trí của cửa sổ chính.
import type { AppSettings, UiSettingsPatch } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../engine/transport.ts';
import type { ScreenId } from '../screens/ids.ts';
import { PROJECT_SCREENS, initialShellState, type ShellState } from './layout-state.ts';
import { projectWindowPatchFromState, stateFromProjectWindow, stateFromSettings, uiPatchFromState } from './persist.ts';
import { Shell } from './Shell.tsx';

export const SAVE_DEBOUNCE_MS = 300;

interface Restored {
  state: ShellState;
  settings: AppSettings | null;
  /** Đã có vị trí được lưu: không ghi lại khi chưa đổi gì. */
  saved: boolean;
}

async function exists(check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return true;
  } catch (err) {
    // Chỉ coi là đã xoá khi engine nói `not_found`; lỗi khác giữ nguyên id (không mất vị trí vì lỗi tạm).
    return toApiError(err).code !== 'not_found';
  }
}

/** Session đã lưu không còn → trang trống (AC-16-07). */
async function dropMissingSession(engine: EngineTransport, state: ShellState): Promise<void> {
  const sessionId = state.locations.sessions;
  if (!sessionId || (await exists(() => engine.call('session.get', { sessionId })))) return;
  state.locations = { ...state.locations, sessions: null };
  state.history = { entries: state.history.entries.map((e) => (e.screen === 'sessions' ? { ...e, objectId: null } : e)), index: state.history.index };
}

/** Vị trí đã lưu của cửa sổ project (R25); chưa có hoặc không đọc được cài đặt → mặc định. */
export async function restoreProjectLayout(engine: EngineTransport, projectId: string, fallback?: ScreenId): Promise<Restored> {
  const settings = await engine.call('settings.get', {}).catch(() => null);
  const saved = settings?.ui.projectWindows?.[projectId];
  const state = stateFromProjectWindow(projectId, saved, fallback);
  await dropMissingSession(engine, state);
  return { state, settings, saved: saved !== undefined };
}

/** Bố cục đã lưu; session / project không còn → trang trống (AC-16-07). Không đọc được cài đặt → mặc định. */
export async function restoreLayout(engine: EngineTransport, fallback?: ScreenId): Promise<Restored> {
  let settings: AppSettings;
  try {
    settings = await engine.call('settings.get', {});
  } catch {
    return { state: initialShellState(fallback), settings: null, saved: false };
  }
  const state = stateFromSettings(settings.ui);
  await dropMissingSession(engine, state);
  const projectIds = [state.selectedProjectId, state.locations.projects, ...PROJECT_SCREENS.map((s) => state.extras[s]?.projectId)].filter((x): x is string => !!x);
  if (projectIds.length > 0) {
    // Không đọc được danh sách → giữ nguyên id.
    const known = await engine.call('projects.list', {}).then(
      (r) => new Set(r.items.map((p) => p.project.id)),
      () => null,
    );
    if (known) {
      if (state.selectedProjectId && !known.has(state.selectedProjectId)) state.selectedProjectId = null;
      if (state.locations.projects && !known.has(state.locations.projects)) state.locations = { ...state.locations, projects: null };
      // Project riêng của màn đã gỡ (F12 R4) → màn về theo project đang chọn; phần còn lại của `ui.<màn>` giữ nguyên.
      for (const s of PROJECT_SCREENS) {
        const id = state.extras[s]?.projectId;
        if (id && !known.has(id)) state.extras = { ...state.extras, [s]: { ...state.extras[s], projectId: null } };
      }
    }
  }
  return { state, settings, saved: true };
}

function useLayoutSaver(engine: EngineTransport, saved: boolean, initial: ShellState, patchOf: (state: ShellState) => UiSettingsPatch) {
  // Bố cục vừa khôi phục coi như đã lưu: không ghi lại khi chưa đổi gì.
  const lastJson = useRef<string | null>(saved ? JSON.stringify(patchOf(initial)) : null);
  const pending = useRef<ShellState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = (): void => {
    timer.current = null;
    const state = pending.current;
    pending.current = null;
    if (!state) return;
    const ui = patchOf(state);
    const json = JSON.stringify(ui);
    if (json === lastJson.current) return;
    lastJson.current = json;
    engine.call('settings.update', { ui }).then(
      () => undefined,
      () => {
        // Engine chưa hỗ trợ / lỗi ghi: lần đổi sau ghi lại.
        lastJson.current = null;
      },
    );
  };

  useEffect(() => {
    const onHide = (): void => flush();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      if (timer.current) clearTimeout(timer.current);
      flush();
    };
    // flush đọc ref, không cần đăng ký lại.
  }, []);

  return (state: ShellState): void => {
    pending.current = state;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
  };
}

export interface PersistedShellProps {
  initialScreen?: ScreenId | undefined;
  /** Cửa sổ của một project (F16 §4.9); vắng = cửa sổ chính. */
  projectId?: string | undefined;
}

export function PersistedShell({ initialScreen, projectId }: PersistedShellProps) {
  const { t } = useTranslation();
  const engine = useEngine();
  const [restored, setRestored] = useState<Restored | null>(null);
  useEffect(() => {
    let live = true;
    void (projectId === undefined ? restoreLayout(engine, initialScreen) : restoreProjectLayout(engine, projectId, initialScreen)).then((r) => {
      if (live) setRestored(r);
    });
    return () => {
      live = false;
    };
  }, [engine, initialScreen, projectId]);
  if (!restored) return <p role="status">{t('common:status.loading')}</p>;
  return <RestoredShell restored={restored} engine={engine} projectId={projectId} />;
}

function RestoredShell({ restored, engine, projectId }: { restored: Restored; engine: EngineTransport; projectId: string | undefined }) {
  const save = useLayoutSaver(engine, restored.saved, restored.state, (s) =>
    projectId === undefined ? uiPatchFromState(s) : { projectWindows: { [projectId]: projectWindowPatchFromState(projectId, s) } },
  );
  // "Hiện nhãn dưới icon" đổi ở cửa sổ nào cũng có hiệu lực ngay ở đây (R25). Cùng khoá cache với màn Settings.
  const settings = useQuery({
    queryKey: ['settings.get', {}],
    queryFn: () => engine.call('settings.get', {}),
    ...(restored.settings ? { initialData: restored.settings } : {}),
  });
  return <Shell initialState={restored.state} showIconLabels={settings.data?.general.iconLabels ?? false} onStateChange={save} projectId={projectId} />;
}
