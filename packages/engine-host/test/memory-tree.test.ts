// T-15-03 trên git thật (F15 R2, R15, R18; 02 §3.9; INV-20 nửa đọc): kho memory nhóm chỉ đọc ở commit được chỉ định.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '@aidev/adapter-store';
import { createTeamSource, MEMORY_STORE_LIMITS, NO_STORE_VERSION } from '@aidev/service-memory';
import { describe, expect, it } from 'vitest';
import { createMemoryIndexes } from '@aidev/service-memory-retrieval';
import { defaultEngineGit, gitMemoryTree } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const DIR = '.aidev/memory/';
const md = (id: string, body = 'thân', sources = 'sources: [{ pr: 1 }]\n') => `---\nid: ${id}\ntitle: ${id}\nsummary: s\ntype: pitfall\n${sources}---\n${body}\n`;

// `core.protectNTFS=false`: git trên Windows mặc định không cho đưa tên file có ký tự điều khiển vào index.
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync('git', ['-c', 'core.protectNTFS=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }),
  }).trim();

function put(root: string, files: Record<string, string | Buffer>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

function commit(root: string, files: Record<string, string | Buffer> = {}): string {
  put(root, files);
  if (Object.keys(files).length > 0) git(root, ['add', '-A']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'c']);
  return git(root, ['rev-parse', 'HEAD']);
}

/** Thêm mục thẳng vào index: symlink, submodule, tên file mà đĩa Windows không ghi được. */
const cacheinfo = (root: string, mode: string, oid: string, file: string) => git(root, ['update-index', '-z', '--index-info'], `${mode} ${oid}\t${file}\0`);

/** Nguồn memory với bộ nhớ trống, như engine vừa mở. */
function sourceOf(onError: (e: unknown) => void) {
  const g = defaultEngineGit(tempHome(), onError);
  if (!g) throw new Error('không có git');
  const reader = gitMemoryTree(g.git);
  return { reader, source: createTeamSource({ reader, onError }) };
}

function setup(files: Record<string, string | Buffer>) {
  const root = path.join(tempHome('aidev memory '), 'dự án');
  fs.mkdirSync(root);
  git(root, ['init', '-q', '-b', 'main']);
  const sha = commit(root, { 'a.txt': '1\n', ...files });
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const { reader, source } = sourceOf(onError);
  const at = (configSha: string) => ({ projectId: 'p', root, configSha });
  const ids = async (configSha: string) => (await source.load(at(configSha))).map((u) => u.id);
  return { root, sha, reader, source, at, ids, errors };
}

