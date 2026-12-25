// Main của aidev desktop — shell mỏng (01 §2): cửa sổ đã hardening (01 §6.4), engine-host trong utilityProcess nối
// MessagePort (ADR-001), bridge `window.aidev` (T-16-02), log kỹ thuật JSON. Không chạy workflow, không gọi SDK.
// Bundle esbuild → out/main.cjs; preload → out/preload.cjs; engine → out/engine.mjs; renderer (static/renderer) → out/renderer/.
import path from 'node:path';
import { BrowserWindow, app, dialog, ipcMain, protocol, safeStorage, session, shell } from 'electron';
import { openAuditKeys } from './audit.ts';
import { installBridge } from './bridge.ts';
import { e2eCipher, e2eFirstKey, e2eShellOpener, installE2eHooks } from './e2e-hooks.ts';
import { installShellControls } from './shell-controls.ts';
import { startEngine } from './engine.ts';
import { hardenSession, hardenWebContents } from './hardening.ts';
import { mainLogFile, resolveHome } from './home.ts';
import { createLog } from './log.ts';
import { APP_SCHEME, serveRendererRequest } from './renderer-protocol.ts';
import { IPC } from '../shared/ipc.ts';
import { focusMainWindow } from './focus-main.ts';
import { createSessionWindows } from './session-window.ts';
import { claimSingleInstance } from './single-instance.ts';
import { createShellBridge } from './shell-open.ts';
import { createMainWindow, createSessionWindow } from './window.ts';

const T0 = Date.now();
const OUT_DIR = __dirname;

// Trước `ready`: userData theo AIDEV_HOME (01 §5.1), scheme riêng của renderer, sandbox mọi renderer.
const home = resolveHome(process.env, app.getPath('userData'));
if (home.userDataOverride) app.setPath('userData', home.userDataOverride);
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);
app.enableSandbox();
hardenWebContents(app);

const log = createLog(mainLogFile(home.aidevHome), T0);
// Đã có app trên thư mục dữ liệu này → lần mở này thoát, app đó hiện cửa sổ (F16 R22, T-16-38).
const instance = claimSingleInstance(app, log);

/** `dialog.pickFolder` của bridge (README Phase 1 §8 Q7): hộp thoại hệ thống, gắn vào cửa sổ gọi. */
async function pickFolder(sender: Electron.WebContents): Promise<string | null> {
  const owner = BrowserWindow.fromWebContents(sender);
  const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'] };
  const res = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : (res.filePaths[0] ?? null);
}

async function onReady(): Promise<void> {
  log('app:ready', { isPackaged: app.isPackaged, electron: process.versions.electron, e2e: __AIDEV_E2E__ });
  hardenSession(session.defaultSession);
  const rendererRoot = path.join(OUT_DIR, 'renderer');
  protocol.handle(APP_SCHEME, (req) => serveRendererRequest(rendererRoot, req.url));

  // Keyring HMAC (ADR-007 Quyết định 2): mở / tạo bằng safeStorage TRƯỚC khi fork engine, gửi kèm init.
  const firstKey = __AIDEV_E2E__ ? e2eFirstKey(process.env) : undefined;
  const auditKeys = await openAuditKeys({
    home: home.aidevHome,
    cipher: __AIDEV_E2E__ ? e2eCipher(safeStorage, process.env) : safeStorage,
    log,
    ...(firstKey ? { firstKey } : {}),
  });
  const engine = startEngine({
    entry: path.join(OUT_DIR, 'engine.mjs'),
    aidevHome: home.aidevHome,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    keyring: auditKeys.initialKeyring,
    // Gói chẩn đoán ghi đúng phiên bản app thay cho `unknown` (01 §11).
    appVersion: app.getVersion(),
    log,
  });
  auditKeys.connect(engine);
  const preload = path.join(OUT_DIR, 'preload.cjs');
  // Cửa sổ phụ của session (F16 R12, T-16-11): cùng hub → một kết nối subscribe (NFR-03).
  const sessionWindows = createSessionWindows((url) => createSessionWindow(preload, app.isPackaged, url, log));
  let mainWindow: BrowserWindow | null = null;
  const hub = installBridge({
    ipcMain,
    engine,
    pickFolder,
    audit: auditKeys,
    // Bản E2E chỉ ghi lại, không mở trình duyệt / Explorer thật.
    shell: createShellBridge({ engine, aidevHome: home.aidevHome, opener: __AIDEV_E2E__ ? e2eShellOpener : shell }),
    openSession: (id) => sessionWindows.open(id),
    // Cửa sổ phụ → cửa sổ chính + điều hướng (F16 R7/R8).
    focusMain: (target) => focusMainWindow(mainWindow, target, IPC.navigate),
    log,
  });
  // Đóng / thoát / khay (F16 R17–R21, T-16-10).
  const controls = installShellControls({ engine, hub, mainWindow: () => mainWindow, userData: app.getPath('userData'), log });
  instance.onSecond(() => void (controls.lifecycle.quitting() || controls.showMainWindow()));
  if (__AIDEV_E2E__) installE2eHooks(engine, hub, home.aidevHome, controls);

  // Đóng engine gọn (neo audit cuối, đóng DB) trước khi thoát.
  let engineDone = false;
  let stopping: Promise<void> | null = null;
  app.on('before-quit', (e) => {
    controls.lifecycle.markQuitting();
    if (engineDone) return;
    e.preventDefault();
    stopping ??= engine.stop().finally(() => {
      engineDone = true;
      app.quit();
    });
  });

  // Kiểm sức khoẻ engine lúc khởi động: smoke test bản phát hành đọc sự kiện `engine:pong` trong log.
  engine.ready
    .then(async () => {
      const t = Date.now();
      await engine.call('ping', {});
      log('engine:pong', { ms: Date.now() - t });
    })
    .catch((e: unknown) => log('engine:error', { message: e instanceof Error ? e.message : String(e) }));

  const win = createMainWindow(preload, app.isPackaged, log);
  mainWindow = win;
  controls.attachMainWindow(win);
  // R17: ✕ / Alt+F4 → khay khi còn session chạy; lifecycle tự quyết (async) nên luôn chặn trước khi chưa thoát.
  win.on('close', (e) => {
    if (!controls.lifecycle.onMainWindowClose()) e.preventDefault();
  });
  // R19: tắt máy / đăng xuất Windows → Thoát ngay, không hỏi.
  win.on('session-end', () => controls.lifecycle.onSessionEnd());
  win.on('closed', () => (mainWindow = null));
}

if (instance.primary) void app.whenReady().then(onReady);
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => log('app:will-quit', {}));
