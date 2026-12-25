import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTreeKiller, onTreeKillFallback } from '../packages/adapters/process/src/job-object.ts';
import { finishTreeKills } from '../packages/adapters/process/src/taskkill.ts';
const [mode = '', pidfile = ''] = process.argv.slice(2);
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const tk = 'C:\\Windows\\System32\\taskkill.exe';
const gate = path.join(import.meta.dirname, 'gate.ts');
const root = spawn('C:\\Windows\\System32\\cmd.exe', ['/d', '/v:off', '/s', '/c', `"node "${gate}" "${pidfile}""`], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
const killer = createTreeKiller();
const tree = killer.attach(root.pid as number);
onTreeKillFallback((f) => process.stderr.write(JSON.stringify(f)));
const t = setInterval(() => {
  if (!fs.existsSync(pidfile) || fs.readFileSync(pidfile, 'utf8') === '') return;
  clearInterval(t);
  fs.writeFileSync(`${pidfile}.root`, `${killer.method} ${root.pid}`);
  setTimeout(() => {
    if (mode === 'kill-exit') { tree.kill(); process.exit(0); }
    if (mode === 'kill-cho-3s') { tree.kill(); sleep(3000); process.exit(0); }
    if (mode === 'close-bi-giet') { tree.kill(); tree.dispose(); const t0 = Date.now(); const ok = finishTreeKills(); process.stderr.write(` finish=${ok} ${Date.now() - t0}ms`); process.kill(process.pid, 'SIGKILL'); }
    if (mode === 'chi-exit') process.exit(0);
    if (mode === 'detached-exit') { spawn(tk, ['/PID', String(root.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, detached: true }); process.exit(0); }
  }, 300);
}, 50);
