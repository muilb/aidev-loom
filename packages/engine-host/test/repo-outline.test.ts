// T-05-49 trên engine thật + git thật (F05 R13, AC-05-24): mục lục đọc ở commit cấu hình, không đọc thư mục làm việc.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, type ApiOutput, apiEndpoint, type AuditKeyring, REPO_OUTLINE_LIMITS } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { registerRepoOutlineHandlers, type RepoPort } from '@aidev/service-repo-outline';
import { afterEach, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=An', '-c', 'user.email=an@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root: string, files: Record<string, string | Buffer>) => {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
};
const FILES: Record<string, string | Buffer> = {
  '.claude/commands/nhom/phat-hanh.md': '---\nmodel: opus\n---\n# Phát hành\nChạy `scripts/kiem-tra.ps1`, gọi `soi`.\n',
  '.claude/skills/viet-test/SKILL.md': '# Viết test\n',
  '.claude/skills/viet-test/mau.md': '# Phụ\n',
  '.claude/agents/soi.md': '# Soi\n',
  '.claude/settings.json': '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node bi-mat.js"}]}]}}',
  '.aidev/workflows/prompts/a.md': '# của app\n',
  'docs/quy trình.md': '# Quy trình\n## Duyệt\n',
  'docs/to.md': 'x'.repeat(REPO_OUTLINE_LIMITS.fileBytes + 1),
  'docs/anh.md': Buffer.from([0x23, 0x20, 0xff, 0xfe]),
  'deploy/.ssh/khoa.md': '# khoá\n',
  'node_modules/a/README.md': '# a\n',
  'scripts/kiem-tra.ps1': 'exit 0\n',
  'src/a.ts': '',
};

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot(files: Record<string, string | Buffer> | null, prepare?: (work: string) => void) {
  const work = tempHome('aidev clone ');
  git(work, 'init', '-q', '-b', 'main');
  if (files) {
    put(work, files);
    git(work, 'add', '-A', '-f');
    git(work, 'commit', '-q', '-m', 'c');
  }
  prepare?.(work);
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(String(e));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers: createProviderRegistry(), git: defaultEngineGit(tempHome(), onError), onError });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: unknown; error?: ApiError }>;
  const query = async <N extends 'workflow.repoSources' | 'workflow.repoOutline'>(name: N, input: unknown): Promise<ApiOutput<N>> => {
    const r = await send('query', name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)} ${errors.join('\n')}`);
    return apiEndpoint(name)?.output.parse(r.output) as ApiOutput<N>;
  };
  const added = await send('command', 'project.register', { path: work });
  const projectId = (added.output as { project: { id: string } } | undefined)?.project.id ?? '';
  return { work, send, projectId, sources: () => query('workflow.repoSources', { projectId }), outline: (...paths: string[]) => query('workflow.repoOutline', { projectId, paths }) };
}

it('AC-05-24: danh sách xếp lệnh, skill, tài liệu; bỏ file nhạy cảm, agent con, cấu hình của app và node_modules', async () => {
  const t = await boot(FILES);
  const r = await t.sources();
  expect(r.files.map((f) => [f.kind, f.name, f.path])).toEqual([
    ['command', 'nhom:phat-hanh', '.claude/commands/nhom/phat-hanh.md'],
    ['skill', 'viet-test', '.claude/skills/viet-test/SKILL.md'],
    ['doc', undefined, '.claude/skills/viet-test/mau.md'],
    ['doc', undefined, 'docs/anh.md'],
    ['doc', undefined, 'docs/quy trình.md'],
    ['doc', undefined, 'docs/to.md'],
  ]);
  expect([r.configSha, r.left, r.files.at(-1)?.bytes]).toEqual([git(t.work, 'rev-parse', 'HEAD'), 0, REPO_OUTLINE_LIMITS.fileBytes + 1]);
});

it('AC-05-24: tiêu đề và thứ dựa vào của file đã chọn, giữ thứ tự chọn; hook của repo không kèm chữ lệnh', async () => {
  const t = await boot(FILES);
  const r = await t.outline('docs/quy trình.md', '.claude/commands/nhom/phat-hanh.md');
  expect(r.files.map((f) => [f.path, f.headings.map((h) => h.text), f.uses.map((u) => `${u.kind} ${u.what}`)])).toEqual([
    ['docs/quy trình.md', ['Quy trình', 'Duyệt'], []],
    ['.claude/commands/nhom/phat-hanh.md', ['Phát hành'], ['model opus', 'agent .claude/agents/soi.md', 'script scripts/kiem-tra.ps1']],
  ]);
  expect(r.hooks).toEqual([{ event: 'PreToolUse', matcher: 'Bash' }]);
});

it('file quá lớn hay không phải chữ thì nói rõ; đường dẫn ngoài danh sách → missing, không đọc', async () => {
  const t = await boot(FILES);
  const outside = ['deploy/.ssh/khoa.md', '../ngoai.md', '/etc/hosts', 'src/a.ts', '.claude/settings.json'];
  const r = await t.outline('docs/to.md', 'docs/anh.md', ...outside);
  expect(r.files.map((f) => [f.path, f.unread, f.headings.length])).toEqual([['docs/to.md', 'too_large', 0], ['docs/anh.md', 'not_text', 0]]);
  expect(r.missing).toEqual(outside);
});

it('chỉ đọc commit: file sửa hay thêm mà chưa commit không đổi kết quả', async () => {
  const t = await boot({ 'docs/a.md': '# Cũ\n' });
  put(t.work, { 'docs/a.md': '# Mới\n', 'docs/b.md': '# B\n' });
  expect((await t.sources()).files.map((f) => f.path)).toEqual(['docs/a.md']);
  expect((await t.outline('docs/a.md')).files[0]?.headings.map((h) => h.text)).toEqual(['Cũ']);
  git(t.work, 'commit', '-q', '-am', 'mới');
  expect((await t.outline('docs/a.md')).files[0]?.headings.map((h) => h.text)).toEqual(['Mới']);
});

it('đọc nhiều file: engine được làm việc khác sau mỗi file', async () => {
  const picked = ['a.md', 'b.md', 'c.md', 'd.md'];
  const order: string[] = [];
  const port: RepoPort = {
    commands: () => [],
    open: () => Promise.resolve({
      sha: 'a'.repeat(40), paths: () => Promise.resolve(picked), files: () => Promise.resolve(picked.map((p) => ({ path: p, bytes: 1, oid: p }))),
      read: () => {
        const tick = () => {
          order.push('khác');
          if (order.length < 50) setImmediate(tick);
        };
        setImmediate(tick);
        return Promise.resolve(picked.map((p) => `# ${p}`));
      },
    }),
  };
  let ask: ((input: unknown) => Promise<unknown>) | undefined;
  registerRepoOutlineHandlers({ services: {}, handle: (name: string, h: typeof ask) => void (name === 'workflow.repoOutline' && (ask = h)) } as never, port);
  const r = (await ask?.({ projectId: 'p', paths: picked })) as ApiOutput<'workflow.repoOutline'>;
  expect(r.files.map((f) => f.headings[0]?.text)).toEqual(picked);
  expect(order.length).toBeGreaterThanOrEqual(picked.length - 1);
});

