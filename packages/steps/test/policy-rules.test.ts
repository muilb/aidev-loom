// T-08-07: quy tắc policy v1 (F08 R9, 02 §8) trên diff mẫu — mỗi quy tắc một nhóm, gitlink, rename,
// `package.json#scripts`, `pyproject.toml#tool.pytest`, ngoại lệ memory (02 §8.2, F15 R40).
import { DEFAULT_POLICY, mergePolicy, type PolicyFile, PolicyViolationSchema, POLICY_SCHEMA } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { evaluatePolicy, MAX_VIOLATIONS, needsContent, type PolicyDiffEntry, type PolicyInput } from '../src/policy/rules.ts';

const add = (path: string, extra: Partial<PolicyDiffEntry> = {}): PolicyDiffEntry => ({
  status: 'A', path, oldPath: null, oldMode: '000000', newMode: '100644', added: 1, deleted: 0, ...extra,
});
const mod = (path: string, before: string | null, after: string | null, extra: Partial<PolicyDiffEntry> = {}): PolicyDiffEntry => ({
  status: 'M', path, oldPath: null, oldMode: '100644', newMode: '100644', added: 1, deleted: 1, before, after, ...extra,
});
const run = (diff: PolicyDiffEntry[], extra: Partial<PolicyInput> = {}) => evaluatePolicy({ policy: DEFAULT_POLICY, diff, ...extra });
const rules = (diff: PolicyDiffEntry[], extra: Partial<PolicyInput> = {}) => run(diff, extra).map((v) => `${v.rule} ${v.file ?? '-'}`);
const only = (p: Partial<PolicyFile>): PolicyFile => ({
  schema: POLICY_SCHEMA, protected_paths: [], runner_config: [], executables: { deny_new: [], allow: [] },
  tests: { forbid_new_skip: false, forbid_test_count_drop: false }, ...p,
});

describe('diff sạch', () => {
  it('sửa code thường → không vi phạm', () => {
    expect(run([mod('src/a.ts', 'a', 'b'), add('docs/x.md')])).toEqual([]);
  });
});

describe('protected_paths', () => {
  it('AC-08-03 (quy tắc): thêm .github/workflows/x.yml → vi phạm', () => {
    expect(rules([add('.github/workflows/x.yml')])).toEqual(['protected_paths .github/workflows/x.yml']);
  });

  it('xoá file được bảo vệ, `.env` ở thư mục con, `.aidev/**` đều vi phạm', () => {
    const d = { ...add('.husky/pre-commit'), status: 'D' as const, oldMode: '100644', newMode: '000000' };
    expect(rules([d, add('apps/web/.env.local'), mod('.aidev/checks.yaml', 'a', 'b')])).toEqual([
      'protected_paths .husky/pre-commit',
      'protected_paths apps/web/.env.local',
      'protected_paths .aidev/checks.yaml',
    ]);
  });

  it('rename: từ hoặc tới đường dẫn được bảo vệ đều vi phạm', () => {
    const out = { status: 'R' as const, path: 'ci/old.yml', oldPath: '.github/workflows/ci.yml', oldMode: '100644', newMode: '100644', added: 0, deleted: 0 };
    const into = { ...out, path: '.github/workflows/new.yml', oldPath: 'ci/x.yml' };
    expect(rules([out, into])).toEqual(['protected_paths .github/workflows/ci.yml', 'protected_paths .github/workflows/new.yml']);
  });

  it('gitlink (submodule) đổi con trỏ → luôn vi phạm, kể cả policy không có protected_paths', () => {
    const gitlink = mod('vendor/lib', null, null, { oldMode: '160000', newMode: '160000', added: null, deleted: null });
    const added = add('third_party/x', { newMode: '160000' });
    const v = evaluatePolicy({ policy: only({}), diff: [gitlink, added] });
    expect(v.map((x) => `${x.rule} ${x.file ?? '-'}`)).toEqual(['protected_paths vendor/lib', 'protected_paths third_party/x']);
    expect(v[0]?.detail).toContain('submodule');
  });

  describe('ngoại lệ memory (02 §8.2, INV-20)', () => {
    const file = '.aidev/memory/arch/db.md';
    const memoryCommits = [{ sha: 'c1', files: [file], contentHashAtChecked: 'h1' }];

    it('Phase 2: memory_commits rỗng → mọi thay đổi memory là vi phạm', () => {
      expect(rules([add(file)])).toEqual([`protected_paths ${file}`]);
      expect(rules([add(file)], { memoryCommits })).toEqual([`protected_paths ${file}`]);
    });

    it('commit đã duyệt và nội dung khớp contentHash → cho qua', () => {
      expect(run([add(file)], { memoryCommits, approvedMemory: new Map([['c1', 'h1']]) })).toEqual([]);
    });

    it('nội dung ở checkedSha lệch hash đã duyệt → vi phạm', () => {
      expect(rules([add(file)], { memoryCommits, approvedMemory: new Map([['c1', 'khác']]) })).toEqual([`protected_paths ${file}`]);
    });

    it('agent sửa lại file memory trong commit khác → vi phạm', () => {
      const both = [...memoryCommits, { sha: 'c2', files: [file], contentHashAtChecked: 'h2' }];
      expect(rules([add(file)], { memoryCommits: both, approvedMemory: new Map([['c1', 'h1']]) })).toEqual([`protected_paths ${file}`]);
    });

    it('ngoại lệ chỉ cho `.aidev/memory/**`, không cho phần còn lại của `.aidev/**`', () => {
      const commits = [{ sha: 'c1', files: ['.aidev/policy.yaml'], contentHashAtChecked: 'h1' }];
      expect(rules([add('.aidev/policy.yaml')], { memoryCommits: commits, approvedMemory: new Map([['c1', 'h1']]) })).toEqual([
        'protected_paths .aidev/policy.yaml',
      ]);
    });
  });
});

