// T-03-11: `session.diff` (F03 R5) — tab Thay đổi qua `DiffPort` giả: đánh dấu đường dẫn bảo vệ / runner config theo
// policy trong snapshot, file nhị phân / đổi tên, trần 500 file (INV-11), một file → hunk, quá trần → `truncated`.
import {
  ApiFailure, DEFAULT_POLICY, type ApiOutput, DIFF_FILE_MAX_BYTES, DIFF_FILES_MAX, SessionDiffOutputSchema, type PolicyFile,
} from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { snapshotPolicy, type DiffFile, type DiffPort, type FileDiff, type GlobCompiler } from '../src/diff.ts';
import { registerSessionViewHandlers } from '../src/index.ts';

const SESSION = '01JF0000000000000000000D01';
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const WORKTREE = 'C:\\Users\\dev\\.aidev\\worktrees\\01JF0000000000000000000D01';

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

/** Glob tối giản cho test (service-session-views không có picomatch): `**` / `*` / `?`, không phân biệt hoa thường như bước policy. */
const testGlobs: GlobCompiler = (globs) => {
  const tok = (t: string) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[t] ?? t.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const res = globs.map((g) => new RegExp(`^${g.replace(/\*\*\/|\*\*|\*|\?|[^*?]+/g, tok)}$`, 'i'));
  return (p: string) => res.some((r) => r.test(p));
};

function fakePort(files: DiffFile[], patch: FileDiff = { patch: '@@ -1 +1 @@\n-a\n+b\n', truncated: false, binary: false }) {
  const calls = {
    head: [] as string[], files: [] as string[][], globs: [] as (readonly string[])[], gitDirs: [] as (string | null)[],
    file: [] as { range: string[]; file: { path: string; oldPath: string | null }; maxBytes: number }[],
  };
  const port: DiffPort = {
    head: (w) => (calls.head.push(w.worktree), calls.gitDirs.push(w.gitDir), Promise.resolve(HEAD)),
    files: (w, f, t) => (calls.files.push([w.worktree, f, t]), calls.gitDirs.push(w.gitDir), Promise.resolve(files)),
    file: (w, f, t, file, maxBytes) => (calls.file.push({ range: [w.worktree, f, t], file, maxBytes }), calls.gitDirs.push(w.gitDir), Promise.resolve(patch)),
  };
  const globs: GlobCompiler = (list) => (calls.globs.push(list), testGlobs(list));
  return { port, globs, calls };
}

