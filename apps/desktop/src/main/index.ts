// Main của aidev desktop — shell mỏng (01 §2): cửa sổ đã hardening (01 §6.4), engine-host trong utilityProcess nối
// MessagePort (ADR-001), bridge `window.aidev` (T-16-02), log kỹ thuật JSON. Không chạy workflow, không gọi SDK.
// Bundle esbuild → out/main.cjs; preload → out/preload.cjs; engine → out/engine.mjs; renderer (static/renderer) → out/renderer/.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { BrowserWindow, app, dialog, ipcMain, protocol, safeStorage, session, shell } from 'electron';
import { openAuditKeys } from './audit.ts';
import { openStationKey } from './station-key.ts';
import { installBridge } from './bridge.ts';
import { e2eCipher, e2eFirstKey, e2eIpcMain, e2eShellOpener, installE2eHooks } from './e2e-hooks.ts';
import { type ShellControls, installShellControls } from './shell-controls.ts';
import { startEngine } from './engine.ts';
import { superviseEngine } from './engine-supervisor.ts';
import { hardenSession, hardenWebContents } from './hardening.ts';
import { mainLogFile, resolveHome } from './home.ts';
import { createLog } from './log.ts';
import { OS_KEY_ARG, OS_KEY_TIMEOUT_MS, ensureOsKey, isOsKeyHelper, runOsKeyHelper } from './os-key.ts';
import { APP_SCHEME, serveRendererRequest } from './renderer-protocol.ts';
import { createSessionWindows } from './session-window.ts';
import { type SingleInstance, claimSingleInstance } from './single-instance.ts';
import { createShellBridge } from './shell-open.ts';
import { markGpu } from './startup-marks.ts';
import { createSessionWindow } from './window.ts';
import { setupWorkWindows } from './work-window-setup.ts';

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

/** Mở app với `OS_KEY_ARG` và chờ nó thoát (os-key.ts). Bản dev (`electron .`) cần thêm đường dẫn app. */
function runKeyHelper(): number | null {
  const args = app.isPackaged ? [OS_KEY_ARG] : [app.getAppPath(), OS_KEY_ARG];
  return spawnSync(process.execPath, args, { stdio: 'ignore', windowsHide: true, timeout: OS_KEY_TIMEOUT_MS }).status;
}

/** `dialog.pickFolder` của bridge (README Phase 1 §8 Q7): hộp thoại hệ thống, gắn vào cửa sổ gọi. */
async function pickFolder(sender: Electron.WebContents): Promise<string | null> {
  const owner = BrowserWindow.fromWebContents(sender);
  const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'] };
  const res = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : (res.filePaths[0] ?? null);
}

/** Kênh main → renderer cho mọi cửa sổ (chính, project, cửa sổ phụ session). */
function broadcastToWindows(channel: string, value: unknown): void {
  for (const { webContents } of BrowserWindow.getAllWindows()) {
    if (!webContents.isDestroyed()) webContents.send(channel, value);
  }
}

async function onReady(instance: SingleInstance): Promise<void> {
  log('app:ready', { isPackaged: app.isPackaged, electron: process.versions.electron, e2e: __AIDEV_E2E__ });
  hardenSession(session.defaultSession);
  const rendererRoot = path.join(OUT_DIR, 'renderer');
  protocol.handle(APP_SCHEME, (req) => serveRendererRequest(rendererRoot, req.url));

  // Keyring HMAC (ADR-007 Quyết định 2): mở / tạo bằng safeStorage TRƯỚC khi fork engine, gửi kèm init.
  const firstKey = __AIDEV_E2E__ ? e2eFirstKey(process.env) : undefined;
  const cipher = __AIDEV_E2E__ ? e2eCipher(safeStorage, process.env) : safeStorage;
  const keyOpts = { home: home.aidevHome, cipher, log };
  const auditKeys = await openAuditKeys({ ...keyOpts, ...(firstKey ? { firstKey } : {}) });
  const stationKey = await openStationKey(keyOpts);
  // Engine thoát giữa chừng → main mở engine mới với keyring và khoá trạm hiện tại (01 §2 ý 2, F16 R29).
  const engine = superviseEngine({
    spawn: () =>
      startEngine({
        entry: path.join(OUT_DIR, 'engine.mjs'),
        aidevHome: home.aidevHome,
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        keyring: auditKeys.currentKeyring(),
        stationKey: stationKey.current(),
        saveStationKey: stationKey.save,
        // Gói chẩn đoán ghi đúng phiên bản app thay cho `unknown` (01 §11).
        appVersion: app.getVersion(), systemLanguages: app.getPreferredSystemLanguages(),
        log,
      }),
    log,
  });
  auditKeys.connect(engine);
  const preload = path.join(OUT_DIR, 'preload.cjs');
  // Cửa sổ chính và cửa sổ theo project (F16 §4.9, T-16-40).
  const work = setupWorkWindows({ preload, isPackaged: app.isPackaged, engine, controls: (): ShellControls => controls, log });
  // Cửa sổ phụ của session (F16 R12, T-16-11): cùng hub → một kết nối subscribe (NFR-03).
  const sessionWindows = createSessionWindows((url) => work.renderErrors.watch(createSessionWindow(preload, app.isPackaged, url, log)));
  const hub = installBridge({
    ipcMain: __AIDEV_E2E__ ? e2eIpcMain(ipcMain, process.env) : ipcMain,
    engine,
    pickFolder,
    audit: auditKeys,
    // Bản E2E chỉ ghi lại, không mở trình duyệt / Explorer thật.
    shell: createShellBridge({ engine, aidevHome: home.aidevHome, licensesDir: path.join(app.isPackaged ? process.resourcesPath : OUT_DIR, 'licenses'), opener: __AIDEV_E2E__ ? e2eShellOpener : shell }),
    openSession: (id) => sessionWindows.open(id),
    openProject: (id) => work.windows.openProject(id), projectDrafts: (id, sender) => work.windows.draftsOf(id, sender),
    // Cửa sổ khác → cửa sổ của project nếu đang mở, không thì cửa sổ chính (F16 R7, R8, R26).
    focusMain: (target) => work.windows.navigate(target),
    onCommand: work.commandDone,
    connection: engine,
    broadcast: broadcastToWindows,
    log,
  });
  // Đóng / thoát / khay (F16 R17–R21, T-16-10).
  const controls = installShellControls({ engine, hub, windows: work.windows, drafts: work.drafts, userData: app.getPath('userData'), log });
  instance.onSecond(() => void (controls.lifecycle.quitting() || controls.showWindow()));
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

  work.start();
}

function start(): void {
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => log('app:will-quit', {}));
  // Đã có app trên thư mục dữ liệu này → lần mở này thoát, app đó hiện cửa sổ (F16 R22, T-16-38).
  const instance = claimSingleInstance(app, log);
  if (!instance.primary) return;
  ensureOsKey({ sessionData: app.getPath('sessionData'), platform: process.platform, runHelper: runKeyHelper, log });
  markGpu(app, log);
  void app.whenReady().then(() => onReady(instance));
}

if (isOsKeyHelper(process.argv)) void runOsKeyHelper(app);
else start();
