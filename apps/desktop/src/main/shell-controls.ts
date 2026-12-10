// Nối lifecycle.ts (F16 R17–R19) và khay hệ thống (R21) với Electron (T-16-10).
// Khay chỉ hiện khi cửa sổ chính đã ẩn mà app còn chạy. Số session lấy từ push `slots`, số "Cần bạn" từ `approvals`
// — main nghe qua hub của bridge như một cửa sổ (MỘT kết nối subscribe, NFR-03).
import fs from 'node:fs';
import path from 'node:path';
import {
  type ApprovalsTopicEvent, type EngineApi, GLOBAL_SHORTCUTS, type SlotsTopicEvent,
} from '@aidev/contracts';
import { type BrowserWindow, Menu, Notification, Tray, app, dialog, nativeImage } from 'electron';
import type { SubscriptionHub } from './bridge.ts';
import { type ActiveSessions, type CloseAction, type Lifecycle, type QuitChoice, createLifecycle, keyEventsFor, titlesOf } from './lifecycle.ts';
import type { Log } from './log.ts';
import { type MainStrings, TRAY_ICON_PNG_BASE64, mainStrings } from './strings.ts';
import { TRAY_REFRESH_MS, createCoalescer } from './tray-status.ts';

/** id sink của main trong hub (webContents id luôn dương). */
export const MAIN_SINK_ID = -1;
const NOTICE_MARKER = 'tray-notice-shown';
const MAX_TITLES = 10;

export interface ShellControlsOptions {
  engine: Pick<EngineApi, 'call'>;
  hub: SubscriptionHub;
  mainWindow(): BrowserWindow | null;
  /** `<userData>`: đánh dấu đã hiện thông báo khay lần đầu. */
  userData: string;
  log: Log;
}

export interface ShellControls {
  lifecycle: Lifecycle;
  tray(): Tray | null;
  /** Hiện lại cửa sổ chính (bấm icon khay), bỏ khay. */
  showMainWindow(): void;
  /** Số lần nhận push `slots` thật từ engine (engine-host đẩy trạng thái đầu khi subscribe). */
  slotsPushes(): number;
  /** Tooltip (= dòng đầu menu) đang hiện trên khay và lúc vẽ (ms epoch); `null` khi không có khay. */
  trayStatus(): { text: string; at: number } | null;
  /**
   * CHỈ bản E2E: số session giả lập, "dính" — push `slots` thật sau đó (engine báo 0) không ghi đè. Bản phát hành bỏ qua.
   */
  simulateSlots(running: number, queued: number): void;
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

/** Hộp xác nhận R18 (Phase 1: Thoát ngay / Huỷ). */
async function askQuit(win: BrowserWindow | null, strings: MainStrings, active: ActiveSessions, titles: string[]): Promise<QuitChoice> {
  const shown = titles.slice(0, MAX_TITLES);
  const box: Electron.MessageBoxOptions = {
    type: 'warning',
    title: strings.quitTitle,
    message: strings.quitMessage(active.running + active.queued),
    detail: strings.quitDetail(shown, titles.length - shown.length),
    buttons: [strings.quitNow, strings.cancel],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const res = win && win.isVisible() ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box);
  return res.response === 0 ? 'quit_now' : 'cancel';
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
): Pick<ShellControls, 'slotsPushes' | 'simulateSlots'> {
  let pushes = 0;
  let simulated: SlotsTopicEvent | null = null;
  hub.add({ id: MAIN_SINK_ID, send: (_t, events) => {
    pushes++;
    lifecycle.onSlots(__AIDEV_E2E__ && simulated ? [simulated] : (events as SlotsTopicEvent[]));
    refresh();
  } }, 'slots');
  let pending = 0;
  hub.add({ id: MAIN_SINK_ID, send: (_t, events) => {
    pending = (events as ApprovalsTopicEvent[]).at(-1)?.pending ?? pending;
    setApprovals(pending);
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
  };
}

export function installShellControls(opts: ShellControlsOptions): ShellControls {
  let tray: Tray | null = null;
  let pendingApprovals = 0;
  let strings: MainStrings = mainStrings(app.getLocale());

  async function settings(): Promise<{ closeAction: CloseAction; language: string }> {
    const s = await opts.engine.call('settings.get', {});
    strings = mainStrings(s.general.language);
    return { closeAction: s.general.closeAction, language: s.general.language };
  }

  function sendShortcut(id: string): void {
    const combo = GLOBAL_SHORTCUTS.find((x) => x.id === id)?.keys;
    const wc = opts.mainWindow()?.webContents;
    if (!combo || !wc || wc.isDestroyed()) return;
    const { keyCode, modifiers } = keyEventsFor(combo);
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }

  let trayStatus: { text: string; at: number } | null = null;
  const actions: TrayActions = {
    open: () => showMainWindow(),
    needsYou: () => (showMainWindow(), sendShortcut('screen.needsYou')),
    newSession: () => (showMainWindow(), sendShortcut('session.new')),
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

  function showMainWindow(): void {
    const win = opts.mainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    tray?.destroy();
    tray = null;
    trayStatus = null;
  }

  const lifecycle = createLifecycle({
    closeAction: async () => (await settings()).closeAction,
    async runningTitles() {
      const tree = await opts.engine.call('session.tree', { filter: 'running' });
      return titlesOf(tree);
    },
    async confirmQuit(active, titles) {
      await settings().catch(() => undefined);
      return askQuit(opts.mainWindow(), strings, active, titles);
    },
    hideToTray(active) {
      opts.mainWindow()?.hide();
      if (!tray) {
        tray = new Tray(nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG_BASE64}`));
        tray.on('click', () => showMainWindow());
      }
      traySync.now();
      noticeOnce(opts.userData, strings, active);
    },
    quit: () => app.quit(),
    log: opts.log,
  });

  const topics = listenTopics(opts.hub, lifecycle, refreshTray, (n) => (pendingApprovals = n));
  return { lifecycle, tray: () => tray, showMainWindow, trayStatus: () => trayStatus, ...topics };
}
