// Tạm (Ra Soat, T-08-14), không commit: đo từng lệnh git trong cleanTree trên repo tổng hợp.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProcessRunner } from '@aidev/adapter-process';
import { cleanTree, createDefaultGit, resolveGit, safetyConfig, type GitClient } from '../src/index.ts';

const FILES = Number(process.env['FILES'] ?? '50000');
const DIRS = Number(process.env['DIRS'] ?? '500');
const REPS = Number(process.env['REPS'] ?? '6');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-do-'));
const { git, workspace: ws } = createDefaultGit({ emptyHooksDir: path.join(root, 'hooks') });
type Rec = { name: string; from: number; to: number; out: number };
let recs: Rec[] = [];
const label = (a: readonly string[]): string => {
  const x: string[] = [];
  for (let i = 0; i < a.length; i++) {
    const v = a[i] ?? '';
    if (v === '-c' || v === '-C') { i++; continue; }
    if (v.startsWith('--git-dir') || v.startsWith('--work-tree')) continue;
    x.push(v);
  }
  return x.slice(0, 5).join(' ').slice(0, 70);
};
const timed: GitClient = {
  run: async (cwd, args, opts) => {
    const from = performance.now();
    const r = await git.run(cwd, args, opts);
    recs.push({ name: label(args), from, to: performance.now(), out: r.stdout.length });
    return r;
  },
  out: async (cwd, args, opts) => (await timed.run(cwd, args, opts)).stdout.trim(),
};
const med = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
try {
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  await git.run(repo, ['init', '-q', '-b', 'main']);
  const parts = ['commit refs/heads/main', 'committer S6 <s6@example.invalid> 0 +0000', 'data 4', 'base'];
  for (let i = 0; i < FILES; i++) {
    const body = `export const v${i} = ${i}; // ${'x'.repeat(i % 200)}\n`;
    parts.push(`M 100644 inline pkg${i % DIRS}/src/file${i}.ts`, `data ${Buffer.byteLength(body)}`, body);
  }
  await createProcessRunner().run({ command: resolveGit(), args: [...safetyConfig(path.join(root, 'hooks')), 'fast-import', '--quiet'], cwd: repo, timeoutMs: 600_000, stdin: `${parts.join('\n')}\n` });
  const base = await git.out(repo, ['rev-parse', 'refs/heads/main']);
  const wt = path.join(root, 'wt');
  const t = performance.now();
  const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/bench/x', startSha: base });
  console.log(`tạo worktree ${FILES} file: ${Math.round(performance.now() - t)} ms; ${os.availableParallelism()} CPU; ${os.tmpdir().slice(0, 2)}`);
  const totals: number[] = [];
  const idle: number[] = [];
  const by = new Map<string, { ms: number[]; n: number; out: number; at: number[] }>();
  for (let k = 0; k <= REPS; k++) {
    recs = [];
    const s = performance.now();
    await cleanTree(timed, { worktree: wt, gitDir, keepDirs: ['node_modules'] });
    const total = performance.now() - s;
    console.log(`lần ${k}${k === 0 ? ' (nguội, không tính)' : ''}: ${Math.round(total)} ms`);
    if (k === 0) continue;
    totals.push(total);
    let end = s;
    let gap = 0;
    for (const r of [...recs].sort((a, b) => a.from - b.from)) { if (r.from > end) gap += r.from - end; end = Math.max(end, r.to); }
    idle.push(gap + (s + total - end));
    const g = new Map<string, Rec[]>();
    for (const r of recs) g.set(r.name, [...(g.get(r.name) ?? []), r]);
    for (const [name, rs] of g) {
      const e = by.get(name) ?? { ms: [], n: rs.length, out: rs[0]?.out ?? 0, at: [] };
      e.ms.push(Math.max(...rs.map((r) => r.to)) - Math.min(...rs.map((r) => r.from)));
      e.at.push(Math.min(...rs.map((r) => r.from)) - s);
      by.set(name, e);
    }
  }
  console.log(`\ntổng: trung vị ${Math.round(med(totals))} ms, nhỏ nhất ${Math.round(Math.min(...totals))}, lớn nhất ${Math.round(Math.max(...totals))}; ngoài git (JS, fs): trung vị ${Math.round(med(idle))} ms`);
  console.log('| Bắt đầu (ms) | Lệnh | Số lần | Từ đầu tới cuối, trung vị (ms) |\n|---|---|---|---|');
  for (const [name, e] of [...by].sort((a, b) => med(a[1].at) - med(b[1].at))) console.log(`| ${Math.round(med(e.at))} | ${name} | ${e.n} | ${Math.round(med(e.ms))} |`);
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
