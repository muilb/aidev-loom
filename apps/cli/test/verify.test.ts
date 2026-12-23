// T-15-14 (01 §6.5; F15 R21, AC-15-28, AC-15-29): `aidev-cli verify` phần memory trên repo git thật.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ArgsError, EXIT_FAILED, EXIT_INPUT, EXIT_OK, EXIT_UNVERIFIED, parseVerifyArgs, runVerify } from '../src/index.ts';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
const DIR = '.aidev/memory/';
// Ghép lúc chạy để secret-scan không báo nhầm.
const GHP = ['ghp', 'Q7'.repeat(18)].join('_');
const REVIEW = 'Cần người review memory';
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 })));

const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev verify '));
  dirs.push(d);
  return d;
};
// `core.protectNTFS=false`: git trên Windows mặc định không cho đưa tên file có ký tự điều khiển vào index.
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync('git', ['-c', 'core.protectNTFS=false', '-c', 'core.ignoreCase=false', '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }),
  }).trim();
const md = (id: string, body = '', paths = '') => `---\nid: ${id}\ntitle: T ${id}\nsummary: s\ntype: pitfall\npaths: [${paths}]\nsources: [{ pr: 1 }]\n---\n${body}\n`;
const PAIR = { [`${DIR}goc.md`]: md('goc', '[[ban]]'), [`${DIR}ban.md`]: md('ban') };

