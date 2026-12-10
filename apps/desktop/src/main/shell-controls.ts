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

  function refreshTray(): void {
    if (!tray) return;
    const a = lifecycle.active();
    tray.setToolTip(strings.trayTooltip(a.running, a.queued));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: strings.trayOpen, click: () => showMainWindow() },
        { label: strings.trayNeedsYou(pendingApprovals), click: () => (showMainWindow(), sendShortcut('screen.needsYou')) },
        { label: strings.trayNewSession, click: () => (showMainWindow(), sendShortcut('session.new')) },
        { type: 'separator' },
        { label: strings.trayQuit, click: () => void lifecycle.requestQuit() },
      ]),
    );
  }

  function showMainWindow(): void {
    const win = opts.mainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    tray?.destroy();
    tray = null;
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
      refreshTray();
      noticeOnce(opts.userData, strings, active);
    },
    quit: () => app.quit(),
    log: opts.log,
  });

  let slotsPushes = 0;
  const onSlots = (events: unknown[]): void => (slotsPushes++, lifecycle.onSlots(events as SlotsTopicEvent[]), refreshTray());
  opts.hub.add({ id: MAIN_SINK_ID, send: (_t, events) => onSlots(events) }, 'slots');
  const onApprovals = (events: unknown[]): void => {
    pendingApprovals = (events as ApprovalsTopicEvent[]).at(-1)?.pending ?? pendingApprovals;
    refreshTray();
  };
  opts.hub.add({ id: MAIN_SINK_ID, send: (_t, events) => onApprovals(events) }, 'approvals');

  return { lifecycle, tray: () => tray, showMainWindow, slotsPushes: () => slotsPushes };
}