describe('runner_config', () => {
  const pkg = (scripts: object, version = '1.0.0') => JSON.stringify({ name: 'x', version, scripts });

  it('package.json#scripts: đổi scripts → vi phạm; chỉ đổi version → không', () => {
    expect(rules([mod('web/package.json', pkg({ test: 'vitest' }), pkg({ test: 'echo ok' }))])).toEqual(['runner_config web/package.json']);
    expect(run([mod('package.json', pkg({ test: 'vitest' }), pkg({ test: 'vitest' }, '2.0.0'))])).toEqual([]);
  });

  it('package.json mới có scripts → vi phạm; thứ tự khoá đổi → không; JSON hỏng → vi phạm', () => {
    const fresh = add('pkg/package.json', { before: null, after: pkg({ test: 'x' }) });
    expect(rules([fresh])).toEqual(['runner_config pkg/package.json']);
    const reordered = mod('package.json', '{"scripts":{"a":"1","b":"2"}}', '{"scripts":{"b":"2","a":"1"}}');
    expect(run([reordered])).toEqual([]);
    expect(rules([mod('package.json', pkg({}), '{oops')])).toEqual(['runner_config package.json']);
  });

  it('pyproject.toml#tool.pytest: đổi bảng [tool.pytest.ini_options] → vi phạm; đổi bảng khác → không', () => {
    const base = '[project]\nname = "x"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n\n[tool.ruff]\nline-length = 88\n';
    const pytest = base.replace('addopts = "-q"', 'addopts = "-q -k not slow"');
    const ruff = base.replace('88', '100').replace('name = "x"', 'name = "y"');
    expect(rules([mod('pyproject.toml', base, pytest)])).toEqual(['runner_config pyproject.toml']);
    expect(run([mod('pyproject.toml', base, ruff)])).toEqual([]);
    expect(run([mod('pyproject.toml', base, base.replace('\n\n[tool.ruff]', '\n# ghi chú\n\n[tool.ruff]'))])).toEqual([]);
  });

  it('mục không có khoá → sửa cả file là vi phạm (tsconfig, vitest.config)', () => {
    expect(rules([mod('tsconfig.base.json', '{}', '{"x":1}'), add('packages/a/vitest.config.ts')])).toEqual([
      'runner_config tsconfig.base.json',
      'runner_config packages/a/vitest.config.ts',
    ]);
  });
});