let snapSeq = 0;
function seed(o: { files: DiffFile[]; patch?: FileDiff; policy?: unknown; workspace?: unknown; rawWorkspace?: string }) {
  h = harness();
  const fake = fakePort(o.files, o.patch);
  registerSessionViewHandlers(h.router, { diff: { port: fake.port, globs: fake.globs } });
  const hash = `snap-diff-${++snapSeq}`;
  const wf = { schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', steps: [{ id: 'a', uses: 'check', with: {} }] };
  h.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, policy_json, created_at) VALUES (?, ?, ?, 1)')
    .run(hash, JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }), o.policy === undefined ? null : JSON.stringify({ slots: { policy: o.policy } }));
  const ws = o.workspace !== undefined ? o.workspace : { path: WORKTREE, branch: 'aidev/mui/1-x', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false };
  h.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, workspace_json, created_at, updated_at)
    VALUES (?, 1, ?, 't', '{}', 'running', ?, 1, 1)`).run(SESSION, hash, o.rawWorkspace ?? (ws === null ? null : JSON.stringify(ws)));
  return fake;
}

const entry = (path: string, more: Partial<DiffFile> = {}): DiffFile =>
  ({ status: 'M', path, oldPath: null, oldMode: '100644', newMode: '100644', added: 1, deleted: 1, ...more });

async function call(input: Record<string, unknown>) {
  // Đầu ra luôn đúng contract (cả refine binary ⇔ không có số dòng, oldPath ⇔ đổi tên / chép).
  return SessionDiffOutputSchema.parse(await h?.call('session.diff', { sessionId: SESSION, ...input }));
}
const list = async (input: Record<string, unknown> = {}) => call(input) as Promise<Extract<ApiOutput<'session.diff'>, { files: unknown }>>;
const one = async (file: string) => ((await call({ file })) as Extract<ApiOutput<'session.diff'>, { file: unknown }>).file;
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('phải lỗi'); }, (e: unknown) => {
  expect(e).toBeInstanceOf(ApiFailure);
  return (e as ApiFailure).error;
});

describe('service-session-views/diff — session.diff danh sách file (T-03-11, F03 R5)', () => {
  it('F03 R5: base..HEAD của worktree (baseSha từ workspace_json, HEAD qua port); trạng thái git → trạng thái contract', async () => {
    const fake = seed({
      files: [
        entry('src/new.ts', { status: 'A', oldMode: '000000', added: 10, deleted: 0 }),
        entry('src/app.ts', { added: 3, deleted: 2 }),
        entry('src/gone.ts', { status: 'D', newMode: '000000', added: 0, deleted: 7 }),
        entry('src/b.ts', { status: 'R', oldPath: 'src/a.ts', added: 0, deleted: 0 }),
        entry('src/c.ts', { status: 'C', oldPath: 'src/a.ts' }),
        entry('tool', { status: 'T', newMode: '120000' }),
      ],
    });
    const out = await list();
    expect(fake.calls.head).toEqual([WORKTREE]);
    expect(fake.calls.files).toEqual([[WORKTREE, BASE, HEAD]]);
    expect(fake.calls.gitDirs).toEqual([null, null]);
    expect(out.moreFiles).toBe(0);
    expect(out.files.map((f) => [f.path, f.status, f.oldPath, f.added, f.deleted])).toEqual([
      ['src/new.ts', 'added', undefined, 10, 0],
      ['src/app.ts', 'modified', undefined, 3, 2],
      ['src/gone.ts', 'deleted', undefined, 0, 7],
      ['src/b.ts', 'renamed', 'src/a.ts', 0, 0],
      ['src/c.ts', 'copied', 'src/a.ts', 1, 1],
      ['tool', 'type_changed', undefined, 1, 1],
    ]);
    expect(out.files.every((f) => !f.protected && !f.runnerConfig && !f.binary)).toBe(true);
  });

  it('F03 R5: snapshot chưa có policy → đánh dấu theo DEFAULT_POLICY (đường dẫn bảo vệ, runner config bỏ `#khoá`, hoa thường)', async () => {
    const fake = seed({
      files: [
        entry('.github/workflows/ci.yml'),
        entry('apps/web/.env.local'),
        entry('.CLAUDE/settings.json'),
        entry('packages/x/package.json'),
        entry('pyproject.toml'),
        entry('tsconfig.base.json'),
        entry('src/index.ts'),
      ],
    });
    const marks = (await list()).files.map((f): [string, boolean, boolean] => [f.path, f.protected, f.runnerConfig]);
    expect(marks).toEqual([
      ['.github/workflows/ci.yml', true, false],
      ['apps/web/.env.local', true, false],
      ['.CLAUDE/settings.json', true, false],
      ['packages/x/package.json', false, true],
      ['pyproject.toml', false, true],
      ['tsconfig.base.json', false, true],
      ['src/index.ts', false, false],
    ]);
    // Glob đưa cho bộ biên dịch: nguyên `protected_paths`, `runner_config` đã bỏ `#khoá`.
    expect(fake.calls.globs).toEqual([
      DEFAULT_POLICY.protected_paths,
      DEFAULT_POLICY.runner_config.map((r) => r.split('#')[0]),
    ]);
  });

  it('F03 R5: policy đã hợp trong snapshot (khe `policy`) cộng thêm vào mặc định; policy sai dạng → mặc định', async () => {
    const policy: PolicyFile = { ...DEFAULT_POLICY, protected_paths: ['infra/**'], runner_config: ['Makefile#test', 'ci/*.yaml'] };
    seed({ files: [entry('infra/main.tf'), entry('Makefile'), entry('ci/build.yaml'), entry('.github/x.yml')], policy });
    expect((await list()).files.map((f) => [f.path, f.protected, f.runnerConfig])).toEqual([
      ['infra/main.tf', true, false],
      ['Makefile', false, true],
      ['ci/build.yaml', false, true],
      ['.github/x.yml', true, false],
    ]);
    h?.db.close();
    seed({ files: [entry('infra/main.tf'), entry('.github/x.yml')], policy: { schema: 'aidev/policy@9' } });
    expect((await list()).files.map((f) => f.protected)).toEqual([false, true]);
    expect(snapshotPolicy(undefined)).toEqual(DEFAULT_POLICY);
    expect(snapshotPolicy({ policy: DEFAULT_POLICY })).toEqual(DEFAULT_POLICY);
  });

  it('F03 R5: đổi tên ra khỏi đường dẫn bảo vệ vẫn đánh dấu (xét cả oldPath); đổi con trỏ submodule = bảo vệ', async () => {
    seed({
      files: [
        entry('docs/ci.yml', { status: 'R', oldPath: '.github/workflows/ci.yml' }),
        entry('lib/conf.json', { status: 'R', oldPath: 'vitest.config.ts' }),
        entry('vendor/sub', { oldMode: '160000', newMode: '160000' }),
      ],
    });
    expect((await list()).files.map((f) => [f.path, f.protected, f.runnerConfig])).toEqual([
      ['docs/ci.yml', true, false],
      ['lib/conf.json', false, true],
      ['vendor/sub', true, false],
    ]);
  });

  it('F03 R5: file nhị phân → added / deleted null, binary true (cả khi port chỉ trả một số null)', async () => {
    seed({ files: [entry('logo.png', { added: null, deleted: null }), entry('odd.bin', { added: null, deleted: 3 })] });
    expect((await list()).files.map((f) => [f.path, f.added, f.deleted, f.binary])).toEqual([
      ['logo.png', null, null, true],
      ['odd.bin', null, null, true],
    ]);
  });

  it('INV-11: quá 500 file → trả 500 file đầu, moreFiles = số còn lại', async () => {
    seed({ files: Array.from({ length: DIFF_FILES_MAX + 7 }, (_, i) => entry(`f/${String(i).padStart(4, '0')}.ts`)) });
    const out = await list();
    expect(out.files).toHaveLength(DIFF_FILES_MAX);
    expect(out.files[DIFF_FILES_MAX - 1]?.path).toBe('f/0499.ts');
    expect(out.moreFiles).toBe(7);
  });

  it('AC-03-10 (một phần): from / to có → diff đúng khoảng đó, không đọc HEAD', async () => {
    const fake = seed({ files: [entry('a.ts')] });
    const from = 'c'.repeat(40);
    const to = 'd'.repeat(40);
    await list({ from, to });
    expect(fake.calls.head).toEqual([]);
    expect(fake.calls.files).toEqual([[WORKTREE, from, to]]);
  });

  it('F03 R5: session chưa có workspace / workspace hỏng / không có session → not_found', async () => {
    seed({ files: [], workspace: null });
    expect(await failure(list())).toMatchObject({ code: 'not_found', reason: 'workspace_missing' });
    h?.db.close();
    seed({ files: [], workspace: { path: WORKTREE } });
    expect(await failure(list())).toMatchObject({ code: 'not_found', reason: 'workspace_missing' });
    h?.db.close();
    seed({ files: [], rawWorkspace: '{không phải json' });
    expect(await failure(list())).toMatchObject({ code: 'not_found', reason: 'workspace_missing' });
    expect(await failure(h?.call('session.diff', { sessionId: '01JF0000000000000000000D99' }) ?? Promise.resolve())).toMatchObject({ code: 'not_found' });
  });
});

