// T-08-26: `project.proposeChecks` qua engine với git thật (F08 R13, AC-08-13).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { defaultEngineGit, repoRootPort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

it('AC-08-13: đọc ở commit, không đọc file sửa mà chưa commit; quá trần → null', async () => {
  const dir = path.join(tempHome('aidev đề xuất '), 'dự án');
  fs.mkdirSync(path.join(dir, 'con'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"scripts":{}}');
  fs.writeFileSync(path.join(dir, 'con', 'go.mod'), 'module x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  const sha = git(dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"scripts":{"test":"vitest"}}');
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '');
  const engineGit = defaultEngineGit(tempHome(), () => {});
  if (!engineGit) throw new Error('không có git');
  const port = repoRootPort(engineGit.git);
  expect(await port.rootFiles(dir, sha)).toEqual(['package.json']);
  expect(await port.readText(dir, sha, 'package.json', 1024)).toBe('{"scripts":{}}');
  expect(await port.readText(dir, sha, 'package.json', 3)).toBeNull();
});