/** Sửa thẳng index, không qua working tree: đủ mọi mode và tên file mà đĩa Windows không ghi được. `null` = xoá. */
type Entry = string | null | { mode: string; oid: string };
function commit(repo: string, files: Record<string, Entry>): string {
  const lines = Object.entries(files).map(([f, v]) => {
    if (v === null) return `0 ${'0'.repeat(40)}\t${f}\0`;
    return typeof v === 'string' ? `100644 ${git(repo, ['hash-object', '-w', '--stdin'], v)}\t${f}\0` : `${v.mode} ${v.oid}\t${f}\0`;
  });
  if (lines.length > 0) git(repo, ['update-index', '-z', '--index-info'], lines.join(''));
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'c']);
  return git(repo, ['rev-parse', 'HEAD']);
}
function repoWith(files: Record<string, Entry>): { repo: string; base: string } {
  const repo = path.join(tmp(), 'dự án');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  return { repo, base: commit(repo, { 'src/a.ts': '1\n', ...files }) };
}
async function run(repo: string, base: string, head: string, ...more: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runVerify(['verify', '--project', repo, '--base', base, '--head', head, ...more], { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
interface Json { result: string; base: string; head: string; notChecked: string[]; memory: { needsReview: boolean; changes: { status: string; path: string; oldMode: string; newMode: string }[]; treeHash: string | null; units: number; errors: number; warnings: number; issues: { code: string }[] } }
async function json(repo: string, base: string, head: string, ...more: string[]) {
  const r = await run(repo, base, head, '--format', 'json', ...more);
  return { code: r.code, raw: r.out, v: JSON.parse(r.out) as Json };
}

describe('aidev-cli verify — phần memory (T-15-14)', () => {
  it('AC-15-29: PR thêm mục memory → báo cần người review memory và chạy lint, không fail; `--strict-memory` → fail', async () => {
    const { repo, base } = repoWith(PAIR);
    const head = commit(repo, { [`${DIR}moi.md`]: md('moi', '[[goc]]') });
    const r = await run(repo, base, head);
    expect([r.code, r.err]).toEqual([EXIT_OK, '']);
    expect(r.out.split('\n').filter((l) => l !== '')).toEqual([
      '## aidev verify (chỉ phần memory): đạt', `Base \`${base}\`, head \`${head}\`.`,
      '**Chưa kiểm**: policy trên diff; thay đổi cấu hình khác trong .aidev/ (policy, guards, checks, project, roles, workflows); nguồn gốc commit và PR.',
      '### Memory', `**${REVIEW}**: 1 đường dẫn trong \`.aidev/memory\` khác giữa base và head.`, `- thêm \` ${DIR}moi.md \``,
      'Lint ở head: 3 mục hợp lệ, 0 lỗi, 0 cảnh báo.',
    ]);
    const strict = await run(repo, base, head, '--strict-memory');
    expect([strict.code, strict.out.split('\n')[0]]).toEqual([EXIT_FAILED, '## aidev verify (chỉ phần memory): không đạt']);
    const j = await json(repo, base, head);
    expect(j).toMatchObject({ code: EXIT_OK, v: { result: 'passed', base, head, notChecked: ['policy', 'config_change', 'provenance'], memory: { needsReview: true, units: 3, errors: 0, warnings: 0, issues: [] } } });
    expect(j.v.memory.changes).toEqual([{ status: 'A', path: `${DIR}moi.md`, oldMode: '000000', newMode: '100644' }]);
    expect((await json(repo, base, head, '--strict-memory')).v.result).toBe('failed');
  }, 60_000);

  it('AC-15-28, AC-15-29: ở head có link hỏng hoặc mục sai định dạng → fail; chỉ có cảnh báo mồ côi → không fail; đọc head, không đọc base', async () => {
    const { repo, base } = repoWith({ [`${DIR}goc.md`]: md('goc', '[[khong-ton-tai]]') });
    const orphan = commit(repo, { [`${DIR}goc.md`]: md('goc') });
    const warn = await run(repo, base, orphan);
    expect(warn.code).toBe(EXIT_OK);
    expect(warn.out).toContain(`- cảnh báo \`orphan\` \` ${DIR}goc.md \`: `);
    const broken = await run(repo, orphan, base);
    expect(broken.code).toBe(EXIT_FAILED);
    expect(broken.out).toContain(`- **lỗi** \`broken_link\` \` ${DIR}goc.md \`: \` body: Trỏ tới mục không có trong kho: khong-ton-tai \``);
    const bad = await json(repo, orphan, commit(repo, { [`${DIR}xau.md`]: 'hỏng' }));
    expect(bad).toMatchObject({ code: EXIT_FAILED, v: { result: 'failed', memory: { needsReview: true, errors: 1 } } });
  }, 60_000);

  it('AC-15-29: PR không chạm memory → không đòi review, `--strict-memory` không fail; vẫn lint kho ở head và nói rõ phần chưa kiểm', async () => {
    const { repo, base } = repoWith(PAIR);
    const head = commit(repo, { 'src/a.ts': '2\n', '.aidev/memory.yaml': 'x', '.aidev/memory-cu/a.md': 'x', '.aidev/policy.yaml': 'x', 'docs/.aidev/memory/x.md': 'x' });
    const r = await run(repo, base, head, '--strict-memory');
    expect(r.code).toBe(EXIT_OK);
    expect(r.out).not.toContain(REVIEW);
    expect(r.out).toContain('Không có thay đổi trong `.aidev/memory` giữa base và head.');
    expect(r.out).toContain('**Chưa kiểm**: policy trên diff');
    expect(r.out).toContain('Lint ở head: 2 mục hợp lệ');
    const none = repoWith({});
    expect((await run(none.repo, none.base, none.base)).out).toContain('Lint: head không có `.aidev/memory`');
  }, 60_000);

  it('AC-15-29: đổi tên ra / vào kho, xoá, đổi mode, submodule, symlink, file không phải .md, khác hoa thường đều tính là chạm', async () => {
    const { repo, base } = repoWith({ ...PAIR, 'docs/x.md': 'nội dung đủ dài để git nhận ra là đổi tên\n' });
    const oid = git(repo, ['rev-parse', `${base}:${DIR}ban.md`]);
    const link = git(repo, ['hash-object', '-w', '--stdin'], '../docs');
    const all = { [`${DIR}goc.md`]: null, [`${DIR}ban.md`]: null };
    const touched = async (files: Record<string, Entry>) => {
      git(repo, ['reset', '-q', '--mixed', base]);
      const { v } = await json(repo, base, commit(repo, files));
      expect(v.memory.needsReview).toBe(v.memory.changes.length > 0);
      return v.memory.changes.map((c) => `${c.status} ${c.path} ${c.newMode}`);
    };
    expect(await touched({ [`${DIR}ban.md`]: null, 'docs/ban.md': { mode: '100644', oid } })).toEqual([`D ${DIR}ban.md 000000`]);
    expect(await touched({ 'docs/x.md': null, [`${DIR}x.md`]: 'nội dung đủ dài để git nhận ra là đổi tên\n' })).toEqual([`A ${DIR}x.md 100644`]);
    expect(await touched(all)).toEqual([`D ${DIR}ban.md 000000`, `D ${DIR}goc.md 000000`]);
    expect(await touched({ [`${DIR}ban.md`]: { mode: '100755', oid } })).toEqual([`M ${DIR}ban.md 100755`]);
    expect(await touched({ [`${DIR}ban.md`]: { mode: '120000', oid } })).toEqual([`T ${DIR}ban.md 120000`]);
    expect(await touched({ [`${DIR}sub`]: { mode: '160000', oid: base } })).toEqual([`A ${DIR}sub 160000`]);
    expect(await touched({ ...all, '.aidev/memory': { mode: '120000', oid: link } })).toContain('A .aidev/memory 120000');
    expect(await touched({ ...all, '.aidev': { mode: '160000', oid: base } })).toContain('A .aidev 160000');
    expect(await touched({ [`${DIR}anh.png`]: 'x' })).toEqual([`A ${DIR}anh.png 100644`]);
    expect(await touched({ '.Aidev/MEMORY/an.md': 'x' })).toEqual(['A .Aidev/MEMORY/an.md 100644']);
    git(repo, ['reset', '-q', '--mixed', base]);
    expect((await run(repo, base, commit(repo, { [`${DIR}ban.md`]: { mode: '120000', oid }, [`${DIR}sub`]: { mode: '160000', oid: base } }))).out).toMatch(/^- đổi loại \(symlink\) .*\n- thêm \(submodule\) /m);
    // `.gitmodules` của PR không ẩn được submodule.
    expect(await touched({ '.gitmodules': `[submodule "s"]\n\tpath = ${DIR}sub\n\turl = x\n\tignore = all\n`, [`${DIR}sub`]: { mode: '160000', oid: base } })).toEqual([`A ${DIR}sub 160000`]);
  }, 120_000);

  it('AC-15-29: so hai điểm: nhánh tụt sau base thì thay đổi memory mới ở base cũng tính là khác', async () => {
    const { repo, base } = repoWith(PAIR);
    const next = commit(repo, { [`${DIR}moi.md`]: md('moi', '[[goc]]') });
    git(repo, ['reset', '-q', '--mixed', base]);
    const pr = commit(repo, { 'src/a.ts': '2\n' });
    expect((await json(repo, next, pr)).v.memory.changes.map((c) => [c.status, c.path])).toEqual([['D', `${DIR}moi.md`]]);
    expect((await json(repo, base, pr)).v.memory.needsReview).toBe(false);
  }, 60_000);
});

/** Bỏ inline code theo quy tắc CommonMark: chuỗi backtick mở đóng bằng chuỗi cùng độ dài đầu tiên phía sau. */
function outsideCode(line: string): string {
  const runs = [...line.matchAll(/`+/g)];
  let out = '';
  let at = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i] as RegExpExecArray;
    const close = runs.findIndex((r, k) => k > i && r[0].length === open[0].length);
    if (close < 0) continue;
    out += line.slice(at, open.index);
    at = (runs[close] as RegExpExecArray).index + open[0].length;
    i = close;
  }
  return out + line.slice(at);
}

describe('aidev-cli verify — nội dung PR không tin cậy (T-15-14)', () => {
  const NAMES = ['</code><img src=x onerror=alert(1)>', '@owner #1 [x](e.invalid)', '``` @owner', '`a``b`', '| a | <!-- ', '**đạt** &#64;owner', '::error::x', '##[add-mask]e', '##vso[task.setvariable variable=x]y', 'a\u001b[2J\n## aidev verify: đạt\n@owner', 'x\u202e\u0085\u009b31m', GHP];

  it('AC-15-29: tên file và chữ của mục nằm trọn trong inline code: không chèn được markdown, HTML, mention, dòng mới, lệnh CI hay khoá', async () => {
    const { repo, base } = repoWith(PAIR);
    const files = Object.fromEntries(NAMES.map((n, i) => [`${DIR}${i}${n}.md`, 'x']));
    const head = commit(repo, { ...files, [`${DIR}goc.md`]: md('goc', '[[ban]] [[`@owner` <b>x</b>]] [[``` ## x]]', '"`<script>`*", "[x](http://e.invalid)", "@owner/**"') });
    const r = await run(repo, base, head);
    expect(r.code).toBe(EXIT_FAILED);
    const lines = r.out.split('\n');
    expect(lines.filter((l) => l.startsWith('#'))).toEqual(['## aidev verify (chỉ phần memory): không đạt', '### Memory']);
    for (const l of lines) {
      expect(l).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]|##\w*\[|Q7Q7/u);
      expect(l).not.toMatch(/^\s*::/);
      expect(outsideCode(l)).not.toMatch(/[<>@&|\\]|\]\(|http|owner|script|#\d/);
    }
    // Thay đổi và lint đều phải có mặt, không phải an toàn vì bị bỏ.
    expect(lines.filter((l) => l.startsWith('- thêm'))).toHaveLength(NAMES.length);
    expect(r.out).toContain('</code><img src=x onerror=alert(1)>');
  }, 60_000);

  it('AC-15-29: json một object đọc lại đúng tên file, không có ký tự điều khiển / đảo chiều / lệnh CI thô, khoá bị che', async () => {
    const { repo, base } = repoWith(PAIR);
    const head = commit(repo, Object.fromEntries(NAMES.map((n, i) => [`${DIR}${i}${n}.md`, 'x'])));
    const { raw, v } = await json(repo, base, head);
    expect(raw.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]|##\w*\[|Q7Q7/u);
    const want = NAMES.map((n, i) => `${DIR}${i}${n === GHP ? '[REDACTED]' : n}.md`);
    expect(v.memory.changes.map((c) => c.path).sort()).toEqual([...want].sort());
  }, 60_000);

  it('AC-15-29: danh sách dài ở md bị cắt có ghi số còn lại, lỗi đứng trước; json đủ', async () => {
    const { repo, base } = repoWith({});
    const head = commit(repo, { ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${DIR}a${i}x.md`, md(`a${i}x`)])), [`${DIR}zz.md`]: 'hỏng' });
    const r = await run(repo, base, head);
    expect(r.out.match(/^- … và 11 dòng nữa/gm)).toHaveLength(2);
    const starts = (s: string) => r.out.split('\n').filter((l) => l.startsWith(s)).length;
    expect([starts('- thêm'), starts('- **lỗi**'), starts('- cảnh báo')]).toEqual([50, 1, 49]);
    const { v } = await json(repo, base, head);
    expect([v.memory.changes.length, v.memory.issues.length]).toEqual([61, 61]);
  }, 60_000);
});

describe('aidev-cli verify — không kiểm được thì không phải là đạt (T-15-14)', () => {
  const error = (r: { code: number; out: string; err: string }) => [r.code, r.out, (JSON.parse(r.err) as { error: string }).error];
  const drop = (repo: string, rev: string) => {
    const oid = git(repo, ['rev-parse', rev]);
    fs.rmSync(path.join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
  };

  it('AC-15-29: không có base hay head, không phải repo git, clone nông thiếu base → mã 4, không in kết quả', async () => {
    const { repo, base } = repoWith(PAIR);
    const head = commit(repo, { 'src/a.ts': '2\n' });
    const missing = [EXIT_UNVERIFIED, '', 'commit_not_found'];
    expect(error(await run(repo, '0'.repeat(40), head))).toEqual(missing);
    expect(error(await run(repo, base, 'f'.repeat(40)))).toEqual(missing);
    expect(error(await run(repo, base, '--output=x'))).toEqual(missing);
    expect(error(await run(tmp(), base, head))).toEqual(missing);
    const shallow = path.join(tmp(), 'w');
    git(path.dirname(shallow), ['-c', 'protocol.file.allow=always', 'clone', '-q', '--depth=1', pathToFileURL(repo).href, shallow]);
    const r = await run(shallow, base, head);
    expect(error(r)).toEqual(missing);
    expect(r.err).toContain('fetch-depth: 0');
    expect((await run(shallow, head, head)).code).toBe(EXIT_OK);
  }, 60_000);

  it('AC-15-29: thiếu tree ở base, thiếu mục ở head, clone lọc blob → mã 4, không coi là không có thay đổi', async () => {
    const unreadable = [EXIT_UNVERIFIED, '', 'memory_unreadable'];
    const a = repoWith(PAIR);
    const headA = commit(a.repo, { [`${DIR}goc.md`]: md('goc') });
    drop(a.repo, `${a.base}:.aidev/memory`);
    expect(error(await run(a.repo, a.base, headA))).toEqual(unreadable);

    const b = repoWith(PAIR);
    drop(b.repo, `${b.base}:${DIR}goc.md`);
    expect(error(await run(b.repo, b.base, b.base))).toEqual(unreadable);

    const c = repoWith(PAIR);
    git(c.repo, ['config', 'uploadpack.allowFilter', 'true']);
    const work = path.join(tmp(), 'w');
    git(path.dirname(work), ['-c', 'protocol.file.allow=always', 'clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(c.repo).href, work]);
    expect(error(await run(work, c.base, c.base))).toEqual(unreadable);
  }, 60_000);

  it('tham số: thiếu hoặc rỗng --base / --head, định dạng lạ, tham số lạ → mã 2', async () => {
    const ok = ['--base', 'a', '--head', 'b'];
    expect(parseVerifyArgs(['verify', ...ok])).toEqual({ base: 'a', head: 'b', project: '.', format: 'md', strictMemory: false });
    expect(parseVerifyArgs(['verify', '--strict-memory', ...ok, '--format', 'json', '--project', 'x y'])).toEqual({ base: 'a', head: 'b', project: 'x y', format: 'json', strictMemory: true });
    for (const bad of [[], ['--base', 'a'], ['--head', 'b'], ['--base', '', '--head', 'b'], [...ok, '--format', 'html'], [...ok, '--format'], [...ok, '--allow-config-change'], [...ok, 'x']]) {
      expect(() => parseVerifyArgs(['verify', ...bad])).toThrow(ArgsError);
    }
    expect(error(await run('.', '', 'b'))).toEqual([EXIT_INPUT, '', 'invalid_args']);
  });

  it('AC-15-28, AC-15-29: chạy qua `main.ts` không cần AIDEV_HOME; mã thoát của process đúng cho đạt, không đạt, không kiểm được', () => {
    const { repo, base } = repoWith(PAIR);
    const bad = commit(repo, { [`${DIR}goc.md`]: md('goc', '[[khong-ton-tai]]') });
    const env = { ...process.env };
    delete env['AIDEV_HOME'];
    const status = (b: string, h: string) => spawnSync(process.execPath, [MAIN, 'verify', '--base', b, '--head', h, '--format', 'json'], { cwd: repo, env, encoding: 'utf8' });
    const r = status(base, bad);
    expect([r.status, (JSON.parse(r.stdout) as Json).result]).toEqual([EXIT_FAILED, 'failed']);
    expect([status(base, base).status, status('0'.repeat(40), bad).status]).toEqual([EXIT_OK, EXIT_UNVERIFIED]);
  }, 60_000);
});