it('có remote: đọc nhánh gốc đã fetch, không đọc nhánh đang mở', async () => {
  const t = await boot({ 'docs/a.md': '# Gốc\n' }, (work) => {
    const bare = path.join(tempHome('aidev remote '), 'r.git');
    git(work, 'init', '-q', '--bare', '-b', 'main', bare);
    git(work, 'remote', 'add', 'origin', bare);
    git(work, 'push', '-q', '-u', 'origin', 'main');
    git(work, 'remote', 'set-head', 'origin', 'main');
    git(work, 'fetch', '-q', 'origin');
    git(work, 'checkout', '-q', '-b', 'viec');
    put(work, { 'docs/a.md': '# Nhánh\n', 'docs/b.md': '# B\n' });
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'nhánh');
  });
  const r = await t.sources();
  expect([r.configSha, r.files.map((f) => f.path)]).toEqual([git(t.work, 'rev-parse', 'origin/main'), ['docs/a.md']]);
  expect((await t.outline('docs/a.md', 'docs/b.md'))).toMatchObject({ files: [{ headings: [{ text: 'Gốc' }] }], missing: ['docs/b.md'] });
});

it('quá trần danh sách: trả đúng trần và báo số còn lại', async () => {
  const over = 3;
  const t = await boot(Object.fromEntries(Array.from({ length: REPO_OUTLINE_LIMITS.listed + over }, (_, i) => [`docs/${i}.md`, ''])));
  const r = await t.sources();
  expect([r.files.length, r.left]).toEqual([REPO_OUTLINE_LIMITS.listed, over]);
}, 60_000);

it('link trong repo (kể cả trỏ ra ngoài repo) không vào danh sách và không được đọc', async () => {
  const t = await boot({ 'docs/a.md': '# A\n' }, (work) => {
    // Ghi thẳng mục link vào index: Windows không cho tạo link khi thiếu quyền.
    const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: work, input: '../../ngoai.md', encoding: 'utf8' }).trim();
    git(work, 'update-index', '--add', '--cacheinfo', `120000,${target},docs/link.md`);
    git(work, 'commit', '-q', '-m', 'link');
  });
  expect((await t.sources()).files.map((f) => f.path)).toEqual(['docs/a.md']);
  expect(await t.outline('docs/link.md')).toMatchObject({ files: [], missing: ['docs/link.md'] });
});

it('project không có → not_found', async () => {
  const t = await boot({ 'a.md': '' });
  expect((await t.send('query', 'workflow.repoSources', { projectId: '01HZZZZZZZZZZZZZZZZZZZZZZZ' })).error?.code).toBe('not_found');
});
