// Kiểm bản nháp `checks.yaml` (F08 R14, nhãn R15; T-08-28).
import { createHash } from 'node:crypto';
import { ProjectCheckDraftOutputSchema } from '@aidev/contracts';
import type { ConfigGitPort } from '@aidev/service-config';
import { describe, expect, it } from 'vitest';
import { checkDraft, type RepoRootPort } from '../src/index.ts';

const SHA = 'a'.repeat(40);
const project = { path: '/r', remote: null, baseBranch: 'main', lastFetchAt: null };
const configAt = (sha: string | null): ConfigGitPort => ({
  read: async () => null, lastCommit: async () => null, teamConfigDiffers: async () => false, uncommitted: async () => [],
  readDoc: async () => (sha === null ? null : { sha, present: false }),
});
const portOf = (files: Record<string, string>): RepoRootPort => ({
  rootFiles: async (root, sha) => (expect([root, sha]).toEqual(['/r', SHA]), Object.keys(files)), readText: async (_r, _s, f) => files[f] ?? null,
});

async function check(yaml: string, files: Record<string, string> = {}, sha: string | null = SHA) {
  const out = await checkDraft(portOf(files), configAt(sha), project, yaml);
  expect(ProjectCheckDraftOutputSchema.safeParse(out).error).toBeUndefined();
  expect(out.draftHash).toBe(createHash('sha256').update(yaml).digest('hex'));
  return out;
}
const HEAD = 'schema: aidev/checks@1\nchecks:\n';
const unit = (run: string) => `${HEAD}  unit:\n    run: ${JSON.stringify(run)}\n    timeout: 60\n`;

describe('project.checkDraft: lỗi đúng dòng', () => {
  it('bản đúng → bảng lệnh nguyên văn theo thứ tự khai báo, `setup` trước `run`', async () => {
    const out = await check(`${HEAD}  unit:\n    run: vitest  --run "a b"\n    setup: npm ci\n    timeout: 60\n  lint:\n    run: eslint .\n    timeout: 60\n`);
    expect([out.errors, out.commands]).toEqual([[], [
      { check: 'unit', field: 'setup', command: 'npm ci' }, { check: 'unit', field: 'run', command: 'vitest  --run "a b"' }, { check: 'lint', field: 'run', command: 'eslint .' },
    ]]);
  });

  it.each([
    ['sai cú pháp ở dòng 3', `${HEAD}  unit: "x" y\n    run: x\n`, [3, 3]],
    ['timeout là chữ ở dòng 5', `${HEAD}  unit:\n    run: x\n    timeout: "abc"\n`, [5]],
    ['khoá lạ ở dòng 7', `${HEAD}  unit:\n    run: x\n    timeout: 60\ncache_dirs: []\nla: 1\n`, [7]],
    ['mỗi khoá lạ một lỗi', `${HEAD}  unit:\n    run: x\n    retry: 1\n    timeout: 60\n    env: {}\n`, [5, 7]],
    ['thiếu khoá → dòng của check', `${HEAD}  a:\n    run: x\n    timeout: 60\n  b:\n    run: x\n`, [6]],
    ['tên check sai', `${HEAD}  Unit Test:\n    run: x\n    timeout: 60\n`, [3]],
    ['trùng tên check', `${HEAD}  a: { run: x, timeout: 60 }\n  a: { run: y, timeout: 60 }\n`, [4]],
    ['phần tử của danh sách', `${HEAD}  a: { run: x, timeout: 60 }\ncache_dirs:\n  - ok\n  - ../ngoai\n`, [6]],
    ['xuống dòng kiểu Windows', `${HEAD}  unit:\n    run: x\n    timeout: "abc"\n`.replaceAll('\n', '\r\n'), [5]],
    ['phiên bản schema khác', 'schema: aidev/checks@9\nchecks: {}\n', [1]],
    ['không phải các khoá', '\n- a\n', [2]],
    ['trống', '', [1]],
    ['alias không có đích', `${HEAD}  a: *x\n`, [3]],
  ])('AC-08-19: %s', async (_name, yaml, lines) => {
    const out = await check(yaml);
    expect(out.errors.map((e) => e.line)).toEqual(lines);
    expect(out.commands).toEqual([]);
    expect(out.errors.every((e) => e.message !== '' && !e.message.includes('\n'))).toBe(true);
  });

  it('sửa hết lỗi → hết lỗi, có lại bảng lệnh', async () => {
    expect((await check(unit('x').replace('60', '"abc"'))).errors).toHaveLength(1);
    expect(await check(unit('x'))).toMatchObject({ errors: [], commands: [{ command: 'x' }] });
  });

  it.each([['bản mẫu', 'schema: aidev/checks@1\n# checks:\n#   unit:\n'], ['checks trống', 'schema: aidev/checks@1\nchecks:\n'], ['checks {}', 'schema: aidev/checks@1\nchecks: {}\n']])(
    'AC-08-14: chưa có check nào (%s) → không lỗi, không lệnh', async (_name, yaml) => {
      expect(await check(yaml)).toMatchObject({ errors: [], commands: [] });
    },
  );

  it('chưa có check nhưng có khoá lạ → vẫn báo khoá lạ', async () => {
    expect((await check('schema: aidev/checks@1\nla: 1\n')).errors.map((e) => e.line)).toEqual([2]);
  });

  it('quá 100 lỗi → chỉ trả 100 lỗi đầu', async () => {
    expect((await check(`${unit('x')}${Array.from({ length: 150 }, (_, i) => `la${i}: 1\n`).join('')}`)).errors).toHaveLength(100);
  });

  it('repo chưa có commit → invalid_input', async () => {
    await expect(check(unit('x'), {}, null)).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'no_commits' } });
  });
});

