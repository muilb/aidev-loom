/**
 * S2 — đo độ trễ guard (offline, không gọi Claude): `pnpm --filter @aidev/spike-s2 run bench [-- --n 40]`.
 * In p50/p95 (ms) cho: chuỗi tĩnh (bước 0–3), guard Node/PowerShell spawn mỗi lần, qua cmd.exe, persistent;
 * 1 và 3 guard (tuần tự / song song).
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateStatic, type ChainConfig } from './chain.ts';
import { PersistentGuard, runGuards, type GuardInput, type GuardSpec } from './guards.ts';
import { pathEnvFor } from './hook.ts';
import { buildSensitiveSet } from './sensitive.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const guardsDir = path.resolve(here, '..', 'guards');
const nodeGuard = path.join(guardsDir, 'no-customer-data.ts');
const psGuard = path.join(guardsDir, 'no-customer-data.ps1');
const PS = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psGuard];

export function pct(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] ?? NaN;
}

type Stat = { p50: number; p95: number; max: number; notAllow: number };

/** Đo `n` lần; đếm số lần kết quả không phải allow (guard mẫu luôn allow với input này → phải bằng 0). */
async function time(n: number, fn: () => Promise<unknown>): Promise<Stat> {
  const xs: number[] = [];
  let notAllow = 0;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    const r = (await fn()) as { verdict?: { decision: string }; decision?: string } | undefined;
    xs.push(performance.now() - t);
    if ((r?.verdict?.decision ?? r?.decision) !== 'allow') notAllow++;
  }
  return { p50: pct(xs, 50), p95: pct(xs, 95), max: Math.max(...xs), notAllow };
}

function spec(name: string, argv: string[], mode: GuardSpec['mode']): GuardSpec {
  return { name, argv, mode, timeoutMs: 10_000 };
}

async function main(): Promise<void> {
  const nArg = process.argv.indexOf('--n');
  const n = nArg > 0 ? Number(process.argv[nArg + 1]) : 30;
  const worktree = process.cwd();
  const input: GuardInput = {
    event: 'pre_tool', provider: 'claude', tool: 'Read', input: { file_path: 'src/index.ts' }, paths: [path.join(worktree, 'src/index.ts')],
    cwd: worktree, worktree, sessionId: 'bench', projectPath: worktree, readScope: 'worktree',
  };
  const env = pathEnvFor(worktree);
  const cfg: ChainConfig = {
    profile: 'workspace-write', worktree, readScope: 'worktree', readAllow: [], vars: { HOME: os.homedir() },
    sensitive: buildSensitiveSet({ home: os.homedir(), appData: process.env['APPDATA'] ?? '', aidevHome: path.join(os.homedir(), '.aidev'), worktree }, env),
  };
  const rows: [string, Stat][] = [];
  const add = async (label: string, fn: () => Promise<unknown>, runs = n) => {
    const st = await time(runs, fn);
    rows.push([label, st]);
    console.log(label.padEnd(44), JSON.stringify(st, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)));
  };
  const persistent = new Map<string, PersistentGuard>();
  const nodeSpawn = spec('node', [process.execPath, nodeGuard], 'spawn');
  const nodeCmd = { ...spec('node-cmd', ['cmd.exe', '/d', '/s', '/c', `"node "${nodeGuard}""`], 'spawn'), verbatim: true };
  const psSpawn = spec('ps', PS, 'spawn');
  const nodeLive = (i: number) => spec(`node-live-${i}`, [process.execPath, nodeGuard, '--lines'], 'persistent');
  const psLive = (i: number) => spec(`ps-live-${i}`, [...PS, '-Lines'], 'persistent');

  await add('static chain Read (bước 0–3)', async () => evaluateStatic(cfg, 'Read', { file_path: 'src/x.ts' }, env), 200);
  await add('static chain Bash (lexer)', async () => evaluateStatic(cfg, 'Bash', { command: 'cd src && cat a.ts | grep x > out.txt' }, env), 200);
  await add('node.exe -e "" (mốc khởi động)', () => runGuards([spec('n0', [process.execPath, '-e', ''], 'spawn')], input, persistent));
  await add('powershell -Command exit (mốc)', () => runGuards([spec('p0', ['powershell.exe', '-NoProfile', '-Command', 'exit 0'], 'spawn')], input, persistent), Math.min(n, 20));
  await add('node spawn x1', () => runGuards([nodeSpawn], input, persistent));
  await add('node spawn x3 tuần tự', () => runGuards([nodeSpawn, { ...nodeSpawn, name: 'b' }, { ...nodeSpawn, name: 'c' }], input, persistent));
  await add('node spawn x3 song song', () => runGuards([nodeSpawn, { ...nodeSpawn, name: 'b' }, { ...nodeSpawn, name: 'c' }], input, persistent, true));
  await add('node qua cmd.exe /c x1', () => runGuards([nodeCmd], input, persistent));
  await add('powershell 5.1 spawn x1', () => runGuards([psSpawn], input, persistent), Math.min(n, 20));
  await add('powershell 5.1 spawn x3 tuần tự', () => runGuards([psSpawn, { ...psSpawn, name: 'b' }, { ...psSpawn, name: 'c' }], input, persistent), Math.min(n, 10));
  await add('powershell 5.1 spawn x3 song song', () => runGuards([psSpawn, { ...psSpawn, name: 'b' }, { ...psSpawn, name: 'c' }], input, persistent, true), Math.min(n, 10));
  const coldNode = new PersistentGuard(nodeLive(9), worktree);
  await add('node persistent: lần đầu (khởi động)', () => coldNode.check(input), 1);
  coldNode.stop();
  const coldPs = new PersistentGuard(psLive(9), worktree);
  await add('powershell persistent: lần đầu (khởi động)', () => coldPs.check(input), 1);
  coldPs.stop();
  for (const g of [nodeLive(0), nodeLive(1), nodeLive(2), psLive(0), psLive(1), psLive(2)]) {
    const pg = new PersistentGuard(g, worktree);
    persistent.set(g.name, pg);
    await pg.check(input);
  }
  await add('node persistent x1 (ấm)', () => runGuards([nodeLive(0)], input, persistent), n * 3);
  await add('node persistent x3 tuần tự (ấm)', () => runGuards([nodeLive(0), nodeLive(1), nodeLive(2)], input, persistent), n * 3);
  await add('powershell persistent x1 (ấm)', () => runGuards([psLive(0)], input, persistent), n * 3);
  await add('powershell persistent x3 tuần tự (ấm)', () => runGuards([psLive(0), psLive(1), psLive(2)], input, persistent), n * 3);
  await add('powershell persistent x3 song song (ấm)', () => runGuards([psLive(0), psLive(1), psLive(2)], input, persistent, true), n * 3);
  for (const pg of persistent.values()) pg.stop();
  console.log(`\nmáy: ${os.cpus()[0]?.model ?? '?'} x${os.cpus().length}, ${os.release()}, node ${process.version}, n=${n}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
