// Tạm, chỉ ở nhánh thử: đo lần chạy đầu trên bản E2E đóng gói.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const EXE = path.resolve('apps/desktop/release/e2e/win-unpacked/aidev.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (home) => { try { const d = path.join(home, 'logs'); return fs.readdirSync(d).filter((f) => f.startsWith('main-')).flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l))); } catch { return []; } };
const key = (home) => { try { return !!JSON.parse(fs.readFileSync(path.join(home, 'electron', 'Local State'), 'utf8')).os_crypt?.encrypted_key; } catch { return false; } };
async function once(home, holdMs) {
  const t0 = Date.now(); const n0 = log(home).length;
  const c = spawn(EXE, [], { env: { ...process.env, AIDEV_HOME: home }, stdio: 'ignore' });
  const gone = new Promise((r) => c.once('exit', r));
  let tKey = null, tFile = null, tPong = null;
  while (Date.now() - t0 < holdMs) {
    const t = Date.now() - t0;
    if (tKey === null && key(home)) tKey = t;
    if (tFile === null && fs.existsSync(path.join(home, 'audit-keys.json'))) tFile = t;
    if (tPong === null && log(home).slice(n0).some((e) => e.event === 'engine:pong')) tPong = t;
    await sleep(20);
  }
  execFileSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); await gone;
  const ev = log(home).slice(n0).filter((e) => ['app:os-key', 'app:ready', 'audit:keyring', 'engine:pong'].includes(e.event));
  return { tKey, tFile, tPong, log: ev };
}
for (let i = 0; i < 4; i++) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'do lan dau '));
  const first = await once(home, i === 3 ? 16000 : 6000);
  const second = await once(home, 6000);
  console.log(JSON.stringify({ i, first, second }));
}
