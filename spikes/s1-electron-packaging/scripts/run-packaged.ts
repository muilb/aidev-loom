// Chạy bản đóng gói (release/win-unpacked hoặc đường dẫn exe truyền vào) và in log JSON của spike.
// `node scripts/run-packaged.ts [--real] [--exe <path>]`. --real gọi model thật (1 lượt mỗi SDK, cần đăng nhập).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const exeIdx = argv.indexOf('--exe');
const exe = exeIdx >= 0 && argv[exeIdx + 1] ? argv[exeIdx + 1] : path.join(ROOT, 'release', 'win-unpacked', 'aidev-spike-s1.exe');
const real = argv.includes('--real');

if (!exe || !fs.existsSync(exe)) {
  console.error(`Không thấy ${exe ?? '(exe)'} — chạy \`pnpm --filter @aidev/spike-s1 run pack:dir\` trước.`);
  process.exit(2);
}

const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s1-')), 's1-spike.log');
const t0 = performance.now();
const child = spawn(exe, ['--exit-when-done', ...(real ? ['--real'] : [])], {
  env: { ...process.env, AIDEV_SPIKE_LOG: logFile },
  stdio: 'ignore',
});
const timer = setTimeout(() => child.kill(), real ? 300_000 : 60_000);
child.on('exit', (code) => {
  clearTimeout(timer);
  const ms = Math.round(performance.now() - t0);
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '(không có log)';
  console.log(log.trimEnd());
  console.log(`exit=${code} tổng=${ms} ms (mode=${real ? 'real' : 'smoke'})`);
  const ok = /"event":"engine:done"/.test(log) && !/"ok":false/.test(log);
  process.exit(ok ? 0 : 1);
});
