// Nối lifecycle.ts (F16 R17–R19) và khay hệ thống (R21) với Electron (T-16-10).
// Khay chỉ hiện khi cửa sổ chính đã ẩn mà app còn chạy. Số session lấy từ push `slots`, số "Cần bạn" (dòng menu khay
// và overlay icon taskbar R6, T-16-21) từ `approvals` — main nghe qua hub của bridge như một cửa sổ (MỘT kết nối subscribe, NFR-03).
// Thông báo OS cho việc chờ người (F09 R1, F16 R11, T-16-33): os-notify.ts, cùng hub.
import fs from 'node:fs';
import path from 'node:path';
import {
  type ApprovalsTopicEvent, type EngineApi, GLOBAL_SHORTCUTS, type SlotsTopicEvent, redactSecrets,
} from '@aidev/contracts';
import { type BrowserWindow, Menu, type NativeImage, Notification, Tray, app, nativeImage } from 'electron';
import { listActiveSessions } from './active-sessions.ts';
import type { SubscriptionHub } from './bridge.ts';
import type { DraftCounts } from './draft-counts.ts';
import { type ActiveSessions, type CloseAction, type Lifecycle, type LifecycleDeps, createLifecycle, keyEventsFor } from './lifecycle.ts';
import type { Log } from './log.ts';
import { OVERLAY_SIZE, type Overlay, type OverlayState, createOverlay, overlayBitmap } from './overlay.ts';
import { type OsNotice, createNotifier } from './os-notify.ts';
import { askDiscard, askQuit, askReload, showWaiting } from './quit-dialog.ts';
import { type MainStrings, TRAY_ICON_PNG_BASE64, mainStrings } from './strings.ts';
import { TRAY_REFRESH_MS, createCoalescer } from './tray-status.ts';
import type { WorkWindows } from './work-windows.ts';

/** id sink của main trong hub (webContents id luôn dương). */
export const MAIN_SINK_ID = -1;
const NOTICE_MARKER = 'tray-notice-shown';

export interface ShellControlsOptions {
  engine: Pick<EngineApi, 'call'>;
  hub: SubscriptionHub;
  /** Cửa sổ chính và cửa sổ project (F16 §4.9). */
  windows: Pick<WorkWindows<BrowserWindow>, 'all' | 'current' | 'raise' | 'navigate' | 'hideLast'>;
  drafts: DraftCounts;
  /** `<userData>`: đánh dấu đã hiện thông báo khay lần đầu. */
  userData: string;
  log: Log;
}

export interface ShellControls {
  lifecycle: Lifecycle;
  tray(): Tray | null;
  /** Hiện cửa sổ làm việc dùng gần nhất, từ khay là cửa sổ đóng sau cùng (R21, R23, R27); bỏ khay. */
  showWindow(): void;
  /** Một cửa sổ làm việc đã hiện: bỏ khay. */
  dropTray(): void;
  /** Hộp "Bỏ thay đổi / Ở lại" (F12 R25); `true` = bỏ. */
  confirmDiscard(win: BrowserWindow | null, count: number, why: 'quit' | 'close'): Promise<boolean>;
  /** Cửa sổ trắng liên tiếp (T-12-76): `true` = tải lại nữa. */
  confirmReload(win: BrowserWindow | null): Promise<boolean>;
  /** Số lần nhận push `slots` thật từ engine (engine-host đẩy trạng thái đầu khi subscribe). */
  slotsPushes(): number;
  /** Tooltip (= dòng đầu menu) đang hiện trên khay và lúc vẽ (ms epoch); `null` khi không có khay. */
  trayStatus(): { text: string; at: number } | null;
  /**
   * CHỈ bản E2E: số session giả lập, "dính" — push `slots` thật sau đó (engine báo 0) không ghi đè. Bản phát hành bỏ qua.
   */
  simulateSlots(running: number, queued: number): void;
  /** CHỈ bản E2E: số việc Cần bạn giả lập, "dính" như `simulateSlots`. Bản phát hành bỏ qua. */
  simulateApprovals(pending: number): void;
  /** Overlay đang đặt trên icon taskbar (R6); `null` = không có. */
  overlay(): OverlayState | null;
  /** Gắn overlay với cửa sổ làm việc vừa tạo. */
  attachWindow(win: BrowserWindow): void;
  /** CHỈ bản E2E: thông báo OS đã định gửi (bản E2E ghi lại, không gửi thật). Bản phát hành trả `[]`. */
  notices(): OsNotice[];
  /** CHỈ bản E2E: bấm thông báo của một approval như người dùng; `false` = không có. */
  clickNotice(approvalId: string): boolean;
}

interface TrayActions {
  open(): void;
  needsYou(): void;
  newSession(): void;
  quit(): void;
}

/** Menu khay (R17, R21): dòng đầu = tooltip, không bấm được; rồi Mở / Cần bạn / Session mới / Thoát. */
function trayMenu(strings: MainStrings, status: string, pendingApprovals: number, act: TrayActions): Menu {
  return Menu.buildFromTemplate([
    { label: status, enabled: false },
    { type: 'separator' },
    { label: strings.trayOpen, click: act.open },
    { label: strings.trayNeedsYou(pendingApprovals), click: act.needsYou },
    { label: strings.trayNewSession, click: act.newSession },
    { type: 'separator' },
    { label: strings.trayQuit, click: act.quit },
  ]);
}

