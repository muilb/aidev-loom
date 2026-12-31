// T-08-22: đo từng bước của `cleanTree` khi cây sạch (không có gì để xoá).
// Chạy trong packages/adapters/git: node bench/clean-tree-steps.ts [số lượt] [KB mỗi file]
// Vắng KB = file khoảng 130 byte như `large-repo.ts`; có KB = cỡ trung bình khoảng gấp đôi số đó. Repo tạm tự xoá khi xong.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { ProcessRunner } from '@aidev/contracts';
import { createProcessRunner } from '@aidev/adapter-process';
import { createDefaultGit, gitSubcommand, resolveGit, safetyConfig } from '../src/index.ts';

const FILES = Number(process.env['AIDEV_S6_FILES'] ?? '50000');
const DIRS = 500;
const ROUNDS = Number(process.argv[2] ?? '5');
const KB = Number(process.argv[3] ?? '0');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-steps-'));

interface Call {
  name: string;
  start: number;
  end: number;
}
let calls: Call[] = [];
const inner = createProcessRunner();
const runner: ProcessRunner = {
  ...inner,
  run: async (req) => {
    const start = performance.now();
    const res = await inner.run(req);
    const sub = gitSubcommand(req.args) ?? '?';
    const rest = req.args.slice(req.args.indexOf(sub) + 1).filter((a) => a.startsWith('-'));
    calls.push({ name: [sub, ...rest.slice(0, 2)].join(' '), start, end: performance.now() });
    return res;
  },
};

function fastImportStream(): string {
  const parts: string[] = ['commit refs/heads/main', 'committer S6 <s6@example.invalid> 0 +0000', 'data 4', 'base'];
  for (let i = 0; i < FILES; i++) {
    const line = `export const v${i} = ${i}; // ${'x'.repeat(i % 200)}\n`;
    const body = line.repeat(KB > 0 ? Math.ceil((KB * 1024 * (1 + (i % 7) / 3)) / 130) : 1);
    parts.push(`M 100644 inline pkg${i % DIRS}/src/file${i}.ts`, `data ${Buffer.byteLength(body)}`, body);
  }
  return `${parts.join('\n')}\n`;
}

/** Thời gian từng đoạn liền nhau của một lượt: lệnh git chạy tuần tự, phần băm song song gộp một dòng, và phần Node ở giữa. */
function segments(start: number, end: number): [string, number][] {
  const hash = calls.filter((c) => c.name.startsWith('update-index'));
  const rest = calls.filter((c) => !hash.includes(c));
  const joined: Call = {
    name: `băm lại file, ${hash.length / 2} process song song`,
    start: Math.min(...hash.map((c) => c.start)),
    end: Math.max(...hash.map((c) => c.end)),
  };
  const out: [string, number][] = [];
  let at = start;
  let node = 0;
  for (const c of [...rest, ...(hash.length > 0 ? [joined] : [])].sort((a, b) => a.start - b.start)) {
    node += Math.max(0, c.start - at);
    out.push([c.name, c.end - c.start]);
    at = Math.max(at, c.end);
  }
  return [...out, ['phần Node giữa các lệnh', node + end - at]];
}

const median = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1] ?? Number.NaN;

async function main(): Promise<void> {
  const { git, workspace: ws } = createDefaultGit({ runner, emptyHooksDir: path.join(root, 'hooks') });
  const repo = path.join(root, 'repo');
  const worktree = path.join(root, 'wt');
  fs.mkdirSync(repo);
  await git.run(repo, ['init', '-q', '-b', 'main']);
  const args = [...safetyConfig(path.join(root, 'hooks')), 'fast-import', '--quiet'];
  await inner.run({ command: resolveGit(), args, cwd: repo, timeoutMs: 600_000, stdin: fastImportStream() });
  const startSha = await git.out(repo, ['rev-parse', 'refs/heads/main']);
  const { gitDir } = await ws.addWorktree({ repo, path: worktree, branch: 'aidev/bench/steps', startSha });
  await git.run(worktree, ['status', '--porcelain']);

  const steps = new Map<string, number[]>();
  const add = (name: string, ms: number): void => void steps.set(name, [...(steps.get(name) ?? []), ms]);
  for (let i = 0; i < ROUNDS; i++) {
    calls = [];
    const start = performance.now();
    await ws.cleanTree({ worktree, gitDir, keepDirs: ['node_modules'] });
    const end = performance.now();
    for (const [name, ms] of segments(start, end)) add(name, ms);
    add('**Tổng**', end - start);
  }
  console.log(`\n${FILES} file, ${os.availableParallelism()} CPU, ${await git.out(repo, ['--version'])}, trung vị ${ROUNDS} lượt\n`);
  console.log('| Bước | ms |\n|---|---|');
  for (const [name, ms] of steps) console.log(`| ${name} | ${Math.round(median(ms))} |`);
}

try {
  await main();
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