describe('AC-08-15: `file` để hộp xác nhận hiện đủ thiết lập', () => {
  it('đủ thiết lập của từng check, cache dùng chung và thư mục cache; thiếu mục nào thì là giá trị mặc định sẽ chạy', async () => {
    const out = await check(`${HEAD}  unit:\n    run: npm test\n    setup: npm ci\n    timeout: 120\n    exclusive: db\n    continue_on_fail: true\n    retry_on_flaky: 2\n  lint: { run: eslint ., timeout: 60 }\nshared_cache: { npm_config_cache: npm }\ncache_dirs: [node_modules]\n`);
    expect(out.file).toEqual({
      checks: [
        { name: 'unit', run: 'npm test', setup: 'npm ci', timeoutSec: 120, exclusive: 'db', continueOnFail: true, retryOnFlaky: 2 },
        { name: 'lint', run: 'eslint .', timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0 },
      ],
      sharedCache: { npm_config_cache: 'npm' }, cacheDirs: ['node_modules'],
    });
    expect((await check(unit('x'))).file).toMatchObject({ sharedCache: {}, cacheDirs: [] });
  });

  it.each([['có lỗi', unit('x').replace('60', '"abc"')], ['chưa có check nào', 'schema: aidev/checks@1\n']])('bản nháp %s → không có `file`', async (_name, yaml) => {
    expect(await check(yaml)).not.toHaveProperty('file');
  });
});

