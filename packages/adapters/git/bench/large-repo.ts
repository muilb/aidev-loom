// S6 — đo trên "repo lớn" tổng hợp: worktree add (đầy đủ / sparse cone), status, clean -ffdx.
// Chạy: pnpm --filter @aidev/adapter-git bench   (AIDEV_S6_FILES=20000, AIDEV_S6_DIRS=200)
// Repo tạo bằng `git fast-import` (không cần ghi 20k file ra đĩa ở repo chính); không tải repo thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProcessRunner } from '@aidev/adapter-process';
import { createDefaultGit, resolveGit, safetyConfig } from '../src/index.ts';

const FILES = Number(process.env['AIDEV_S6_FILES'] ?? '20000');
const DIRS = Number(process.env['AIDEV_S6_DIRS'] ?? '200');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 's6 bench thư mục '));
// AIDEV_S6_CHECKOUT_WORKERS=0 → checkout song song theo số CPU (git ≥ 2.32); mặc định git = 1.
const workers = process.env['AIDEV_S6_CHECKOUT_WORKERS'];
const { git, workspace: ws } = createDefaultGit({
  emptyHooksDir: path.join(root, 'hooks'),
  ...(workers !== undefined ? { extraConfig: { 'checkout.workers': workers } } : {}),
});
const rows: [string, string][] = [];

async function time<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  const r = await fn();
  rows.push([label, `${Date.now() - t} ms`]);
  return r;
}

function fastImportStream(): string {
  const parts: string[] = ['commit refs/heads/main', 'committer S6 <s6@example.invalid> 0 +0000', 'data 4', 'base'];
  for (let i = 0; i < FILES; i++) {
    const body = `export const v${i} = ${i}; // ${'x'.repeat(i % 200)}\n`;
    parts.push(`M 100644 inline pkg${i % DIRS}/src/file${i}.ts`, `data ${Buffer.byteLength(body)}`, body);
  }
  return `${parts.join('\n')}\n`;
}

function countFiles(dir: string): number {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.parentPath.includes('.git')).length;
}

async function main(): Promise<void> {
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  await git.run(repo, ['init', '-q', '-b', 'main']);
  // GitClient không nhận stdin → chạy fast-import qua runner với cùng tiền tố an toàn.
  await time(`fast-import ${FILES} file / ${DIRS} thư mục`, () =>
    createProcessRunner().run({
      command: resolveGit(),
      args: [...safetyConfig(path.join(root, 'hooks')), 'fast-import', '--quiet'],
      cwd: repo,
      timeoutMs: 600_000,
      stdin: fastImportStream(),
    }),
  );
  const base = await git.out(repo, ['rev-parse', 'refs/heads/main']);

  const full = path.join(root, 'wt đầy đủ');
  const fullGitDir = (await time('worktree add (đầy đủ)', () => ws.addWorktree({ repo, path: full, branch: 'aidev/bench/full', startSha: base }))).gitDir;
  const sparse = path.join(root, 'wt sparse');
  await time('worktree add --no-checkout + sparse cone 2 thư mục + checkout', () =>
    ws.addWorktree({ repo, path: sparse, branch: 'aidev/bench/sparse', startSha: base, sparse: ['pkg1', 'pkg2'] }),
  );
  rows.push(['số file: đầy đủ / sparse', `${countFiles(full)} / ${countFiles(sparse)}`]);
  await time('git status (đầy đủ, lần đầu)', () => git.run(full, ['status', '--porcelain']));
  await time('git status (đầy đủ, lần 2)', () => git.run(full, ['status', '--porcelain']));
  await time('git status (sparse)', () => git.run(sparse, ['status', '--porcelain']));
  await time('cleanTree (đầy đủ, không có gì để xoá)', () => ws.cleanTree({ worktree: full, gitDir: fullGitDir, keepDirs: ['node_modules'] }));
  for (let i = 0; i < 2000; i++) {
    fs.mkdirSync(path.join(full, 'node_modules', `p${i % 50}`), { recursive: true });
    fs.writeFileSync(path.join(full, 'node_modules', `p${i % 50}`, `f${i}.js`), 'x');
    fs.mkdirSync(path.join(full, 'dist', `d${i % 50}`), { recursive: true });
    fs.writeFileSync(path.join(full, 'dist', `d${i % 50}`, `f${i}.js`), 'x');
  }
  await time('cleanTree (xoá 2000 file dist, giữ 2000 file node_modules)', () => ws.cleanTree({ worktree: full, gitDir: fullGitDir, keepDirs: ['node_modules'] }));
  await time('worktree remove --force (đầy đủ)', () => git.run(repo, ['worktree', 'remove', '--force', full], { timeoutMs: 600_000 }));

  console.log(`\nS6 bench — ${os.cpus().length} CPU, ${os.release()}, git ${await git.out(repo, ['--version'])}\n`);
  console.log('| Bước | Thời gian |\n|---|---|');
  for (const [k, v] of rows) console.log(`| ${k} | ${v} |`);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

await main();
