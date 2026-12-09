// Main spike S1/S8: shell mỏng (01 §2) — cửa sổ trống đã hardening (01 §6.4), mở engine bằng utilityProcess,
// nối MessagePort, ghi kết quả ra stdout + file log. Không gọi SDK ở đây.
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, MessageChannelMain, utilityProcess } from 'electron';
import type { EngineInit, EngineMessage, SpikeStatus } from './protocol.ts';

const T0 = Date.now();
const MODE: EngineInit['mode'] = process.argv.includes('--real') || process.env['AIDEV_SPIKE_MODE'] === 'real' ? 'real' : 'smoke';
const EXIT_WHEN_DONE = process.argv.includes('--exit-when-done');
const status: SpikeStatus = { engineReady: false, engineStartupMs: null, binaries: [], turns: [], done: false };
let logFile = '';

function log(event: string, data: unknown): void {
  const line = `[spike-s1] ${JSON.stringify({ t: Date.now() - T0, event, data })}`;
  console.log(line);
  if (logFile) fs.appendFileSync(logFile, `${line}\n`);
}

function onEngineMessage(m: EngineMessage): void {
  if (m.type === 'ready') {
    status.engineReady = true;
    status.engineStartupMs = m.startupMs;
  } else if (m.type === 'binaries') status.binaries = m.checks;
  else if (m.type === 'turn') status.turns.push(m.result);
  else if (m.type === 'done') status.done = true;
  log(`engine:${m.type}`, m);
  if (m.type === 'done' && EXIT_WHEN_DONE) app.quit();
}

function startEngine(): void {
  const entry = path.join(__dirname, 'engine.mjs');
  const forkedAt = Date.now();
  const child = utilityProcess.fork(entry, [], { serviceName: 'aidev-engine', stdio: 'inherit' });
  const { port1, port2 } = new MessageChannelMain();
  const init: EngineInit = {
    type: 'init',
    mode: MODE,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    forkedAt,
  };
  child.postMessage(init, [port2]);
  port1.on('message', (e) => onEngineMessage(e.data as EngineMessage));
  port1.start();
  child.on('spawn', () => log('engine:spawn', { pid: child.pid, ms: Date.now() - forkedAt }));
  child.on('exit', (code) => log('engine:exit', { code }));
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 640,
    height: 400,
    show: false,
    title: 'aidev spike S1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  win.webContents.once('did-finish-load', () => log('window:did-finish-load', { msSinceStart: Date.now() - T0 }));
  win.once('ready-to-show', () => {
    log('window:ready-to-show', { msSinceStart: Date.now() - T0 });
    win.show();
  });
  void win.loadFile(path.join(__dirname, 'index.html'));
}

function hardenWebContents(): void {
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (ev) => ev.preventDefault());
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
  });
}

function isOwnFrame(url: string | undefined): boolean {
  return !!url && url.startsWith('file://') && url.endsWith('/index.html');
}

function registerIpc(): void {
  ipcMain.handle('spike:ping', (e) => {
    if (!isOwnFrame(e.senderFrame?.url)) throw new Error('sender lạ');
    return 'pong';
  });
  ipcMain.handle('spike:status', (e) => {
    if (!isOwnFrame(e.senderFrame?.url)) throw new Error('sender lạ');
    return status;
  });
}

app.enableSandbox();
hardenWebContents();
void app.whenReady().then(() => {
  logFile = process.env['AIDEV_SPIKE_LOG'] ?? path.join(app.getPath('userData'), 's1-spike.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  log('app:ready', { mode: MODE, isPackaged: app.isPackaged, electron: process.versions.electron, ms: Date.now() - T0 });
  registerIpc();
  startEngine();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => log('app:will-quit', {}));
process.on('exit', (code) => log('app:exit', { code }));
