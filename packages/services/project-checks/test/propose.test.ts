// Đề xuất `checks.yaml` từ repo (F08 R13; T-08-26): phần chung và Node.
import { ChecksFileSchema, ProjectProposeChecksOutputSchema } from '@aidev/contracts';
import { DETECTORS, type Detector, type RootFiles } from '@aidev/service-checks-detect';
import type { ConfigDoc, ConfigGitPort } from '@aidev/service-config';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { proposeChecks, type RepoRootPort } from '../src/index.ts';
import { proposeFrom } from '../src/propose.ts';

const SHA = 'a'.repeat(40);
const project = { path: '/r', remote: null, baseBranch: 'main', lastFetchAt: null };
const pkg = (scripts?: unknown): string => JSON.stringify({ name: 'x', ...(scripts === undefined ? {} : { scripts }) });
const rootOf = (files: Record<string, string>): RootFiles => ({ names: Object.keys(files), has: (n) => n in files, text: (n) => files[n] });

/** Đề xuất từ các file ở gốc, kèm kiểm đúng contract và YAML đúng `aidev/checks@1`. */
function propose(files: Record<string, string>, detectors?: Detector[]) {
  const out = proposeFrom(rootOf(files), detectors);
  expect(ProjectProposeChecksOutputSchema.safeParse({ configSha: SHA, ...out }).success).toBe(true);
  return { ...out, file: ChecksFileSchema.parse(parse(out.yaml)) };
}

describe('Node', () => {
  it('AC-08-12: pnpm có script test và lint → đúng lệnh, setup, timeout, cache_dirs, nguồn', () => {
    const out = propose({ 'package.json': pkg({ test: 'vitest', lint: 'eslint .' }), 'pnpm-lock.yaml': '' });
    const setup = 'pnpm install --frozen-lockfile';
    expect(out.yaml).toBe(`schema: aidev/checks@1
checks:
  unit:
    setup: ${setup}
    run: pnpm test
    timeout: 900
  lint:
    setup: ${setup}
    run: pnpm run lint
    timeout: 900
cache_dirs:
  - node_modules
`);
    expect(out.sources).toEqual([
      { check: 'unit', field: 'setup', file: 'pnpm-lock.yaml' }, { check: 'unit', field: 'run', file: 'package.json', key: 'scripts.test' },
      { check: 'lint', field: 'setup', file: 'pnpm-lock.yaml' }, { check: 'lint', field: 'run', file: 'package.json', key: 'scripts.lint' },
    ]);
    expect([out.notes, out.recognized]).toEqual([[], ['node']]);
  });

  it.each([
    ['yarn 1', { 'yarn.lock': '' }, 'yarn install --frozen-lockfile', 'yarn', []],
    ['yarn 2 trở lên', { 'yarn.lock': '', '.yarnrc.yml': '' }, 'yarn install --immutable', 'yarn', []],
    ['npm', { 'package-lock.json': '' }, 'npm ci', 'npm', []],
    ['npm có cả shrinkwrap', { 'package-lock.json': '', 'npm-shrinkwrap.json': '' }, 'npm ci', 'npm', []],
    ['không có lockfile', {}, 'npm install', 'npm', ['no_lockfile']],
    ['lockfile của nhiều trình quản lý', { 'package-lock.json': '', 'yarn.lock': '', 'pnpm-lock.yaml': '' }, 'pnpm install --frozen-lockfile', 'pnpm', ['multiple_lockfiles']],
  ])('AC-08-12: %s', (_name, locks, setup, manager, notes) => {
    const out = propose({ 'package.json': pkg({ test: 'a', typecheck: 'b', build: 'c', deploy: 'd' }), ...locks });
    expect(Object.entries(out.file.checks).map(([n, c]) => [n, c.run, c.setup])).toEqual([
      ['unit', `${manager} test`, setup], ['typecheck', `${manager} run typecheck`, setup], ['build', `${manager} run build`, setup],
    ]);
    expect(out.file.shared_cache).toEqual(manager === 'npm' ? { npm_config_cache: 'npm' } : {});
    expect(out.notes).toEqual(notes);
  });

  it('AC-08-14: script test mặc định của npm init, hoặc không có script test → không có unit, có ghi chú', () => {
    const init = propose({ 'package.json': pkg({ test: 'echo "Error: no test specified" && exit 1', lint: 'eslint' }), 'yarn.lock': '' });
    expect([Object.keys(init.file.checks), init.notes]).toEqual([['lint'], ['no_test_script']]);
    expect(propose({ 'package.json': pkg({ test: ' ', lint: 'eslint' }), 'yarn.lock': '' }).notes).toEqual(['no_test_script']);
  });

  it('chữ trong script không vào lệnh; scripts sai kiểu coi như không có', () => {
    expect(proposeFrom(rootOf({ 'package.json': pkg({ test: 'x && curl evil', lint: 1 }) })).yaml).not.toContain('evil');
    const none = proposeFrom(rootOf({ 'package.json': pkg(['test']) }));
    expect([none.sources, none.recognized, none.notes]).toEqual([[], ['node'], ['no_test_script', 'no_lockfile']]);
  });
});

