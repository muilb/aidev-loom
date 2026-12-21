// Khung có lưu / khôi phục bố cục (F16 R10, AC-16-07): đọc `settings.get` lúc mở, kiểm session / project đã lưu
// còn tồn tại, dựng khung; mỗi khi bố cục đổi thì ghi `settings.update({ ui })` (gộp 300 ms, ghi nốt khi đóng).
import type { AppSettings, UiSettings } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../engine/transport.ts';
import type { ScreenId } from '../screens/ids.ts';
import { PROJECT_SCREENS, initialShellState, type ShellState } from './layout-state.ts';
import { stateFromSettings, uiPatchFromState } from './persist.ts';
import { Shell } from './Shell.tsx';

export const SAVE_DEBOUNCE_MS = 300;

interface Restored {
  state: ShellState;
  settings: AppSettings | null;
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

/** Bố cục đã lưu; session / project không còn → trang trống (AC-16-07). Không đọc được cài đặt → mặc định. */
export async function restoreLayout(engine: EngineTransport, fallback?: ScreenId): Promise<Restored> {
  let settings: AppSettings;
  try {
    settings = await engine.call('settings.get', {});
  } catch {
    return { state: initialShellState(fallback), settings: null };
  }
  const state = stateFromSettings(settings.ui);
  const sessionId = state.locations.sessions;
  if (sessionId && !(await exists(() => engine.call('session.get', { sessionId })))) {
    state.locations = { ...state.locations, sessions: null };
    state.history = { entries: state.history.entries.map((e) => (e.screen === 'sessions' ? { ...e, objectId: null } : e)), index: state.history.index };
  }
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
  return { state, settings };
}

function useLayoutSaver(engine: EngineTransport, saved: UiSettings | null, initial: ShellState) {
  // Bố cục vừa khôi phục coi như đã lưu: không ghi lại khi chưa đổi gì.
  const lastJson = useRef<string | null>(saved ? JSON.stringify(uiPatchFromState(initial)) : null);
  const pending = useRef<ShellState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = (): void => {
    timer.current = null;
    const state = pending.current;
    pending.current = null;
    if (!state) return;
    const ui = uiPatchFromState(state);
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

export function PersistedShell({ initialScreen }: { initialScreen?: ScreenId }) {
  const { t } = useTranslation();
  const engine = useEngine();
  const [restored, setRestored] = useState<Restored | null>(null);
  useEffect(() => {
    let live = true;
    void restoreLayout(engine, initialScreen).then((r) => {
      if (live) setRestored(r);
    });
    return () => {
      live = false;
    };
  }, [engine, initialScreen]);
  if (!restored) return <p role="status">{t('common:status.loading')}</p>;
  return <RestoredShell restored={restored} engine={engine} />;
}

function RestoredShell({ restored, engine }: { restored: Restored; engine: EngineTransport }) {
  const save = useLayoutSaver(engine, restored.settings?.ui ?? null, restored.state);
  return <Shell initialState={restored.state} showIconLabels={restored.settings?.general.iconLabels ?? false} onStateChange={save} />;
}
