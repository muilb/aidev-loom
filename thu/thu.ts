import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
const modes = process.argv.slice(2);
for (const mode of modes) for (let i = 1; i <= 4; i++) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'thu-')), 'pids');
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'engine.ts'), mode, f], { encoding: 'utf8', timeout: 20000 });
  const at = Date.now();
  while (Date.now() - at < 3000) spawnSync(process.execPath, ['-e', '0']);
  const [m, root] = fs.readFileSync(`${f}.root`, 'utf8').split(' ');
  const [g, c] = fs.readFileSync(f, 'utf8').split(' ').map(Number);
  console.log(`${mode} #${i} (${m}) exit=${r.status}: cmd=${alive(Number(root)) ? 'SỐNG' : 'chết'} script=${alive(g as number) ? 'SỐNG' : 'chết'} con=${alive(c as number) ? 'SỐNG' : 'chết'} ${r.stderr.trim().slice(0, 200)}`);
  for (const p of [g, c]) try { process.kill(p as number); } catch { /* đã chết */ }
}