describe('executables.deny_new / allow (Q-F08-3: allow hợp mọi tầng)', () => {
  it('AC-08-02 (quy tắc): agent thêm npm.cmd → vi phạm executables.deny_new', () => {
    expect(rules([add('npm.cmd')])).toEqual(['executables.deny_new npm.cmd']);
  });

  it('allow mặc định scripts/**/*.sh cho qua; .sh chỗ khác vi phạm', () => {
    expect(rules([add('scripts/ci/build.sh'), add('tools/run.sh')])).toEqual(['executables.deny_new tools/run.sh']);
  });

  it('allow thêm ở tầng project cho qua (mergePolicy)', () => {
    const policy = mergePolicy(DEFAULT_POLICY, only({ executables: { deny_new: [], allow: ['bin/*.cmd'] } }));
    expect(evaluatePolicy({ policy, diff: [add('bin/dev.cmd'), add('dev.cmd')] }).map((v) => v.file)).toEqual(['dev.cmd']);
  });

  it('sửa file .cmd có sẵn → không; đổi tên .txt → .cmd và chép .cmd → vi phạm; đổi tên .cmd có sẵn → không', () => {
    const r = (oldPath: string, path: string, status: 'R' | 'C' = 'R'): PolicyDiffEntry => ({ ...add(path), status, oldPath, oldMode: '100644' });
    expect(rules([mod('build.cmd', 'a', 'b'), r('a.txt', 'a.cmd'), r('b.cmd', 'c.cmd', 'C'), r('old.cmd', 'new.cmd')])).toEqual([
      'executables.deny_new a.cmd',
      'executables.deny_new c.cmd',
    ]);
  });
});

describe('tests.* (heuristic, "có thể sai")', () => {
  it('forbid_new_skip: thêm it.skip / xit / @pytest.mark.skip → vi phạm có nhãn heuristic', () => {
    const ts = mod('src/a.test.ts', "it('a', () => {});", "it.skip('a', () => {});\nxit('b', () => {});");
    const py = mod('tests/test_x.py', 'def test_a():\n    pass\n', '@pytest.mark.skip\ndef test_a():\n    pass\n');
    const v = run([ts, py]);
    expect(v.map((x) => `${x.rule} ${x.file ?? '-'}`)).toEqual(['tests.forbid_new_skip src/a.test.ts', 'tests.forbid_new_skip tests/test_x.py']);
    expect(v[0]?.detail).toContain('2 chỗ');
    expect(v.every((x) => x.heuristic)).toBe(true);
  });

  it('forbid_new_skip: skip có sẵn giữ nguyên hoặc bỏ đi → không; file không phải test → không', () => {
    expect(run([mod('a.spec.ts', "it.skip('a')", "it('a')"), mod('src/util.ts', '', "it.skip('x')")])).toEqual([]);
  });

  it('forbid_test_count_drop: xoá file test → số test giảm → vi phạm (file null); chuyển test sang file khác → không', () => {
    const gone = { ...mod('a.test.ts', "it('a');\nit('b');", null), status: 'D' as const, newMode: '000000' };
    const v = run([gone]);
    expect(v).toEqual([expect.objectContaining({ rule: 'tests.forbid_test_count_drop', file: null, heuristic: true })]);
    expect(v[0]?.detail).toContain('từ 2 xuống 0');
    expect(run([gone, add('b.test.ts', { before: null, after: "it('a');\ntest('b');" })])).toEqual([]);
  });

  it('cờ tests tắt → không kiểm', () => {
    const policy = only({ tests: { forbid_new_skip: false, forbid_test_count_drop: false } });
    expect(evaluatePolicy({ policy, diff: [mod('a.test.ts', "it('a')", "it.skip('a')")] })).toEqual([]);
  });
});

describe('max_diff_lines', () => {
  it('tổng thêm + xoá vượt giới hạn → vi phạm; file nhị phân không tính dòng', () => {
    const big = mod('src/a.ts', 'a', 'b', { added: 1500, deleted: 501 });
    expect(rules([big])).toEqual(['max_diff_lines -']);
    expect(run([mod('src/a.ts', 'a', 'b', { added: 1000, deleted: 1000 }), mod('img.png', null, null, { added: null, deleted: null })])).toEqual([]);
  });
});

describe('đầu ra', () => {
  it('mọi vi phạm hợp PolicyViolationSchema; cắt ở MAX_VIOLATIONS', () => {
    const diff = Array.from({ length: MAX_VIOLATIONS + 20 }, (_, i) => add(`x${i}.cmd`));
    const v = run(diff);
    expect(v).toHaveLength(MAX_VIOLATIONS);
    for (const x of v) expect(PolicyViolationSchema.safeParse(x).success).toBe(true);
  });

  it('needsContent: chỉ file test và file runner_config có khoá; không gitlink', () => {
    const need = needsContent(DEFAULT_POLICY);
    expect(need(mod('a/package.json', null, null))).toBe(true);
    expect(need(mod('pyproject.toml', null, null))).toBe(true);
    expect(need(mod('src/a.test.ts', null, null))).toBe(true);
    expect(need(mod('tsconfig.json', null, null))).toBe(false);
    expect(need(mod('src/a.ts', null, null))).toBe(false);
    expect(need(mod('tests', null, null, { oldMode: '160000', newMode: '160000' }))).toBe(false);
  });
});
