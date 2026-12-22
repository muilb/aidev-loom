// Băm lại commit và tree từ output của git (02 §6.4, INV-07): phần thuần, không chạy git.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { commitTree, decodeUtf8, objectHash, parseListing, rawTreesMatch, sameStage, treeMatches } from '../src/tree-hash.ts';

const latin1 = (text: string): string => Buffer.from(text, 'utf8').toString('latin1');
const bin = (oid: string): string => Buffer.from(oid, 'hex').toString('latin1');
type Raw = [mode: string, name: string, oid: string];
const body = (entries: Raw[]): string => entries.map(([mode, name, oid]) => `${mode} ${name}\0${bin(oid)}`).join('');
const oidOf = (type: string, text: string, algo = 'sha1'): string =>
  createHash(algo).update(Buffer.from(`${type} ${text.length}\0${text}`, 'latin1')).digest('hex');

/** Cây hai cấp: `a.ts`, `d/x`, `d/sm` (gitlink), `d-e` (đứng trước `d/` trong thứ tự của git), `z` rỗng. */
function sample(algo = 'sha1', names = { x: 'x' }): { list: string; root: string; sub: string; stage: string } {
  const n = algo === 'sha1' ? 40 : 64;
  const [b1, b2, link] = ['1', '2', '3'].map((c) => c.repeat(n)) as [string, string, string];
  const sub = oidOf('tree', body([['160000', 'sm', link], ['100755', names.x, b2]]), algo);
  const empty = oidOf('tree', '', algo);
  const root = oidOf('tree', body([['100644', 'a.ts', b1], ['120000', 'd-e', b1], ['40000', 'd', sub], ['40000', 'z', empty]]), algo);
  const files: Raw[] = [['100644', 'a.ts', b1], ['120000', 'd-e', b1], ['160000', 'd/sm', link], ['100755', `d/${names.x}`, b2]];
  const rec = ([mode, name, oid]: Raw): string => `${mode} ${mode === '160000' ? 'commit' : 'blob'} ${oid}\t${name}\0`;
  const list = [...files.slice(0, 2).map(rec), `040000 tree ${sub}\td\0`, ...files.slice(2).map(rec), `040000 tree ${empty}\tz\0`].join('');
  return { list, root, sub, stage: files.map(([mode, name, oid]) => `${mode} ${oid} 0\t${name}\0`).join('') };
}

const proven = (list: string, root: string): boolean => parseListing(list, root)?.trees.every(treeMatches) ?? false;

describe('commitTree (INV-07)', () => {
  it.each([['sha1', 40], ['sha256', 64]] as const)('%s: đúng nội dung → oid cây; đổi một byte, cụt, oid cây sai độ dài → null', (algo, n) => {
    const tree = 'a'.repeat(n);
    const text = latin1(`tree ${tree}\nauthor Tác giả <a@example.invalid> 0 +0000\n\nlời nhắn\n`);
    const sha = oidOf('commit', text, algo);
    expect(commitTree(sha, text)).toBe(tree);
    expect(commitTree(sha, text.replace('nh', 'nk'))).toBeNull();
    expect(commitTree(sha, text.slice(0, -1))).toBeNull();
    expect(commitTree(sha, '')).toBeNull();
    const short = text.replace(tree, tree.slice(1));
    expect(commitTree(oidOf('commit', short, algo), short)).toBeNull();
    const parentFirst = `parent ${tree}\n${text}`;
    expect(commitTree(oidOf('commit', parentFirst, algo), parentFirst)).toBeNull();
  });
});