describe('engine-host: kho memory nhóm ở commit cấu hình (T-15-03)', () => {
  it('AC-15-02, INV-20 (nửa đọc): mục ở commit → có; sửa, thêm, xoá ở working tree và index không đổi kết quả; commit mới đổi version', async () => {
    const e = setup({ [`${DIR}auth/goc.md`]: md('goc', 'bản commit') });
    const first = await e.source.load(e.at(e.sha));
    const v1 = await e.source.version(e.at(e.sha));
    expect(first).toMatchObject([{ id: 'goc', body: 'bản commit', provenance: { version: v1, path: `${DIR}auth/goc.md` } }]);
    expect(v1).toBe(git(e.root, ['rev-parse', `${e.sha}:.aidev/memory`]));

    put(e.root, { [`${DIR}auth/goc.md`]: md('goc', 'working tree'), [`${DIR}moi.md`]: md('moi') });
    git(e.root, ['add', '-A']);
    fs.rmSync(path.join(e.root, DIR), { recursive: true });
    // Nguồn mới: không nhờ cache.
    const again = createTeamSource({ reader: e.reader });
    expect(await again.load(e.at(e.sha))).toEqual(first);
    expect(await again.version(e.at(e.sha))).toBe(v1);

    put(e.root, { [`${DIR}auth/goc.md`]: md('goc', 'bản 2'), [`${DIR}moi.md`]: md('moi') });
    const next = commit(e.root, { 'a.txt': '2\n' });
    expect(await e.source.version(e.at(next))).not.toBe(v1);
    expect((await e.source.load(e.at(next))).map((u) => [u.id, u.body])).toEqual([['goc', 'bản 2'], ['moi', 'thân']]);
    expect(await e.source.load(e.at(e.sha))).toEqual(first);
    // Commit không chạm kho: version giữ nguyên (R2).
    expect(await e.source.version(e.at(commit(e.root, { 'a.txt': '3\n' })))).toBe(await e.source.version(e.at(next)));
    expect(e.errors).toEqual([]);
  }, 60_000);

  it('AC-15-03 (một phần): hai branch thêm hai mục rồi merge → không xung đột, thấy cả hai; đọc xong repo không có file mới', async () => {
    const e = setup({ [`${DIR}goc.md`]: md('goc') });
    git(e.root, ['checkout', '-q', '-b', 'b1']);
    commit(e.root, { [`${DIR}mot.md`]: md('mot') });
    git(e.root, ['checkout', '-q', '-b', 'b2', 'main']);
    commit(e.root, { [`${DIR}hai.md`]: md('hai') });
    git(e.root, ['merge', '-q', '--no-edit', 'b1']);
    expect(await e.ids(git(e.root, ['rev-parse', 'HEAD']))).toEqual(['goc', 'hai', 'mot']);
    expect(git(e.root, ['status', '--porcelain', '--ignored'])).toBe('');
  }, 60_000);

  it('AC-15-03 (T-15-05): dựng index ở base cũ rồi ở commit đã merge hai branch → thấy đủ, repo không có file nào mới, kể cả trong .git', async () => {
    const e = setup({ [`${DIR}goc.md`]: md('goc') });
    git(e.root, ['checkout', '-q', '-b', 'b1']);
    commit(e.root, { [`${DIR}mot.md`]: md('mot', '[[goc]]') });
    git(e.root, ['checkout', '-q', '-b', 'b2', 'main']);
    commit(e.root, { [`${DIR}hai.md`]: md('hai') });
    git(e.root, ['merge', '-q', '--no-edit', 'b1']);
    const head = git(e.root, ['rev-parse', 'HEAD']);
    const files = () => (fs.readdirSync(e.root, { recursive: true }) as string[]).sort();
    const before = files();
    const db = openStore(':memory:');
    try {
      db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'p', '/p', 0)").run();
      const ix = createMemoryIndexes({ db });
      const look = (sha: string) => ix.open({ ref: e.at(sha), sources: [e.source] }, (v) => [v.sources.team?.state, v.indexes.fts.query({ text: 'thân goc hai mot' }).map((h) => h.unitId).sort(), v.indexes.links.query({ unitIds: ['goc'] }).map((h) => `${h.signal} ${h.unitId}`)]);
      expect(await look(e.sha)).toEqual(['built', ['goc'], []]);
      expect(await look(head)).toEqual(['built', ['goc', 'hai', 'mot'], ['backlink mot']]);
      // Mục chỉ có ở working tree không vào index.
      put(e.root, { [`${DIR}nhap.md`]: md('nhap', 'thân') });
      expect(await look(head)).toEqual(['reused', ['goc', 'hai', 'mot'], ['backlink mot']]);
      fs.rmSync(path.join(e.root, `${DIR}nhap.md`));
      expect(files()).toEqual(before);
    } finally {
      db.close();
    }
  }, 60_000);

  it('T-15-05: kho có danh sách file rất dài (45 000 file, cây 9 MB) → nguồn báo hỏng, index đang có giữ nguyên', async () => {
    const e = setup({ [`${DIR}goc.md`]: md('goc') });
    const blob = git(e.root, ['hash-object', '-w', '--stdin'], md('goc'));
    const ten = 'x'.repeat(200);
    const list = Array.from({ length: 45_000 }, (_, i) => `100644 blob ${blob}\t${String(i).padStart(6, '0')}${ten}.md\n`).join('');
    const tree = (name: string, oid: string) => git(e.root, ['mktree'], `040000 tree ${oid}\t${name}\n`);
    const big = git(e.root, ['commit-tree', '-m', 'to', tree('.aidev', tree('memory', git(e.root, ['mktree'], list)))]);
    const db = openStore(':memory:');
    try {
      db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'p', '/p', 0)").run();
      const ix = createMemoryIndexes({ db });
      const state = (sha: string) => ix.open({ ref: e.at(sha), sources: [e.source] }, (v) => v.sources.team);
      expect(await state(e.sha)).toMatchObject({ state: 'built' });
      // Đọc cây theo object đã kiểm (T-10-08) nên dừng ở trần số file của kho, không phải trần đầu ra của git.
      expect(await state(big)).toMatchObject({ state: 'failed', error: { message: expect.stringMatching(/Kho có 45000 file, .*vượt trần 5000 file/) } });
      expect(db.prepare('SELECT id FROM memory_units').all()).toEqual([{ id: 'goc' }]);
      expect(await state(e.sha)).toMatchObject({ state: 'reused' });
    } finally {
      db.close();
    }
  }, 60_000);

  it('AC-15-04 (engine): mục sai, symlink, submodule, quá lớn, không phải UTF-8, tên lạ → lỗi riêng từng file; file không phải .md bỏ qua', async () => {
    // Đúng bằng trần cỡ file nhờ một dòng chú thích YAML.
    const vua = md('vua').replace('id: vua', (s) => `${s} #${'x'.repeat(MEMORY_STORE_LIMITS.maxFileBytes - Buffer.byteLength(md('vua')) - 2)}`);
    expect(Buffer.byteLength(vua)).toBe(MEMORY_STORE_LIMITS.maxFileBytes);
    const e = setup({
      'bi-mat.md': md('bi-mat', 'ngoài kho'),
      [`${DIR}tot.md`]: md('tot'),
      [`${DIR}xau.md`]: md('xau', 'x', ''),
      [`${DIR}vua.md`]: vua,
      [`${DIR}lon.md`]: `${md('lon')}${'x'.repeat(MEMORY_STORE_LIMITS.maxFileBytes)}`,
      [`${DIR}latin.md`]: Buffer.from(md('latin', 'caf\u00e9'), 'latin1'),
      [`${DIR}utf16.md`]: Buffer.from(`\ufeff${md('utf16')}`, 'utf16le'),
      [`${DIR}anh.png`]: Buffer.alloc(100_000, 1),
      [`${DIR}Có dấu/サブ/nhat.md`]: md('nhat', '日本語 [[tot]]'),
    });
    const link = git(e.root, ['hash-object', '-w', '--stdin'], '../../bi-mat.md');
    const ok = git(e.root, ['hash-object', '-w', '--stdin'], md('la'));
    cacheinfo(e.root, '120000', link, `${DIR}link.md`);
    cacheinfo(e.root, '160000', e.sha, `${DIR}sub`);
    cacheinfo(e.root, '100644', ok, `${DIR}d\u001b[31m\n/la.md`);
    cacheinfo(e.root, '100755', git(e.root, ['hash-object', '-w', '--stdin'], md('chay')), `${DIR}chay.md`);
    const sha = commit(e.root);
    const m = await e.source.inspect(e.at(sha));
    expect(m.units.map((u) => [u.id, u.body])).toEqual([['nhat', '日本語 [[tot]]'], ['chay', 'thân'], ['tot', 'thân'], ['vua', 'thân']]);
    expect(m.issues.map((i) => [i.file, i.message]).sort()).toEqual([
      [`${DIR}d [31m /la.md`, 'Đường dẫn không dùng được cho mục memory'],
      [`${DIR}latin.md`, 'Không phải văn bản UTF-8'],
      [`${DIR}link.md`, 'Là symlink, không đọc'],
      [`${DIR}lon.md`, 'File lớn hơn 32 KB'],
      [`${DIR}sub`, 'Là submodule, không đọc'],
      [`${DIR}utf16.md`, 'Không phải văn bản UTF-8'],
      [`${DIR}xau.md`, 'Bắt buộc có ít nhất một nguồn (trừ type: moc)'],
    ]);
    expect(e.errors).toHaveLength(1);
  }, 60_000);

  it('commit không có kho → rỗng; `.aidev/memory` là file hay symlink → lỗi, không phải kho rỗng', async () => {
    const e = setup({});
    expect([await e.source.version(e.at(e.sha)), await e.ids(e.sha)]).toEqual([NO_STORE_VERSION, []]);
    const file = commit(e.root, { '.aidev/memory': md('memory') });
    expect(await e.source.inspect(e.at(file))).toMatchObject({ units: [], issues: [{ file: '.aidev/memory', message: 'Đường dẫn không dùng được cho mục memory' }] });
    git(e.root, ['rm', '-q', '--cached', '.aidev/memory']);
    cacheinfo(e.root, '120000', git(e.root, ['hash-object', '-w', '--stdin'], '../docs'), '.aidev/memory');
    expect(await e.source.inspect(e.at(commit(e.root)))).toMatchObject({ units: [], issues: [{ file: '.aidev/memory', message: 'Là symlink, không đọc' }] });
  }, 60_000);

  it('không đọc được git (commit không có, sha rút gọn / ref, mất object của kho) → ném, không trả kho rỗng', async () => {
    const e = setup({ [`${DIR}goc.md`]: md('goc') });
    for (const sha of ['0'.repeat(40), e.sha.slice(0, 12), 'HEAD', '--help']) {
      await expect(e.source.version(e.at(sha))).rejects.toThrow();
      await expect(e.source.load(e.at(sha))).rejects.toThrow();
    }
    // Engine mở lại: object đã đọc và kiểm trước đó không còn trong bộ nhớ.
    const again = () => sourceOf(() => {}).source;
    const drop = (rev: string) => {
      const oid = git(e.root, ['rev-parse', rev]);
      fs.rmSync(path.join(e.root, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    };
    drop(`${e.sha}:${DIR}goc.md`);
    await expect(again().load(e.at(e.sha))).rejects.toThrow('git fsck');
    drop(`${e.sha}:.aidev/memory`);
    await expect(again().load(e.at(e.sha))).rejects.toThrow('git fsck');
    drop(`${e.sha}:.aidev`);
    await expect(again().version(e.at(e.sha))).rejects.toThrow('git fsck');
  }, 60_000);
});
