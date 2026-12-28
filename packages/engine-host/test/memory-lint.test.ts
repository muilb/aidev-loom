// T-15-13 trên git thật (F15 R21; 02 §3.9): query `memory.lint` qua router của engine đọc commit cấu hình (`origin/main` lần fetch
// gần nhất), và `lintMemoryAt` (không DB) dùng cho `aidev-cli memory lint` / `verify`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type ApiOutput, type AuditKeyring, MemoryLintOutputSchema } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, lintMemoryAt, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DIR = '.aidev/memory/';
const md = (id: string, o: { type?: string; body?: string; paths?: string; sources?: boolean } = {}) =>
  `---\nid: ${id}\ntitle: T ${id}\nsummary: s\ntype: ${o.type ?? 'pitfall'}\npaths: [${o.paths ?? ''}]\n${o.sources === false ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? ''}\n`;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

function commit(root: string, files: Record<string, string>): string {
  put(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

function repo(files: Record<string, string>): { root: string; sha: string } {
  const root = path.join(tempHome('aidev lint '), 'dự án');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  return { root, sha: commit(root, { 'src/a.ts': '1\n', ...files }) };
}

/** Xoá một object khỏi kho git. */
function drop(root: string, rev: string): void {
  const oid = git(root, 'rev-parse', rev);
  fs.rmSync(path.join(root, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
}

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot(root: string) {
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', git: defaultEngineGit(tempHome(), onError), workflowsDir: null, onError });
  engines.push(engine);
  let seq = 0;
  const send = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: { code: string; reason?: string } };
  const { output } = await send('command', 'project.register', { path: root });
  const projectId = (output as { project: { id: string } }).project.id;
  const lint = async (): Promise<ApiOutput<'memory.lint'>> => MemoryLintOutputSchema.parse((await send('query', 'memory.lint', { projectId })).output);
  return { projectId, send, lint, errors };
}

const brief = (r: { issues: readonly { severity: string; code: string; file: string | null }[] }) => r.issues.map((i) => [i.severity, i.code, i.file?.replace(DIR, '')]);

describe('engine-host: query memory.lint (T-15-13)', () => {
  it('AC-15-04 (lint), AC-15-28: đọc ở commit cấu hình (origin/main), không đọc working tree hay commit chưa push; fetch về commit mới → kết quả mới', async () => {
    const up = repo({ [`${DIR}goc.md`]: md('goc', { body: '[[khong-ton-tai]]', paths: 'src/*.ts, src/mat/**' }), [`${DIR}xau.md`]: md('xau', { sources: false }) });
    const work = path.join(tempHome('aidev lint clone '), 'bản sao');
    git(path.dirname(work), 'clone', '-q', up.root, work);
    const e = await boot(work);
    const first = await e.lint();
    expect(first).toMatchObject({ treeHash: git(up.root, 'rev-parse', `${up.sha}:.aidev/memory`), units: 1, truncated: false });
    expect(brief(first)).toEqual([['error', 'broken_link', 'goc.md'], ['error', 'invalid_format', 'xau.md'], ['warning', 'orphan', 'goc.md'], ['warning', 'paths_no_match', 'goc.md']]);

    // Sửa ở working tree và commit chưa push: không có hiệu lực. `src/mat/` cũng vậy.
    commit(work, { [`${DIR}goc.md`]: md('goc'), [`${DIR}xau.md`]: md('xau'), 'src/mat/x.ts': 'x' });
    put(work, { [`${DIR}moi.md`]: 'hỏng' });
    expect(await e.lint()).toEqual(first);

    commit(up.root, { [`${DIR}goc.md`]: md('goc', { body: '[[xau]]', paths: 'src/mat/**' }), [`${DIR}xau.md`]: md('xau'), 'src/mat/x.ts': 'x' });
    git(work, 'fetch', '-q', 'origin');
    expect(await e.lint()).toMatchObject({ units: 2, issues: [], truncated: false });
    // Kho không đổi mà file trong repo đổi: `paths` phải so với danh sách file mới.
    fs.rmSync(path.join(up.root, 'src/mat'), { recursive: true });
    commit(up.root, {});
    git(work, 'fetch', '-q', 'origin');
    expect(brief(await e.lint())).toEqual([['warning', 'paths_no_match', 'goc.md']]);
  }, 90_000);

  it('F15 R18, R21: project chưa có kho → `treeHash` null; id project lạ → not_found; mất object git → lỗi, không trả kết quả rỗng', async () => {
    const r = repo({});
    const e = await boot(r.root);
    expect(await e.lint()).toEqual({ treeHash: null, units: 0, issues: [], truncated: false });
    expect((await e.send('query', 'memory.lint', { projectId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).error).toMatchObject({ code: 'not_found', reason: 'project_not_found' });
    const sha = commit(r.root, { [`${DIR}goc.md`]: md('goc') });
    drop(r.root, `${sha}:${DIR}goc.md`);
    expect(await e.send('query', 'memory.lint', { projectId: e.projectId })).toMatchObject({ ok: false, error: { code: 'internal', reason: 'memory_unreadable' } });
    expect(e.errors.length).toBeGreaterThan(0);
  }, 90_000);
});

describe('engine-host: lintMemoryAt, không DB (T-15-13)', () => {
  it('AC-15-28: đọc đúng commit được chỉ định, chạy từ thư mục con; ref không có hay không phải repo git → commit_not_found', async () => {
    const r = repo({ [`${DIR}goc.md`]: md('goc', { body: '[[khong-ton-tai]]' }), [`${DIR}ban.md`]: md('ban', { body: '[[goc]]' }) });
    const next = commit(r.root, { [`${DIR}goc.md`]: md('goc') });
    expect(await lintMemoryAt(path.join(r.root, 'src'), 'HEAD')).toMatchObject({ sha: next, units: 2, issues: [] });
    expect(brief(await lintMemoryAt(r.root, r.sha))).toEqual([['error', 'broken_link', 'goc.md']]);
    for (const [root, ref] of [[r.root, 'khong-co'], [r.root, '--help'], [tempHome(), 'HEAD']] as const) {
      await expect(lintMemoryAt(root, ref)).rejects.toMatchObject({ code: 'commit_not_found' });
    }
  }, 60_000);

  it('F15 R21: mất blob của kho, mất tree của repo → ném', async () => {
    const files = { [`${DIR}goc.md`]: md('goc'), 'docs/a.md': 'x' };
    const a = repo(files);
    drop(a.root, `${a.sha}:${DIR}goc.md`);
    await expect(lintMemoryAt(a.root, 'HEAD')).rejects.toThrow();
    const b = repo(files);
    drop(b.root, `${b.sha}:docs`);
    await expect(lintMemoryAt(b.root, 'HEAD')).rejects.toThrow();
  }, 60_000);

  it('F15 R21: bản clone thiếu object (`--filter=blob:none`) → ném, không tự tải từ remote', async () => {
    const up = repo({ [`${DIR}goc.md`]: md('goc') });
    git(up.root, 'config', 'uploadpack.allowFilter', 'true');
    const work = path.join(tempHome('aidev lint partial '), 'w');
    git(path.dirname(work), '-c', 'protocol.file.allow=always', 'clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(up.root).href, work);
    const blob = git(up.root, 'rev-parse', `${up.sha}:${DIR}goc.md`);
    const missing = () => git(work, 'rev-list', '--objects', '--all', '--missing=print').includes(`?${blob}`);
    expect(missing()).toBe(true);
    await expect(lintMemoryAt(work, 'HEAD')).rejects.toThrow();
    expect(missing()).toBe(true);
  }, 60_000);

  it('F15 R21: kho 1 000 mục trên git thật', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 1000; i++) files[`${DIR}nhom-${i % 20}/muc-${i}.md`] = md(`muc-${i}`, { paths: 'src/**, "**/a.ts"', body: `Nội dung ${'x'.repeat(800)} [[muc-${(i + 1) % 1000}]]` });
    const r = repo(files);
    const start = performance.now();
    expect(await lintMemoryAt(r.root, 'HEAD')).toMatchObject({ units: 1000, issues: [] });
    const ms = performance.now() - start;
    console.log(`lintMemoryAt 1 000 mục: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(10_000);
  }, 90_000);
});