describe('nhãn của lệnh (F08 R15)', () => {
  const files = {
    'package.json': JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .', 'e2e:ci': 'playwright test' } }),
    'composer.json': JSON.stringify({ scripts: { test: ['@lint', 'phpunit'], lint: 'phpcs' } }),
    'gradlew.bat': '', gradlew: '', 'mvnw.cmd': '', Makefile: '', 'kiem_tra.py': '',
  };
  const labels = async (run: string, at: Record<string, string> = files) => {
    const [c] = (await check(unit(run), at)).commands;
    return { ...(c?.repoFile ? { file: c.repoFile } : {}), ...(c?.repoScript ? { script: `${c.repoScript.file} ${c.repoScript.name}: ${c.repoScript.text}` } : {}) };
  };

  it.each([
    ['.\\gradlew.bat test', 'gradlew.bat'], ['gradlew.bat test', 'gradlew.bat'], ['GRADLEW test', 'gradlew.bat'], ['call .\\mvnw.cmd -q verify', 'mvnw.cmd'],
    ['node tools/x.js', 'tools/x.js'], ['node --test .\\tools\\x.js', 'tools/x.js'], ['py scripts\\a b.py', 'scripts/a'], ['"tools dir\\run.exe" -v', 'tools dir/run.exe'],
    ['powershell -File build.ps1', 'build.ps1'], ['set CI=1&& node tools/x.js', 'tools/x.js'],
    ['make test', 'Makefile'], ['make -f tools/ci.mk test', 'tools/ci.mk'], ['python -m kiem_tra', 'kiem_tra.py'], ['npx tsx tools/x.ts', 'tools/x.ts'], ['npx --no-install tsx tools/x.ts', 'tools/x.ts'],
    ['cmd /c "set CI=1 && node tools/x.js"', 'tools/x.js'], ['cmd.exe /d /s /c gradlew.bat test', 'gradlew.bat'], ['pnpm exec tsx tools/x.ts', 'tools/x.ts'],
  ])('AC-08-15: `%s` → chạy file của repo', async (run, file) => {
    expect(await labels(run)).toEqual({ file });
  });

  it.each([
    ['pnpm test', 'package.json test: vitest run'], ['npm t', 'package.json test: vitest run'], ['npm run -s lint', 'package.json lint: eslint .'], ['npm.cmd run e2e:ci -- --headed', 'package.json e2e:ci: playwright test'],
    ['yarn lint', 'package.json lint: eslint .'], ['composer test', 'composer.json test: @lint\nphpunit'], ['composer run-script lint', 'composer.json lint: phpcs'],
  ])('AC-08-15: `%s` → chạy script của repo, kèm nội dung', async (run, script) => {
    expect(await labels(run)).toEqual({ script });
  });

  it('AC-08-15: npm tự chạy `pretest`, `posttest` → hiện đủ cả ba; lệnh gọi qua `cmd /c` cũng có nhãn', async () => {
    const at = { 'package.json': JSON.stringify({ scripts: { pretest: 'node a.js', test: 'vitest', posttest: 'node b.js' } }) };
    expect(await labels('npm test', at)).toEqual({ script: 'package.json test: pretest: node a.js\ntest: vitest\nposttest: node b.js' });
    expect(await labels('cmd /c npm run lint')).toEqual({ script: 'package.json lint: eslint .' });
  });

  it('lệnh ghép: lấy phần đầu nhận ra được của mỗi loại', async () => {
    expect(await labels('npm ci && npm run lint && node tools/x.js')).toEqual({ script: 'package.json lint: eslint .', file: 'tools/x.js' });
  });

  it.each([
    'vitest run', 'dotnet test', 'npm lint', 'npm run khong-co', 'npm --prefix=web test', 'pnpm -r test', 'pnpm --filter web test', 'cd web && npm test', 'node -e "a/b.js"', 'python -m pytest tests/a.py', 'make -C web test', 'npx vitest run', 'cmd /c vitest run',
    'node C:\\x\\y.js', 'node ../x.js', 'node_modules\\.bin\\eslint .', 'vendor/bin/phpunit', '%JAVA_HOME%\\bin\\java -version', 'echo "npm test"',
  ])('không gắn nhãn: `%s`', async (run) => {
    expect(await labels(run)).toEqual({});
  });

  it('package.json hỏng, hay không có ở commit → không nhãn, không lỗi', async () => {
    expect(await labels('npm test', { 'package.json': '{' })).toEqual({});
    expect(await labels('npm test', {})).toEqual({});
  });
});
