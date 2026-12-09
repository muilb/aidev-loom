// Main của aidev desktop — shell mỏng (01 §2): cửa sổ đã hardening (01 §6.4), engine trong utilityProcess nối
// MessagePort (ADR-001), log kỹ thuật JSON. Không chạy workflow, không gọi SDK.
// Bundle esbuild → out/main.cjs; preload → out/preload.cjs; engine → out/engine.mjs; renderer (static/renderer) → out/renderer/.
import path from 'node:path';
import { app, protocol, session } from 'electron';
import { installE2eHooks } from './e2e-hooks.ts';
import { startEngine } from './engine.ts';
import { hardenSession, hardenWebContents } from './hardening.ts';
import { mainLogFile, resolveHome } from './home.ts';
import { createLog } from './log.ts';
import { APP_SCHEME, serveRendererRequest } from './renderer-protocol.ts';
import { createMainWindow } from './window.ts';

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

async function onReady(): Promise<void> {
  log('app:ready', { isPackaged: app.isPackaged, electron: process.versions.electron, e2e: __AIDEV_E2E__ });
  hardenSession(session.defaultSession);
  const rendererRoot = path.join(OUT_DIR, 'renderer');
  protocol.handle(APP_SCHEME, (req) => serveRendererRequest(rendererRoot, req.url));

  const engine = startEngine({
    entry: path.join(OUT_DIR, 'engine.mjs'),
    init: { aidevHome: home.aidevHome, isPackaged: app.isPackaged, resourcesPath: process.resourcesPath },
    log,
  });
  app.on('will-quit', () => engine.kill());
  if (__AIDEV_E2E__) installE2eHooks(engine, home.aidevHome);
  // Kiểm sức khoẻ engine lúc khởi động: smoke test bản phát hành đọc sự kiện `engine:pong` trong log.
  engine.ready
    .then(() => engine.ping())
    .then((ms) => log('engine:pong', { ms }))
    .catch((e: unknown) => log('engine:error', { message: e instanceof Error ? e.message : String(e) }));

  createMainWindow(path.join(OUT_DIR, 'preload.cjs'), app.isPackaged, log);
}

void app.whenReady().then(onReady);
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => log('app:will-quit', {}));
