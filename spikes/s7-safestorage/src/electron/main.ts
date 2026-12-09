// Spike S7 — main process: safeStorage (DPAPI) giữ khoá HMAC, chuyển keyring cho engine (utilityProcess) qua MessagePort.
// `electron src/electron/main.ts -- --home <AIDEV_HOME> --user-data <dir> --mode normal|rotate|corrupt`
// Không in giá trị khoá; chỉ in số đo, id khoá, tiền tố blob.
import { app, MessageChannelMain, safeStorage, utilityProcess } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { addKey, exportForEngine, KEY_FILE, loadOrCreate, readKeyFile, type LoadResult } from '../keystore.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(process.argv.indexOf('--') + 1);
const arg = (k: string, d: string): string => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? (argv[i + 1] ?? d) : d;
};
const home = arg('home', path.join(app.getPath('temp'), 'aidev s7 thử nghiệm 日本語', 'home'));
const userData = arg('user-data', path.join(path.dirname(home), 'userData'));
const mode = arg('mode', 'normal');
app.setPath('userData', userData);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => undefined);

async function measureCipher(): Promise<Record<string, unknown>> {
  const plain = randomBytes(32).toString('hex');
  const n = 200;
  let blob = await safeStorage.encryptStringAsync(plain);
  let t0 = performance.now();
  for (let i = 0; i < n; i++) blob = await safeStorage.encryptStringAsync(plain);
  const encryptMs = (performance.now() - t0) / n;
  t0 = performance.now();
  let last = await safeStorage.decryptStringAsync(blob);
  for (let i = 0; i < n; i++) last = await safeStorage.decryptStringAsync(blob);
  const decryptMs = (performance.now() - t0) / n;
  return {
    encryptAvgMs: Math.round(encryptMs * 1000) / 1000,
    decryptAvgMs: Math.round(decryptMs * 1000) / 1000,
    blobBytes: blob.length,
    blobPrefix: blob.subarray(0, 3).toString('latin1'),
    roundTripOk: last.result === plain,
    shouldReEncrypt: last.shouldReEncrypt,
  };
}

function corruptActive(): void {
  const file = readKeyFile(home);
  if (!file) return;
  const keys = file.keys.map((k) => {
    if (k.id !== file.activeKeyId) return k;
    const b = Buffer.from(k.blob, 'base64');
    b[b.length - 1] = (b[b.length - 1] ?? 0) ^ 0xff;
    return { ...k, blob: b.toString('base64') };
  });
  fs.writeFileSync(path.join(home, KEY_FILE), JSON.stringify({ ...file, keys }));
}

function describeLoad(r: LoadResult): Record<string, unknown> {
  if (r.kind === 'unavailable') return { kind: r.kind };
  return { kind: r.kind, activeKeyId: r.ring.activeKeyId, keyIds: [...r.ring.keys.keys()], lost: 'lost' in r ? r.lost : [] };
}

function runEngine(r: LoadResult, report: Record<string, unknown>): void {
  if (r.kind === 'unavailable' || r.kind === 'active_key_lost') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    app.exit(0);
    return;
  }
  const t0 = performance.now();
  const child = utilityProcess.fork(path.join(here, 'engine.ts'), [], { serviceName: 'aidev-engine-spike-s7', stdio: 'inherit' });
  const { port1, port2 } = new MessageChannelMain();
  child.postMessage({ type: 'audit-port' }, [port2]);
  port1.on('message', (m) => {
    report['engine'] = { ...(m.data as object), forkToResultMs: Math.round(performance.now() - t0) };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    child.kill();
    app.exit(0);
  });
  port1.start();
  port1.postMessage(exportForEngine(r.ring));
}

void app.whenReady().then(async () => {
  const localStateExists = fs.existsSync(path.join(userData, 'Local State'));
  let t0 = performance.now();
  const available = await safeStorage.isAsyncEncryptionAvailable();
  const versions = process.versions as NodeJS.ProcessVersions & { electron?: string };
  const report: Record<string, unknown> = {
    mode, home, userData, electron: versions.electron, node: versions.node, safeStorageAvailable: available,
    availableCheckMs: Math.round((performance.now() - t0) * 1000) / 1000, localStateExists,
  };
  if (available) report['cipher'] = await measureCipher();
  if (mode === 'corrupt') corruptActive();
  t0 = performance.now();
  let r = await loadOrCreate(home, safeStorage);
  report['loadMs'] = Math.round((performance.now() - t0) * 1000) / 1000;
  if (mode === 'rotate' && (r.kind === 'ok' || r.kind === 'degraded')) {
    t0 = performance.now();
    await addKey(home, safeStorage);
    r = await loadOrCreate(home, safeStorage);
    report['rotateMs'] = Math.round((performance.now() - t0) * 1000) / 1000;
  }
  report['load'] = describeLoad(r);
  runEngine(r, report);
});
