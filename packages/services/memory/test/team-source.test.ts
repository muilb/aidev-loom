// Nguồn `team` trên cổng giả (T-15-03; F15 R2, R8, R18, R20): git thật ở packages/engine-host/test/memory-tree.test.ts.
import { MemoryLintIssueSchema, MemoryUnitSchema } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createTeamSource, MEMORY_STORE_LIMITS, type MemoryTree, NO_STORE_VERSION } from '../src/index.ts';

const HASH = 'a'.repeat(40);
const REF = { projectId: 'p', root: '/r', configSha: 'c'.repeat(40) };
const DIR = '.aidev/memory/';
const file = (rel: string, o: { type?: string; related?: string; body?: string; status?: string } = {}) => {
  const id = rel.replace(/^.*\//, '').replace(/\.md$/, '');
  const type = o.type ?? 'pitfall';
  return {
    path: DIR + rel,
    text: `---\nid: ${id}\ntitle: T ${id}\nsummary: S\ntype: ${type}\nstatus: ${o.status ?? 'active'}\nrelated: [${o.related ?? ''}]\n${type === 'moc' ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? ''}\n`,
  };
};

function setup(tree: MemoryTree | Error, hash: string | null = HASH) {
  const errors: string[] = [];
  const reader = {
    treeHash: vi.fn(() => Promise.resolve(hash)),
    read: vi.fn(() => (tree instanceof Error ? Promise.reject(tree) : Promise.resolve(tree))),
  };
  return { reader, errors, source: createTeamSource({ reader, onError: (e) => errors.push((e as Error).message) }) };
}

describe('service-memory — nguồn team (T-15-03)', () => {
  it('mỗi file một unit đúng contract: tầng theo type, version = tree hash, giữ cả mục deprecated', async () => {
    const { source, reader, errors } = setup({ files: [file('a-moc.md', { type: 'moc', body: '[[how-to]] — x' }), file('m/how-to.md', { type: 'howto', status: 'deprecated', related: 'a-moc' })], skipped: [] });
    const units = await source.load(REF);
    expect(units.map((u) => MemoryUnitSchema.parse(u))).toEqual(units);
    expect(units).toEqual([
      { id: 'a-moc', tier: 'semantic', scope: 'team', kind: 'moc', title: 'T a-moc', summary: 'S', body: '[[how-to]] — x', paths: [], tags: [], links: ['how-to'], status: 'active', provenance: { source: 'team', version: HASH, path: `${DIR}a-moc.md` } },
      { id: 'how-to', tier: 'procedural', scope: 'team', kind: 'howto', title: 'T how-to', summary: 'S', body: '', paths: [], tags: [], links: ['a-moc'], status: 'deprecated', provenance: { source: 'team', version: HASH, path: `${DIR}m/how-to.md`, sources: [{ pr: 1 }] } },
    ]);
    expect([source.id, source.tier, await source.version(REF)]).toEqual(['team', 'semantic', HASH]);
    expect(reader.read).toHaveBeenCalledWith('/r', REF.configSha);
    expect(errors).toEqual([]);
  });

  it('AC-15-04 (engine), F15 R18: mục sai chỉ vào danh sách lỗi, mục đúng vẫn nạp, không ném; log một dòng cho mỗi phiên bản kho', async () => {
    const bad = { path: `${DIR}xau.md`, text: '---\nid: xau\ntitle: bi-mat\n---\n' };
    const { source, errors } = setup({
      files: [file('tot.md', { body: '[[xau]] [[khong-co]]', related: 'cung-tot' }), bad, file('cung-tot.md')],
      skipped: [{ path: `${DIR}l\u001b.md`, reason: 'symlink' }, { path: `${DIR}s`, reason: 'submodule' }, { path: `${DIR}big.md`, reason: 'too_large' }, { path: `${DIR}bin.md`, reason: 'not_utf8' }],
    });
    const m = await source.inspect(REF);
    expect(m.units.map((u) => [u.id, u.links])).toEqual([['tot', ['cung-tot']], ['cung-tot', []]]);
    // Link hỏng vẫn còn ở mục cho lint (R21).
    expect(m.entries[0]?.links).toEqual(['cung-tot', 'xau', 'khong-co']);
    expect(m.issues.map((i) => MemoryLintIssueSchema.parse(i))).toEqual(m.issues);
    expect(m.issues.map((i) => [i.file, i.message])).toEqual([
      [`${DIR}l .md`, 'Là symlink, không đọc'], [`${DIR}s`, 'Là submodule, không đọc'], [`${DIR}big.md`, 'File lớn hơn 32 KB'], [`${DIR}bin.md`, 'Không phải văn bản UTF-8'],
      [`${DIR}xau.md`, 'Thiếu hoặc sai kiểu (cần string)'], [`${DIR}xau.md`, 'Chỉ nhận: convention, decision, pitfall, howto, domain, moc'],
    ]);
    await source.load(REF);
    expect(errors).toEqual([`memory nhóm ${'a'.repeat(12)}: 6 lỗi định dạng, mục sai bị bỏ; lỗi đầu ở ${DIR}l .md: Là symlink, không đọc`]);
    expect(JSON.stringify(m.issues)).not.toContain('bi-mat');
  });

  it('F15 R15: trùng id ở hai thư mục → bỏ cả hai, lỗi `duplicate_id` ở từng file; link tới id đó không còn', async () => {
    const { source } = setup({ files: [file('a/dup.md'), file('b/dup.md'), file('ok-1.md', { related: 'dup' })], skipped: [] });
    const m = await source.inspect(REF);
    expect(m.units.map((u) => [u.id, u.links])).toEqual([['ok-1', []]]);
    expect(m.issues.map((i) => [i.code, i.file, i.unitId])).toEqual([['duplicate_id', `${DIR}a/dup.md`, 'dup'], ['duplicate_id', `${DIR}b/dup.md`, 'dup']]);
  });

  it('AC-15-35: mọi [[id]] phân giải đúng file theo cách của Obsidian (tên file không đuôi, ở thư mục nào cũng được)', async () => {
    const files = [
      file('auth/auth-moc.md', { type: 'moc', body: '- [[auth-token]] — a\n- [[auth-store|Kho]]\n\n| [[api-error\\|Lỗi]] |' }),
      file('auth/auth-token.md', { body: 'Xem [[auth-moc#Nhóm]], ![[auth-store]].' }), file('auth/con/auth-store.md'), file('api-error.md', { body: '`[[khong-phai-link]]`' }),
    ];
    const { source } = setup({ files, skipped: [] });
    const m = await source.inspect(REF);
    /** Parser wiki link chuẩn: `[[đích#mục|bí danh]]`, tra tên file không đuôi trong cả vault. */
    const obsidian = (md: string) =>
      [...md.replace(/`[^`]*`/g, '').matchAll(/!?\[\[([^\]]+)\]\]/g)].map((x) => (x[1] ?? '').split(/\\?\||#/)[0])
        .map((n) => files.filter((f) => f.path.endsWith(`/${n}.md`)).map((f) => f.path));
    const pathOf = new Map(m.units.map((u) => [u.id, u.provenance.path]));
    expect(m.issues).toEqual([]);
    expect(m.units.flatMap((u) => u.links)).toHaveLength(5);
    for (const [i, u] of m.units.entries()) expect(u.links.map((l) => [pathOf.get(l)])).toEqual(obsidian(files[i]?.text ?? ''));
  });

  it('project chưa có kho → rỗng, version riêng, không đọc; không đọc được git → ném, lần sau đọc lại, không coi là rỗng', async () => {
    const none = setup({ files: [], skipped: [] }, null);
    expect([await none.source.version(REF), await none.source.load(REF), (await none.source.inspect(REF)).treeHash]).toEqual([NO_STORE_VERSION, [], null]);
    expect(none.reader.read).not.toHaveBeenCalled();

    const broken = setup(new Error('git hỏng'));
    await expect(broken.source.load(REF)).rejects.toThrow('git hỏng');
    broken.reader.read.mockResolvedValue({ files: [file('ok-1.md')], skipped: [] });
    expect(await broken.source.load(REF)).toHaveLength(1);
    broken.reader.treeHash.mockRejectedValue(new Error('mất commit'));
    await expect(broken.source.load(REF)).rejects.toThrow('mất commit');
    await expect(broken.source.version(REF)).rejects.toThrow('mất commit');
  });

  it('F15 R9: cùng tree hash → đọc một lần (kể cả gọi song song, commit khác); hash đổi → đọc lại; cache có trần', async () => {
    const { source, reader } = setup({ files: [file('ok-1.md')], skipped: [] });
    const [a, b] = await Promise.all([source.inspect(REF), source.inspect({ ...REF, configSha: 'd'.repeat(40) })]);
    expect(a).toBe(b);
    (await source.load(REF)).pop();
    expect(await source.load(REF)).toHaveLength(1);
    expect(reader.read).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 8; i++) {
      reader.treeHash.mockResolvedValue(String(i).repeat(40));
      expect((await source.load(REF))[0]?.provenance.version).toBe(String(i).repeat(40));
    }
    expect(reader.read).toHaveBeenCalledTimes(9);
    reader.treeHash.mockResolvedValue(HASH);
    await source.load(REF);
    expect(reader.read).toHaveBeenCalledTimes(10);
  });

  it('kho vượt trần → không nạp mục nào, một lỗi có số đo, không ném', async () => {
    const { source } = setup({ tooLarge: { files: MEMORY_STORE_LIMITS.maxFiles + 1, bytes: 7 } });
    expect(await source.inspect(REF)).toMatchObject({ units: [], issues: [{ file: '.aidev/memory', message: 'Kho có 5001 file, 7 byte, vượt trần 5000 file / 16 MB: không đọc mục nào' }] });
  });

  it('kho lớn nhường event loop giữa chừng', async () => {
    const { source } = setup({ files: Array.from({ length: 200 }, (_, i) => file(`muc-${i}.md`)), skipped: [] });
    let turns = 0;
    let done = false;
    const count = () => void (done || (turns++, setImmediate(count)));
    setImmediate(count);
    expect(await source.load(REF)).toHaveLength(200);
    done = true;
    expect(turns).toBeGreaterThan(100);
  });
});