describe('service-session-views/diff — gitdir đã ghim, đường dẫn quá trần (review #257)', () => {
  it('F10 R2: port nhận gitdir đã ghim từ workspace_json (không theo file `.git` trong cây)', async () => {
    const gitDir = '/repo/.git/worktrees/1-x';
    const fake = seed({
      files: [entry('src/a.ts')],
      workspace: { path: WORKTREE, gitDir, branch: 'aidev/mui/1-x', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false },
    });
    await list();
    await one('src/a.ts');
    // danh sách: head + files; một file: head + files + file.
    expect(fake.calls.gitDirs).toEqual([gitDir, gitDir, gitDir, gitDir, gitDir]);
  });

  it('F03 R5, INV-11: đường dẫn quá 1000 ký tự (contract) → bỏ khỏi danh sách, tính vào moreFiles; danh sách vẫn mở được', async () => {
    const long = `${'d/'.repeat(500)}x.ts`;
    seed({ files: [entry('src/a.ts'), entry(long), entry('src/b.ts', { status: 'R', oldPath: long }), entry('src/c.ts')] });
    const out = await list();
    expect(out.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/c.ts']);
    expect(out.moreFiles).toBe(2);
  });
});

describe('service-session-views/diff — session.diff một file (T-03-11, F03 R5)', () => {
  it('F03 R5: một file → hunk của đúng file, trần 256 KB; đổi tên → port nhận cả oldPath', async () => {
    const fake = seed({ files: [entry('src/a.ts'), entry('src/b.ts', { status: 'R', oldPath: 'src/old.ts' })] });
    expect(await one('src/a.ts')).toEqual({ path: 'src/a.ts', hunks: '@@ -1 +1 @@\n-a\n+b\n', truncated: false, binary: false });
    await one('src/b.ts');
    expect(fake.calls.file.map((c) => [c.range, c.file, c.maxBytes])).toEqual([
      [[WORKTREE, BASE, HEAD], { path: 'src/a.ts', oldPath: null }, DIFF_FILE_MAX_BYTES],
      [[WORKTREE, BASE, HEAD], { path: 'src/b.ts', oldPath: 'src/old.ts' }, DIFF_FILE_MAX_BYTES],
    ]);
  });

  it('F03 R5: file lớn → truncated; port trả quá trần vẫn bị cắt ở 256 KB, không để nửa ký tự', async () => {
    const big = `@@ -1 +1 @@\n+${'ệ'.repeat(DIFF_FILE_MAX_BYTES)}`;
    seed({ files: [entry('big.txt')], patch: { patch: big, truncated: false, binary: false } });
    const f = await one('big.txt');
    expect(f.truncated).toBe(true);
    expect(Buffer.byteLength(f.hunks, 'utf8')).toBeLessThanOrEqual(DIFF_FILE_MAX_BYTES);
    expect(f.hunks.endsWith('ệ')).toBe(true);
    h?.db.close();
    seed({ files: [entry('cut.txt')], patch: { patch: '@@ -1 +1 @@\n+x', truncated: true, binary: false } });
    expect(await one('cut.txt')).toMatchObject({ truncated: true, hunks: '@@ -1 +1 @@\n+x' });
  });

  it('F03 R5: file nhị phân → hunks rỗng, binary true', async () => {
    seed({ files: [entry('logo.png', { added: null, deleted: null })], patch: { patch: 'Binary files differ', truncated: false, binary: true } });
    expect(await one('logo.png')).toEqual({ path: 'logo.png', hunks: '', truncated: false, binary: true });
  });

  it('F03 R5: file không có trong diff → not_found, không gọi patch (không đưa đường dẫn tuỳ ý xuống git)', async () => {
    const fake = seed({ files: [entry('src/a.ts')] });
    expect(await failure(one('../../etc/passwd'))).toMatchObject({ code: 'not_found', reason: 'file_not_in_diff' });
    expect(fake.calls.file).toEqual([]);
  });

  it('chưa nối port diff → session.diff không đăng ký (engine-host nối ở T-03-12)', () => {
    h = harness();
    registerSessionViewHandlers(h.router);
    expect(h.handlers.has('session.diff')).toBe(false);
    expect(h.handlers.has('session.steps')).toBe(true);
  });
});
