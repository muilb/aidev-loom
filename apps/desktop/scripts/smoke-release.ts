// Smoke test BẢN PHÁT HÀNH (fuse đầy đủ, không Playwright — ADR-008): khởi động exe với AIDEV_HOME tạm
// (đường dẫn có khoảng trắng), kiểm <resources>/workflows, vendor Codex (T-06-31), koffi (T-16-37) và giấy phép (T-16-59) có trong gói, đợi log JSON của main có `engine:pong`, rồi tắt cây process.
// `node scripts/smoke-release.ts [--exe <path>]` — mặc định release/prod/win-unpacked/aidev.exe (chạy pack:dir trước).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LICENSES_DIR } from '../build/licenses.ts';
import { devCodexVendorDir, providerCodexPackageJson } from '../build/vendor.ts';
import { checkPackagedCodex, checkPackagedKoffi, checkPackagedLicenses, checkPackagedWorkflows } from './package-check.ts';
import { findMainLog, readLogEvents, verdict } from './smoke-log.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const exeIdx = argv.indexOf('--exe');
const exe = (exeIdx >= 0 ? argv[exeIdx + 1] : undefined) ?? path.join(ROOT, 'release', 'prod', 'win-unpacked', 'aidev.exe');
const TIMEOUT_MS = 60_000;

if (!fs.existsSync(exe)) {
  console.error(`Không thấy ${exe} — chạy \`pnpm --filter @aidev/desktop run pack:dir\` trước.`);
  process.exit(2);
}

// Gói phải có <resources>/workflows/ (extraResources) với mọi *.yaml của `workflows/` ở gốc repo.
const wf = checkPackagedWorkflows(path.resolve(ROOT, '..', '..', 'workflows'), path.join(path.dirname(exe), 'resources'));
if (!wf.ok) {
  console.error(`smoke bản phát hành: FAIL — workflows trong gói: ${wf.problems.join('; ')}`);
  process.exit(1);
}
console.log(`workflows trong gói: ${wf.packaged.length} file YAML${wf.packaged.length ? ` (${wf.packaged.join(', ')})` : ''}`);

// Vendor Codex (ADR-001): đủ file của gói native, đã bỏ codex-resources/voice.
const codex = checkPackagedCodex(devCodexVendorDir(providerCodexPackageJson(path.resolve(ROOT, '..', '..'))), path.join(path.dirname(exe), 'resources'));
if (!codex.ok) {
  console.error(`smoke bản phát hành: FAIL — vendor Codex trong gói: ${codex.problems.join('; ')}`);
  process.exit(1);
}
console.log(`vendor Codex trong gói: ${codex.packaged.length} file`);

// koffi (ADR-006, T-16-37): không có thì engine mất Job Object, Thoát ngay để sót cây tiến trình check.
const koffi = checkPackagedKoffi(path.join(path.dirname(exe), 'resources'));
if (koffi.length > 0) {
  console.error(`smoke bản phát hành: FAIL — koffi trong gói: ${koffi.join('; ')}`);
  process.exit(1);
}
console.log('koffi trong gói: có prebuild win32-x64');

const licenses = checkPackagedLicenses(LICENSES_DIR, path.join(path.dirname(exe), 'resources'));
if (licenses.length > 0) {
  console.error(`smoke bản phát hành: FAIL — giấy phép trong gói: ${licenses.join('; ')}`);
  process.exit(1);
}
console.log('giấy phép trong gói: đủ');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev smoke '));
const t0 = performance.now();
const child = spawn(exe, [], { env: { ...process.env, AIDEV_HOME: home }, stdio: 'ignore' });

function killTree(): void {
  if (child.pid !== undefined && child.exitCode === null) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

function finish(code: number, msg: string): never {
  killTree();
  console.log(msg);
  process.exit(code);
}

child.on('exit', (code) => {
  const log = findMainLog(home);
  const events = log ? readLogEvents(log) : [];
  finish(1, `exe thoát sớm (code ${code}) sau ${Math.round(performance.now() - t0)} ms\n${JSON.stringify(events, null, 1)}`);
});

const poll = setInterval(() => {
  const log = findMainLog(home);
  const v = verdict(log ? readLogEvents(log) : []);
  const ms = Math.round(performance.now() - t0);
  if (v.status === 'pass') {
    clearInterval(poll);
    child.removeAllListeners('exit');
    finish(0, `smoke bản phát hành: OK sau ${ms} ms (${v.detail})`);
  } else if (v.status === 'fail' || ms > TIMEOUT_MS) {
    clearInterval(poll);
    child.removeAllListeners('exit');
    finish(1, `smoke bản phát hành: FAIL sau ${ms} ms — ${v.detail}`);
  }
}, 250);
