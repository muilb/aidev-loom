// Repo git thật có kho memory, dùng chung cho `memory-lint.test.ts` và `memory-lint.perf.test.ts`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.ts';

export const DIR = '.aidev/memory/';
export const md = (id: string, o: { type?: string; body?: string; paths?: string; sources?: boolean } = {}) =>
  `---\nid: ${id}\ntitle: T ${id}\nsummary: s\ntype: ${o.type ?? 'pitfall'}\npaths: [${o.paths ?? ''}]\n${o.sources === false ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? ''}\n`;

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

export function commit(root: string, files: Record<string, string>): string {
  put(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

export function repo(files: Record<string, string>): { root: string; sha: string } {
  const root = path.join(tempHome('aidev lint '), 'dự án');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  return { root, sha: commit(root, { 'src/a.ts': '1\n', ...files }) };
}
