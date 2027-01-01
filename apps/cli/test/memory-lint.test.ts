// T-15-13 (F15 R21, AC-15-28): `aidev-cli memory lint` trên repo git thật; phần lint chi tiết ở packages/services/memory/test/lint.test.ts.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ArgsError, EXIT_FAILED, EXIT_INPUT, EXIT_OK, parseMemoryLintArgs, runMemoryLint } from '../src/index.ts';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
const DIR = '.aidev/memory/';
// Ghép lúc chạy để secret-scan không báo nhầm.
const GHP = ['ghp', 'Q7'.repeat(18)].join('_');
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 })));

const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev lint '));
  dirs.push(d);
  return d;
};
// `core.protectNTFS=false`: git trên Windows mặc định không cho đưa tên file có ký tự điều khiển vào index.
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync('git', ['-c', 'core.protectNTFS=false', '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }),
  }).trim();
const md = (id: string, body = '', extra = 'paths: []') => `---\nid: ${id}\ntitle: T ${id}\nsummary: s\ntype: pitfall\n${extra}\nsources: [{ pr: 1 }]\n---\n${body}\n`;

function put(repo: string, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
}
function commit(repo: string, files: Record<string, string>): string {
  put(repo, files);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'c']);
  return git(repo, ['rev-parse', 'HEAD']);
}
function repoWith(files: Record<string, string>): { repo: string; sha: string } {
  const repo = path.join(tmp(), 'dự án');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  return { repo, sha: commit(repo, { 'a.txt': '1\n', ...files }) };
}
async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMemoryLint(['memory', 'lint', ...argv], { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

describe('aidev-cli memory lint (T-15-13)', () => {
  it('AC-15-28: link `[[khong-ton-tai]]` → lỗi, mã thoát khác 0; chỉ có mục mồ côi → cảnh báo, mã 0; kho đúng → mã 0', async () => {
    const { repo, sha } = repoWith({ [`${DIR}goc.md`]: md('goc', '[[khong-ton-tai]] [[ban]]'), [`${DIR}ban.md`]: md('ban') });
    const at = (s: string) => `commit ${s.slice(0, 12)}`;
    expect(await run('--project', repo)).toEqual({
      code: EXIT_FAILED, err: [],
      out: [`lỗi ${DIR}goc.md [broken_link] body: Trỏ tới mục không có trong kho: khong-ton-tai`, `Memory ở ${at(sha)}: 2 mục hợp lệ, 1 lỗi, 0 cảnh báo`],
    });
    const orphan = commit(repo, { [`${DIR}goc.md`]: md('goc') });
    const warn = (id: string) => `cảnh báo ${DIR}${id}.md [orphan]: Không thuộc trang mục lục (moc) nào và không có liên kết nào`;
    expect(await run('--project', repo)).toEqual({ code: EXIT_OK, err: [], out: [warn('ban'), warn('goc'), `Memory ở ${at(orphan)}: 2 mục hợp lệ, 0 lỗi, 2 cảnh báo`] });
    const clean = commit(repo, { [`${DIR}goc.md`]: md('goc', '[[ban]]') });
    expect(await run('--project', repo)).toEqual({ code: EXIT_OK, err: [], out: [`Memory ở ${at(clean)}: 2 mục hợp lệ, 0 lỗi, 0 cảnh báo`] });
    // `--at` chọn commit khác.
    expect((await run('--project', repo, '--at', sha)).code).toBe(EXIT_FAILED);
  }, 60_000);

  it('F15 R21: đọc commit, không đọc file chưa commit; chưa có kho → nói rõ là không có gì để kiểm', async () => {
    const { repo, sha } = repoWith({});
    put(repo, { [`${DIR}xau.md`]: 'hỏng' });
    git(repo, ['add', '-A']);
    expect(await run('--project', repo)).toEqual({ code: EXIT_OK, err: [], out: [`Không có .aidev/memory ở commit ${sha.slice(0, 12)}: không có gì để kiểm`] });
    commit(repo, {});
    expect((await run('--project', repo)).code).toBe(EXIT_FAILED);
  }, 60_000);

  it('AC-15-28: tên file và nội dung mục không đưa được ký tự điều khiển, đảo chiều, dòng giả hay khoá ra terminal', async () => {
    const { repo } = repoWith({ [`${DIR}goc.md`]: md('goc', `[[${GHP}]] [[a\u001b[2J\u009b31m\u202eb]]`, 'paths: ["x\\nlỗi giả\\u001b]0;t\\u0007"]') });
    const oid = git(repo, ['hash-object', '-w', '--stdin'], 'x');
    git(repo, ['update-index', '-z', '--index-info'], `100644 ${oid}\t${DIR}d\u001b[31m\nMemory: 0 lỗi\u202e/la.md\0`);
    git(repo, ['commit', '-q', '-m', 'tên lạ']);
    const r = await run('--project', repo);
    expect(r.code).toBe(EXIT_FAILED);
    expect(r.out).toHaveLength(5);
    for (const l of r.out) expect(l).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(r.out.join('\n')).not.toContain('Q7Q7');
    expect(r.out.join('\n')).toContain('[REDACTED]');
    const bad = await run('--project', repo, '--at', `x\u202e\u009b${GHP}`);
    expect(bad.code).toBe(EXIT_INPUT);
    expect(bad.err.join('')).not.toMatch(/[\p{Cc}\p{Cf}]|Q7Q7/u);
  }, 60_000);

  it('F15 R21: không phải repo git, commit không có, tham số sai → mã 2; không đọc được kho → mã 1 kèm lỗi, không in kết quả sạch', async () => {
    const { repo, sha } = repoWith({ [`${DIR}goc.md`]: md('goc') });
    const error = (r: Awaited<ReturnType<typeof run>>) => [r.code, r.out, (JSON.parse(r.err[0] ?? '') as { error: string }).error];
    expect(error(await run('--project', tmp()))).toEqual([EXIT_INPUT, [], 'commit_not_found']);
    expect(error(await run('--project', repo, '--at', 'khong-co'))).toEqual([EXIT_INPUT, [], 'commit_not_found']);
    expect(error(await run('--la'))).toEqual([EXIT_INPUT, [], 'invalid_args']);
    // INV-12: khoá giả trong tham số không được in lại.
    const key = `ghp_${'a1B2'.repeat(9)}`;
    expect((await run(`--${key}`)).err.join()).toMatch(/^(?!.*ghp_).*\[REDACTED\]/);
    expect((await run('--project', path.join(repo, 'khong-co'))).code).not.toBe(EXIT_OK);
    const oid = git(repo, ['rev-parse', `${sha}:${DIR}goc.md`]);
    fs.rmSync(path.join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    expect(error(await run('--project', repo))).toEqual([EXIT_FAILED, [], 'memory_unreadable']);
  }, 60_000);

  it('tham số: mặc định thư mục hiện tại và HEAD; tham số lạ, thừa, thiếu giá trị → ArgsError', () => {
    expect(parseMemoryLintArgs(['memory', 'lint'])).toEqual({ project: '.', at: 'HEAD' });
    expect(parseMemoryLintArgs(['memory', 'lint', '--at', 'origin/main', '--project', 'x y'])).toEqual({ project: 'x y', at: 'origin/main' });
    for (const bad of [['--la'], ['x'], ['--at'], ['--project', '']]) expect(() => parseMemoryLintArgs(['memory', 'lint', ...bad])).toThrow(ArgsError);
  });

  it('AC-15-28: chạy qua `main.ts` không cần AIDEV_HOME, mã thoát của process đúng, không tạo file trong repo', () => {
    const { repo } = repoWith({ [`${DIR}goc.md`]: md('goc', '[[khong-ton-tai]]') });
    const env = { ...process.env };
    delete env['AIDEV_HOME'];
    const r = spawnSync(process.execPath, [MAIN, 'memory', 'lint'], { cwd: repo, env, encoding: 'utf8' });
    expect([r.status, r.stdout.split('\n')[0]]).toEqual([EXIT_FAILED, `lỗi ${DIR}goc.md [broken_link] body: Trỏ tới mục không có trong kho: khong-ton-tai`]);
    expect(git(repo, ['status', '--porcelain', '--ignored'])).toBe('');
  }, 60_000);
});