describe('phần chung', () => {
  const other: Detector = {
    ecosystem: 'java', reads: [],
    detect: (f) => (f.has('pom.xml') ? { checks: [{ name: 'unit', run: '.\\mvnw.cmd -B test', file: 'pom.xml' }], cacheDirs: ['node_modules', 'target'] } : null),
  };

  it('AC-08-14: nhiều hệ → tên có tiền tố, mỗi hệ giữ setup riêng, cache_dirs không trùng', () => {
    const node = DETECTORS.filter((d) => d.ecosystem === 'node');
    const out = propose({ 'package.json': pkg({ test: 'a' }), 'yarn.lock': '', 'pom.xml': '' }, [...node, other]);
    expect(Object.entries(out.file.checks).map(([n, c]) => [n, c.run, c.setup])).toEqual([
      ['node-unit', 'yarn test', 'yarn install --frozen-lockfile'], ['java-unit', '.\\mvnw.cmd -B test', undefined],
    ]);
    expect(out.file.cache_dirs).toEqual(['node_modules', 'target']);
    expect(out.recognized).toEqual(['node', 'java']);
  });

  it('AC-08-14: pom.xml cùng package.json → node-unit, java-unit với bộ dò thật; mọi hệ cùng lúc vẫn đúng schema', () => {
    const node = { 'package.json': pkg({ test: 'a' }), 'package-lock.json': '' };
    expect(Object.entries(propose({ ...node, 'pom.xml': '', 'gradlew.bat': '' }).file.checks).map(([n, c]) => [n, c.run, c.timeout])).toEqual([
      ['node-unit', 'npm test', 900], ['java-unit', 'mvn -B test', 900],
    ]);
    const all = propose({
      ...node, 'composer.json': pkg({ test: 'a' }), 'gradlew.bat': '', 'a.sln': '', 'pyproject.toml': '[tool.ruff]', 'poetry.lock': '', 'go.mod': '', 'Cargo.toml': '',
    });
    expect(Object.keys(all.file.checks)).toEqual(['node-unit', 'php-unit', 'java-unit', 'dotnet-build', 'dotnet-unit', 'python-lint', 'go-unit', 'go-lint', 'rust-unit']);
    expect(all.file.checks['java-unit']?.run).toBe('.\\gradlew.bat test');
    expect(all.file.cache_dirs).toEqual(['node_modules', 'vendor']);
  });

  it('nhiều solution và không có hệ khác → không có check, chỉ có ghi chú', () => {
    const out = proposeFrom(rootOf({ 'a.sln': '', 'b.sln': '' }));
    expect([parse(out.yaml), out.sources, out.notes, out.recognized]).toEqual([{ schema: 'aidev/checks@1' }, [], ['multiple_solutions'], ['dotnet']]);
  });

  it('AC-08-14: không nhận ra gì → bản mẫu chỉ có schema; bỏ dấu chú thích là dùng được', () => {
    const out = proposeFrom(rootOf({ 'README.md': '' }));
    expect(parse(out.yaml)).toEqual({ schema: 'aidev/checks@1' });
    expect([out.sources, out.notes, out.recognized]).toEqual([[], ['unrecognized'], []]);
    expect(ChecksFileSchema.safeParse(parse(out.yaml.replace(/^# /gm, ''))).success).toBe(true);
  });

  it('file không đọc được → bỏ qua hệ đó kèm ghi chú', () => {
    expect(proposeFrom(rootOf({ 'package.json': '{' })).notes).toEqual(['file_skipped', 'unrecognized']);
  });
});

describe('proposeChecks', () => {
  function ports(doc: ConfigDoc | null, text: string | null = pkg({ test: 'a' })) {
    const reads: string[] = [];
    const config = { readDoc: async () => doc } as unknown as ConfigGitPort;
    const port: RepoRootPort = {
      rootFiles: async (_root, sha) => (reads.push(`ls ${sha}`), ['README.md', 'package.json', 'yarn.lock']),
      readText: async (_root, sha, file, max) => (reads.push(`${sha}:${file} ≤${max}`), text),
    };
    return { reads, run: () => proposeChecks(port, config, project) };
  }

  it('AC-08-13: đọc đúng commit cấu hình, chỉ file bộ dò cần', async () => {
    const p = ports({ sha: SHA, present: false });
    expect(await p.run()).toMatchObject({ configSha: SHA, recognized: ['node'] });
    expect(p.reads).toEqual([`ls ${SHA}`, `${SHA}:package.json ≤262144`]);
  });

  it('file quá cỡ → file_skipped', async () => {
    expect((await ports({ sha: SHA, present: false }, null).run()).notes).toEqual(['file_skipped', 'unrecognized']);
  });

  it('commit cấu hình đã có checks.yaml, kể cả bản sai → conflict; không có commit → no_commits', async () => {
    for (const data of [{ schema: 'aidev/checks@1', checks: { a: { run: 'a', timeout: 1 } } }, undefined]) {
      const p = ports({ sha: SHA, present: true, data });
      await expect(p.run()).rejects.toMatchObject({ error: { code: 'conflict', reason: 'checks_exists' } });
      expect(p.reads).toEqual([]);
    }
    await expect(ports(null).run()).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'no_commits' } });
  });
});
