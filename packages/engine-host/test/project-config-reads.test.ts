// `project.config` đọc mỗi ref một lần trong một lời gọi (T-12-62). Trên Windows mỗi tiến trình git mất vài chục ms.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { GitClient } from '@aidev/adapter-git';
import { projectConfig } from '@aidev/service-config';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, gitConfigReader } from '../src/index.ts';
import { tempHome } from './helpers.ts';

function setup() {
  const fail = (err: unknown) => {
    throw err;
  };
  const engineGit = defaultEngineGit(tempHome(), fail);
  if (!engineGit) throw new Error('không có git');
  const calls: string[] = [];
  const { git } = engineGit;
  const counted: GitClient = { ...git, run: (repo, args, opts) => (calls.push(args.find((a) => !a.startsWith('-')) ?? ''), git.run(repo, args, opts)) };
  const repo = tempHome('aidev đọc cấu hình ');
  const sh = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (label: string) => {
    fs.writeFileSync(path.join(repo, '.aidev/roles.yaml'), `schema: aidev/roles@1\nroles: {}\n# ${label}\n`);
    sh('add', '-A');
    sh('commit', '-q', '-m', label);
    const sha = sh('rev-parse', 'HEAD');
    sh('update-ref', 'refs/remotes/origin/main', sha);
    return sha;
  };
  sh('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, '.aidev'));
  const project = { path: repo, remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: 1 };
  const deps = { git: gitConfigReader({ ...engineGit, git: counted }, fail), project: () => project };
  const read = async () => {
    calls.length = 0;
    const out = await projectConfig(deps, 'p');
    return { out, calls: [...calls] };
  };
  return { repo, commit, read };
}

describe('project.config đọc git gọn (T-12-62)', () => {
  it('một lời gọi: mỗi ref đọc một lần, không quá 4 lệnh git khi object đã kiểm', async () => {
    const { commit, read } = setup();
    commit('một');
    await read();
    const { calls } = await read();
    expect(calls.filter((c) => c === 'for-each-ref')).toHaveLength(1);
    for (const name of ['symbolic-ref', 'show-ref', 'rev-parse']) expect(calls, name).not.toContain(name);
    expect(calls.length, calls.join(', ')).toBeLessThanOrEqual(4);
  }, 60_000);

  it('AC-12-54 (engine): năm file cấu hình, cả đuôi `.yml`, luôn có trong danh sách dù `.aidev/` rất nhiều file; vẫn không quá 4 lệnh git', async () => {
    const { commit, read, repo } = setup();
    const put = (file: string) => {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), 'x: 1\n');
    };
    for (let i = 0; i < 520; i++) put(`.aidev/memory/m${i}.md`);
    for (let i = 0; i < 120; i++) put(`.aidev/agents/a${i}.md`);
    const yml = ['checks', 'guards', 'policy', 'project', 'roles'].map((n) => `.aidev/${n}.yml`);
    yml.forEach(put);
    commit('nhiều');
    await read();
    const { out, calls } = await read();
    const got = out.files.map((f) => f.path);
    expect(got).toEqual(expect.arrayContaining([...yml, '.aidev/roles.yaml']));
    expect(got).toHaveLength(100);
    expect(calls.length, calls.join(', ')).toBeLessThanOrEqual(4);
    expect(out.guards.errors).toEqual([]);
  }, 60_000);

  it('AC-12-54 (engine): file `.yml` chưa commit vẫn có trong danh sách khi `.aidev/memory/` có hơn 500 file chưa commit', async () => {
    const { commit, read, repo } = setup();
    commit('một');
    fs.mkdirSync(path.join(repo, '.aidev/memory'));
    for (let i = 0; i < 520; i++) fs.writeFileSync(path.join(repo, `.aidev/memory/m${i}.md`), 'x');
    fs.writeFileSync(path.join(repo, '.aidev/project.yml'), 'x: 1\n');
    expect((await read()).out.files).toEqual([{ path: '.aidev/project.yml', uncommitted: true }, { path: '.aidev/roles.yaml', uncommitted: false }]);
  }, 60_000);

  it('ref đổi ngoài app giữa hai lời gọi → lời gọi sau thấy commit mới', async () => {
    const { commit, read, repo } = setup();
    const first = commit('một');
    expect(JSON.stringify((await read()).out)).toContain(first);
    fs.writeFileSync(path.join(repo, '.aidev/guards.yaml'), 'schema: aidev/guards@1\nguards: []\n');
    const second = commit('hai');
    const { out } = await read();
    expect(JSON.stringify(out)).toContain(second);
    expect(JSON.stringify(out)).not.toContain(first);
    expect(out.files.map((f) => f.path)).toContain('.aidev/guards.yaml');
  }, 60_000);
});