/** Thông báo OS một lần (R17): dấu `<userData>/tray-notice-shown`. */
function noticeOnce(userData: string, strings: MainStrings, active: ActiveSessions): void {
  const marker = path.join(userData, NOTICE_MARKER);
  if (fs.existsSync(marker)) return;
  try {
    fs.writeFileSync(marker, new Date().toISOString());
  } catch {
    // Không ghi được dấu: lần sau có thể hiện lại thông báo, không sao.
  }
  if (Notification.isSupported()) {
    new Notification({ title: strings.trayNoticeTitle, body: strings.trayNoticeBody(active.running + active.queued), silent: true }).show();
  }
}

/**
 * Thông báo OS chưa bấm: giữ tham chiếu để Windows còn gọi `click` (đối tượng bị dọn thì mất sự kiện), kể cả khi toast
 * đã vào Action Center (`close` không bỏ). Giữ tối đa chừng này cái mới nhất.
 */
const LIVE_NOTICES_MAX = 50;
const liveNotices = new Set<Notification>();

/** Gửi thông báo thật (bản phát hành). */
function showOsNotice(notice: OsNotice, onClick: () => void): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: notice.title, body: notice.body });
  liveNotices.add(n);
  if (liveNotices.size > LIVE_NOTICES_MAX) liveNotices.delete(liveNotices.values().next().value as Notification);
  const done = (): void => void liveNotices.delete(n);
  n.on('click', () => (done(), onClick()));
  n.on('failed', done);
  n.show();
}

/** F09 R1, R11: thông báo OS cho việc chờ người; bấm → cửa sổ của project hoặc cửa sổ chính lên trước (R26, bỏ khay), mở session + thẻ. */
function approvalNotices(
  opts: ShellControlsOptions,
  settings: () => Promise<{ notifications: boolean; language: string }>,
): Pick<ShellControls, 'notices' | 'clickNotice'> {
  const recorded: { notice: OsNotice; onClick: () => void }[] = [];
  createNotifier({
    hub: opts.hub,
    sinkId: MAIN_SINK_ID,
    settings,
    pending: async () => (await opts.engine.call('approvals.pending', { limit: 100 })).items,
    // Bản E2E chỉ ghi lại (T-04-27, T-16-28 đếm qua móc), không gửi thông báo thật.
    show: __AIDEV_E2E__ ? (notice, onClick) => void recorded.push({ notice, onClick }) : showOsNotice,
    open: (target) => void opts.windows.navigate(target),
    onError: (err) => opts.log('notify:error', { message: redactSecrets(err instanceof Error ? err.message : String(err)) }),
  });
  return {
    notices: () => recorded.map((r) => r.notice),
    clickNotice(approvalId) {
      const r = recorded.find((x) => x.notice.approvalId === approvalId);
      r?.onClick();
      return r !== undefined;
    },
  };
}

/**
 * Main nghe `slots` (số session cho lifecycle + khay) và `approvals` (dòng "Cần bạn") qua hub như một cửa sổ (NFR-03).
 * `simulateSlots` chỉ có tác dụng ở bản E2E và "dính": push thật sau đó không ghi đè số giả lập.
 */
function listenTopics(
  hub: SubscriptionHub,
  lifecycle: Lifecycle,
  refresh: () => void,
  setApprovals: (n: number) => void,
): Pick<ShellControls, 'slotsPushes' | 'simulateSlots' | 'simulateApprovals'> {
  let pushes = 0;
  let simulated: SlotsTopicEvent | null = null;
  hub.add({ id: MAIN_SINK_ID, send: (_t, events) => {
    pushes++;
    lifecycle.onSlots(__AIDEV_E2E__ && simulated ? [simulated] : (events as SlotsTopicEvent[]));
    refresh();
  } }, 'slots');
  let pending = 0;
  let simulatedPending: number | null = null;
  hub.add({ id: MAIN_SINK_ID, send: (_t, events) => {
    pending = (events as ApprovalsTopicEvent[]).at(-1)?.pending ?? pending;
    setApprovals(__AIDEV_E2E__ && simulatedPending !== null ? simulatedPending : pending);
    refresh();
  } }, 'approvals');
  return {
    slotsPushes: () => pushes,
    simulateSlots(running, queued) {
      if (!__AIDEV_E2E__) return;
      simulated = { type: 'slots', running, queued, maxParallel: 4, providers: [] } as SlotsTopicEvent;
      lifecycle.onSlots([simulated]);
      refresh();
    },
    simulateApprovals(n) {
      if (!__AIDEV_E2E__) return;
      simulatedPending = n;
      setApprovals(n);
      refresh();
    },
  };
}