describe('parseListing + treeMatches (INV-07)', () => {
  it.each(['sha1', 'sha256'])('%s: danh sách thật khớp mọi thư mục (gồm thư mục rỗng, gitlink, symlink, 100755); tách đúng file và dạng index', (algo) => {
    const { list, root, stage } = sample(algo);
    const got = parseListing(list, root);
    expect(got?.trees.map(treeMatches)).toEqual([true, true, true]);
    expect(got?.files).toBe(list.replace(/040000 tree [^\0]+\0/g, ''));
    expect(got?.stage).toBe(stage);
  });

  it('cây gốc rỗng', () => {
    expect(proven('', oidOf('tree', ''))).toBe(true);
    expect(proven('', '1'.repeat(40))).toBe(false);
  });

  it('đường dẫn Unicode và byte không phải UTF-8 băm đúng trên byte thật', () => {
    for (const x of [latin1('tệp có dấu'), 'caf\xe9', 'có\ttab\nxuống dòng'.replace(/[^\0-\x7f]/g, '')]) {
      const { list, root } = sample('sha1', { x });
      expect(proven(list, root), x).toBe(true);
    }
    expect(decodeUtf8(latin1('tệp'))).toBe('tệp');
  });

  it('đổi oid / mode / tên / thứ tự, thêm, bớt mục ở bất kỳ cấp nào → không khớp', () => {
    const { list, root, sub } = sample();
    const recs = list.slice(0, -1).split('\0');
    const joined = (r: string[]): string => r.map((x) => `${x}\0`).join('');
    for (let i = 0; i < recs.length; i++) {
      const at = (f: (r: string) => string): string => joined(recs.map((r, k) => (k === i ? f(r) : r)));
      expect(proven(joined(recs.filter((_, k) => k !== i)), root), `bớt ${i}`).toBe(false);
      expect(proven(at((r) => `${r}\0${r}x`), root), `thêm ${i}`).toBe(false);
      expect(proven(at((r) => r.replace(/[0-9a-f]{40}/, '4'.repeat(40))), root), `oid ${i}`).toBe(false);
const mode = recs[i]?.startsWith('100644') ? '100755' : '100644';
      expect(proven(at((r) => r.replace(/^\d+ \w+/, `${mode} blob`)), root), `mode ${i}`).toBe(false);
    }
    expect(proven(joined([recs[1] ?? '', recs[0] ?? '', ...recs.slice(2)]), root)).toBe(false);
    expect(proven(list, sub)).toBe(false);
  });

  it('bản ghi lạ, cụt, loại không hợp mode, đường dẫn không nằm trực tiếp trong thư mục đang mở → null', () => {
    const { list, root } = sample();
    const blob = `100644 blob ${'1'.repeat(40)}`;
    for (const odd of ['rác\0', `${blob}\tq`, `${blob}\t\0`, `${blob}\tq/r\0`, `${blob}\td/muộn\0`, `${blob}\tz/a/b\0`, `${blob}\tz/\0`, `040000 blob ${'1'.repeat(40)}\tq\0`, `100664 blob ${'1'.repeat(40)}\tq\0`, `100644 blob ${'1'.repeat(64)}\tq\0`]) {
      expect(parseListing(list + odd, root), odd).toBeNull();
    }
    expect(parseListing(list.slice(3), root)).toBeNull();
  });
});

describe('rawTreesMatch: tree ghi mode không chuẩn (INV-07)', () => {
  const [b1, b2] = ['1'.repeat(40), '2'.repeat(40)] as const;
  const raw = body([['100664', 'f', b1], ['040000', 'g', b2], ['100775', 'h', b1]]);
  const oid = oidOf('tree', raw);
  const first = { mode: '100644', name: 'f', oid: b1 };
  const entries = [first, { mode: '040000', name: 'g', oid: b2 }, { mode: '100755', name: 'h', oid: b1 }];
  const batch = (o: string, text: string): string => `${o} tree ${text.length}\n${text}\n`;

  it('nội dung thô đúng oid và đúng các mục → khớp, cả khi nhiều thư mục', () => {
    expect(treeMatches({ oid, entries })).toBe(false);
    expect(rawTreesMatch([{ oid, entries }], batch(oid, raw))).toBe(true);
    expect(rawTreesMatch([{ oid, entries }, { oid, entries }], batch(oid, raw).repeat(2))).toBe(true);
  });

  it('nội dung thô sai oid; hay đúng oid mà khác danh sách; thiếu, cụt, sai loại → không khớp', () => {
    const other = raw.replace('f\0', 'k\0');
    expect(rawTreesMatch([{ oid, entries: [{ ...first, name: 'k' }, ...entries.slice(1)] }], batch(oid, other))).toBe(false);
    for (const change of [{ oid: b2 }, { name: 'k' }, { mode: '100755' }]) {
      expect(rawTreesMatch([{ oid, entries: [{ ...first, ...change }, ...entries.slice(1)] }], batch(oid, raw)), JSON.stringify(change)).toBe(false);
    }
    for (const part of [entries.slice(1), entries.slice(0, -1), []]) expect(rawTreesMatch([{ oid, entries: part }], batch(oid, raw))).toBe(false);
    expect(rawTreesMatch([{ oid, entries: [...entries, first] }], batch(oid, raw))).toBe(false);
    for (const out of ['', `${oid} missing\n`, batch(oid, raw).replace('tree', 'blob'), batch(oid, raw).slice(0, -8)]) expect(rawTreesMatch([{ oid, entries }], out), out).toBe(false);
    const cut = raw.slice(0, -3);
    expect(rawTreesMatch([{ oid: oidOf('tree', cut), entries }], batch(oidOf('tree', cut), cut))).toBe(false);
  });
});

it('sameStage: không kể thứ tự; khác một mục hay lặp mục → khác', () => {
  expect(sameStage('a\0b\0', 'a\0b\0')).toBe(true);
  expect(sameStage('b\0a\0', 'a\0b\0')).toBe(true);
  expect(sameStage('a\0b\0', 'a\0c\0')).toBe(false);
  expect(sameStage('a\0b\0', 'a\0')).toBe(false);
  expect(sameStage('a\0a\0', 'a\0b\0')).toBe(false);
  expect(sameStage('', '')).toBe(true);
  expect(objectHash('tree', '', 40)).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
});
