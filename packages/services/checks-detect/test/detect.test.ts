// Bộ dò của đề xuất `checks.yaml` (F08 R13; T-08-27): PHP, Java, .NET, Python, Go, Rust; Node: `packageManager` và Bun.
// Phần còn lại của Node kiểm ở `service-project-checks`.
import { CHECKS_ECOSYSTEMS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { DETECTORS, type Detected, type Ecosystem } from '../src/index.ts';

function detect(ecosystem: Ecosystem, files: Record<string, string>): Detected | 'unreadable' | null | undefined {
  // `text` chỉ trả file khai trong `reads`, như lúc chạy thật.
  const detector = DETECTORS.find((d) => d.ecosystem === ecosystem);
  return detector?.detect({ names: Object.keys(files), has: (n) => Object.hasOwn(files, n), text: (n) => (detector.reads.includes(n) ? files[n] : undefined) });
}
const composer = (scripts?: unknown): string => JSON.stringify({ name: 'a/b', scripts });

it('đủ mọi hệ của contract, đúng thứ tự; repo trống thì không hệ nào nhận', () => {
  expect(DETECTORS.map((d) => d.ecosystem)).toEqual([...CHECKS_ECOSYSTEMS]);
  expect(DETECTORS.map((d) => detect(d.ecosystem, { 'README.md': '' }))).toEqual(DETECTORS.map(() => null));
});

describe('Node: packageManager và Bun', () => {
  const run = (packageManager: unknown, ...locks: string[]) => {
    const out = detect('node', { 'package.json': JSON.stringify({ packageManager, scripts: { test: 'x', lint: 'y' } }), ...Object.fromEntries(locks.map((n) => [n, ''])) });
    if (!out || out === 'unreadable') throw new Error('không nhận ra Node');
    return [out.setup?.run, out.setup?.file, out.setup?.key, out.checks[0]?.run, out.notes];
  };

  it.each(['bun.lock', 'bun.lockb'])('%s → bun install giữ nguyên lockfile, script test chạy bằng bun run test', (lock) => {
    expect(run(undefined, lock)).toEqual(['bun install --frozen-lockfile', lock, undefined, 'bun run test', []]);
  });

  it('có cả bun.lock và bun.lockb → một trình quản lý, nguồn là bun.lock', () => {
    expect(run(undefined, 'bun.lockb', 'bun.lock')).toEqual(['bun install --frozen-lockfile', 'bun.lock', undefined, 'bun run test', []]);
  });

  it.each([
    ['khớp lockfile', 'pnpm@9.1.0+sha512.abc', ['pnpm-lock.yaml'], ['pnpm install --frozen-lockfile', 'pnpm-lock.yaml', undefined, 'pnpm test', []]],
    ['yarn 1', 'yarn@1.22.22', ['yarn.lock'], ['yarn install --frozen-lockfile', 'yarn.lock', undefined, 'yarn test', []]],
    ['yarn 2 trở lên', 'yarn@4.5.0', ['yarn.lock'], ['yarn install --immutable', 'yarn.lock', undefined, 'yarn test', []]],
    ['chọn giữa nhiều lockfile', 'npm@10.0.0', ['pnpm-lock.yaml', 'package-lock.json'], ['npm ci', 'package-lock.json', undefined, 'npm test', ['multiple_lockfiles']]],
    ['lệch với lockfile duy nhất → theo lockfile', 'pnpm@9.1.0', ['yarn.lock'], ['yarn install --frozen-lockfile', 'yarn.lock', undefined, 'yarn test', []]],
    ['lệch với mọi lockfile → theo thứ tự', 'bun@1.2.0', ['package-lock.json', 'yarn.lock'], ['yarn install --frozen-lockfile', 'yarn.lock', undefined, 'yarn test', ['multiple_lockfiles']]],
    ['không có lockfile', 'pnpm@9.1.0', [], ['pnpm install', 'package.json', 'packageManager', 'pnpm test', ['no_lockfile']]],
    ['yarn 2 trở lên, không có lockfile', 'yarn@4.5.0', [], ['yarn install', 'package.json', 'packageManager', 'yarn test', ['no_lockfile']]],
  ])('packageManager: %s', (_name, value, locks, expected) => {
    expect(run(value, ...locks)).toEqual(expected);
  });

  it.each([['pnpm'], ['pnpm@latest'], ['deno@2.0.0'], ['pnpm@9.1.0 && calc'], ['x\npnpm@9.1.0'], ['toString@1.0.0'], [{ name: 'pnpm' }], [1]])('giá trị lạ %j → bỏ qua', (value) => {
    expect(run(value)).toEqual(['npm install', 'package.json', undefined, 'npm test', ['no_lockfile']]);
    expect(run(value, 'yarn.lock')[0]).toBe('yarn install --frozen-lockfile');
  });
});

describe('PHP', () => {
  it('AC-08-12: composer.json có script test, lint → setup, unit, lint, cache_dirs', () => {
    expect(detect('php', { 'composer.json': `\uFEFF${composer({ lint: 'phpcs', test: ['@php -v', 'phpunit'], deploy: 'x' })}` })).toEqual({
      setup: { run: 'composer install --no-interaction', file: 'composer.json' },
      checks: [
        { name: 'unit', run: 'composer run-script test', file: 'composer.json', key: 'scripts.test' },
        { name: 'lint', run: 'composer run-script lint', file: 'composer.json', key: 'scripts.lint' },
      ],
      cacheDirs: ['vendor'],
      notes: [],
    });
  });

  it.each([['không có scripts', undefined], ['script rỗng', { test: ' ' }], ['danh sách rỗng', { test: [] }], ['sai kiểu', { test: 1 }]])('%s → không có unit, có ghi chú', (_name, scripts) => {
    expect(detect('php', { 'composer.json': composer(scripts) })).toMatchObject({ checks: [], notes: ['no_test_script'] });
  });

  it('JSON hỏng → unreadable', () => {
    expect(detect('php', { 'composer.json': '{' })).toBe('unreadable');
  });
});

describe('Java', () => {
  it.each([
    ['pom.xml', ['pom.xml'], 'mvn -B test', 'pom.xml', []],
    ['pom.xml có mvnw.cmd', ['pom.xml', 'mvnw.cmd'], '.\\mvnw.cmd -B test', 'pom.xml', []],
    ['gradlew.bat', ['gradlew.bat', 'build.gradle'], '.\\gradlew.bat test', 'gradlew.bat', []],
    ['cả pom.xml và gradlew.bat', ['gradlew.bat', 'pom.xml'], 'mvn -B test', 'pom.xml', ['maven_over_gradle']],
  ])('AC-08-12: %s', (_name, names, run, file, notes) => {
    expect(detect('java', Object.fromEntries(names.map((n) => [n, ''])))).toEqual({ checks: [{ name: 'unit', run, file }], notes });
  });

  it('chỉ có mvnw.cmd hoặc build.gradle → không nhận', () => {
    expect([detect('java', { 'mvnw.cmd': '' }), detect('java', { 'build.gradle': '' })]).toEqual([null, null]);
  });
});

describe('.NET', () => {
  it.each(['App.sln', 'App.slnx', 'APP.SLN'])('AC-08-12: đúng một file %s → build, unit; tên file chỉ nằm ở nguồn', (file) => {
    expect(detect('dotnet', { [file]: '', 'App.sln.DotSettings': '' })).toEqual({
      checks: [{ name: 'build', run: 'dotnet build', file }, { name: 'unit', run: 'dotnet test', file }],
    });
  });

  it('nhiều .sln / .slnx → không đề xuất, có ghi chú', () => {
    expect(detect('dotnet', { 'a.sln': '', 'a.slnx': '' })).toEqual({ checks: [], notes: ['multiple_solutions'] });
  });
});

describe('Python', () => {
  const both = '[project]\r\nname = "x"\r\n\r\n[tool.pytest.ini_options]\r\naddopts = "-q"\r\n[tool.ruff]\r\n';

  it('AC-08-12: có bảng pytest và ruff → pytest, ruff check', () => {
    expect(detect('python', { 'pyproject.toml': both })).toEqual({
      checks: [
        { name: 'unit', run: 'pytest', file: 'pyproject.toml', key: 'tool.pytest.ini_options' },
        { name: 'lint', run: 'ruff check .', file: 'pyproject.toml', key: 'tool.ruff' },
      ],
      notes: [],
    });
  });

  it('AC-08-12: có poetry.lock → setup, lệnh chạy qua poetry run', () => {
    const out = detect('python', { 'pyproject.toml': both, 'poetry.lock': '' });
    expect(out).toMatchObject({ setup: { run: 'poetry install', file: 'poetry.lock' }, checks: [{ run: 'poetry run pytest' }, { run: 'poetry run ruff check .' }] });
  });

  it.each([
    ['khoảng trắng, nháy và chú thích', ' [ tool . "ruff" ]  # x', ['lint']],
    ['bảng con', '[tool.ruff.lint]', ['lint']],
    ['tên chỉ giống phần đầu', '[tool.ruffian]\n[tool.pytest]', []],
    ['dòng chú thích, giá trị', '# [tool.ruff]\nx = "[tool.ruff]"', []],
    ['mảng bảng, ngoặc không đóng', '[[tool.ruff]]\n[tool.ruff', []],
    ['file rỗng', '', []],
  ])('tiêu đề bảng: %s', (_name, text, names) => {
    const out = detect('python', { 'pyproject.toml': text });
    expect(out && out !== 'unreadable' ? out.checks.map((c) => c.name) : out).toEqual(names);
  });

  it.each([['chỉ có ruff', '[tool.ruff]', ['lint']], ['không có bảng nào', '[project]', []]])('AC-08-14: không có bảng pytest (%s) → ghi chú chưa có lệnh test', (_name, text, names) => {
    const out = detect('python', { 'pyproject.toml': text });
    expect(out).toMatchObject({ notes: ['no_test_script'] });
    expect(out && out !== 'unreadable' && out.checks.map((c) => c.name)).toEqual(names);
  });

  it('không đọc được → unreadable; chỉ có poetry.lock → không nhận', () => {
    const python = DETECTORS.find((d) => d.ecosystem === 'python');
    expect(python?.detect({ names: ['pyproject.toml'], has: (n) => n === 'pyproject.toml', text: () => undefined })).toBe('unreadable');
    expect(detect('python', { 'poetry.lock': '' })).toBeNull();
  });
});

it('AC-08-12: go.mod → go test, go vet; Cargo.toml → cargo test', () => {
  expect(detect('go', { 'go.mod': '' })).toEqual({
    checks: [{ name: 'unit', run: 'go test ./...', file: 'go.mod' }, { name: 'lint', run: 'go vet ./...', file: 'go.mod' }],
  });
  expect(detect('rust', { 'Cargo.toml': '' })).toEqual({ checks: [{ name: 'unit', run: 'cargo test', file: 'Cargo.toml' }] });
});