/** Overlay trên icon taskbar của mọi cửa sổ làm việc (R6, R27). */
function taskbarOverlay(windows: ShellControlsOptions['windows'], strings: () => MainStrings, refreshStrings: () => Promise<unknown>): Overlay {
  const images = new Map<string, NativeImage>();
  const image = (text: string): NativeImage => {
    const cached = images.get(text) ?? nativeImage.createFromBitmap(overlayBitmap(text), { width: OVERLAY_SIZE, height: OVERLAY_SIZE });
    images.set(text, cached);
    return cached;
  };
  return createOverlay({
    strings,
    refreshStrings,
    set(state) {
      // `setOverlayIcon` chỉ có trên Windows.
      const all = process.platform === 'win32' ? windows.all() : [];
      for (const win of all) win.setOverlayIcon(state && image(state.text), state?.description ?? '');
      return all.length > 0;
    },
  });
}

/** Hộp thoại gốc của lúc thoát; đọc lại ngôn ngữ ngay trước khi hỏi. */
function quitDialogs(
  windows: ShellControlsOptions['windows'],
  strings: () => MainStrings,
  refreshStrings: () => Promise<unknown>,
): Pick<ShellControls, 'confirmDiscard' | 'confirmReload'> & Pick<LifecycleDeps, 'confirmQuit' | 'showWaiting'> {
  const fresh = async (): Promise<MainStrings> => (await refreshStrings().catch(() => undefined), strings());
  return {
    confirmQuit: async (active, titles) => askQuit(windows.current(), await fresh(), active, titles),
    confirmDiscard: async (win, count, why) => askDiscard(win, await fresh(), count, why),
    confirmReload: async (win) => askReload(win, await fresh()),
    showWaiting: (steps, signal) => showWaiting(windows.current(), strings(), steps, signal),
  };
}

export function installShellControls(opts: ShellControlsOptions): ShellControls {
  let tray: Tray | null = null;
  let pendingApprovals = 0;
  let strings: MainStrings = mainStrings(app.getLocale());

  async function settings(): Promise<{ closeAction: CloseAction; language: string; notifications: boolean }> {
    const { general } = await opts.engine.call('settings.get', {});
    return (strings = mainStrings(general.language)), general;
  }

  function sendShortcut(id: string): void {
    const combo = GLOBAL_SHORTCUTS.find((x) => x.id === id)?.keys;
    const wc = opts.windows.current()?.webContents;
    if (!combo || !wc || wc.isDestroyed()) return;
    const { keyCode, modifiers } = keyEventsFor(combo);
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }

  let trayStatus: { text: string; at: number } | null = null;
  const actions: TrayActions = {
    open: () => showWindow(),
    needsYou: () => (showWindow(), sendShortcut('screen.needsYou')),
    newSession: () => (showWindow(), sendShortcut('session.new')),
    quit: () => void lifecycle.requestQuit(),
  };
  // R17: vẽ lại khay khi số đổi, gộp tối đa 1 lần/giây.
  const traySync = createCoalescer(() => {
    if (!tray) return;
    const a = lifecycle.active();
    trayStatus = { text: strings.trayTooltip(a.running, a.queued), at: Date.now() };
    tray.setToolTip(trayStatus.text);
    tray.setContextMenu(trayMenu(strings, trayStatus.text, pendingApprovals, actions));
  }, TRAY_REFRESH_MS);
  const refreshTray = (): void => traySync.request();

  function showWindow(): void {
    const win = opts.windows.current();
    if (win) opts.windows.raise(win);
    dropTray();
  }

  function dropTray(): void {
    tray?.destroy();
    tray = null;
    trayStatus = null;
  }

  const dialogs = quitDialogs(opts.windows, () => strings, settings);
  const lifecycle = createLifecycle({
    closeAction: async () => (await settings()).closeAction,
    activeSessions: () => listActiveSessions(opts.engine),
    async pause(sessionId) {
      await opts.engine.call('session.pause', { sessionId, reason: 'app_quit' });
    },
    confirmQuit: dialogs.confirmQuit,
    drafts: () => opts.drafts.total(),
    confirmDiscard: (count) => dialogs.confirmDiscard(opts.windows.current(), count, 'quit'),
    showWaiting: dialogs.showWaiting,
    hideToTray(active) {
      if (!opts.windows.hideLast()) return;
      if (!tray) {
        tray = new Tray(nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG_BASE64}`));
        tray.on('click', () => showWindow());
      }
      traySync.now();
      noticeOnce(opts.userData, strings, active);
    },
    quit: () => app.quit(),
    log: opts.log,
  });

  const overlay = taskbarOverlay(opts.windows, () => strings, settings);
  const topics = listenTopics(opts.hub, lifecycle, refreshTray, (n) => (overlay.setCount(n), (pendingApprovals = n)));
  return {
    lifecycle, tray: () => tray, showWindow, dropTray, confirmDiscard: dialogs.confirmDiscard, confirmReload: dialogs.confirmReload, trayStatus: () => trayStatus, overlay: () => overlay.state(), ...topics,
    ...approvalNotices(opts, settings),
    attachWindow: (win) => void win.on('show', () => overlay.onShown()).on('focus', () => overlay.reapply()),
  };
}
