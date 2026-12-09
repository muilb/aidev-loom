// Spike S5 — main process: fork utilityProcess chạy kịch bản đo, in báo cáo JSON ra stdout rồi thoát.
// Chạy: `electron src/electron/main.ts -- --rows 100000` (xem script `measure:electron`).
import { app, utilityProcess } from 'electron';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const passArgs = process.argv.slice(process.argv.indexOf('--') + 1);

app.disableHardwareAcceleration();
app.on('window-all-closed', () => undefined);

void app.whenReady().then(() => {
  const t0 = performance.now();
  const child = utilityProcess.fork(path.join(here, 'engine.ts'), passArgs, {
    serviceName: 'aidev-engine-spike-s5',
    stdio: 'inherit',
  });
  child.once('spawn', () => {
    process.stderr.write(`utilityProcess spawn sau ${Math.round(performance.now() - t0)} ms\n`);
  });
  child.once('message', (report: unknown) => {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    child.kill();
    app.exit(0);
  });
  child.once('exit', (code) => {
    process.stderr.write(`utilityProcess thoát với mã ${code}\n`);
    app.exit(code === 0 ? 0 : 1);
  });
});
