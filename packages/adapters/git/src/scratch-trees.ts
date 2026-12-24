// Đếm dòng cho nhiều cặp phiên bản file trong vài lệnh git (F15 R42, T-15-24). `git diff` chỉ so hai cây, còn ở đây mỗi file có
// thể cần so với nhiều bản cũ, nên các phiên bản được xếp vào vài cây dựng tạm. Cây tạm nằm ở thư mục tạm, không ghi gì vào kho của
// repo; git vẫn chạy trong repo đó, nên `.gitattributes` và cấu hình diff áp theo đường dẫn thật như khi so hai commit.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { WorkspaceError, listAll, type GitClient } from './git.ts';
import { breather, type Item, type Side } from './glob-walk.ts';
import { withScratchDir } from './proven-diff.ts';
import { objectHash } from './tree-hash.ts';

/** Không diff ngoài, không textconv (không chạy lệnh do repo cấu hình); đổi tên tính như xoá + thêm. */
const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
/** Số commit tạm mỗi lần gọi `git grep`: dòng lệnh của Windows dài tối đa 32 767 ký tự. */
const GREP_COMMITS = 200;

/** Các file không đụng nhau về đường dẫn, dựng được thành một cây. */
interface Layer {
  files: Map<string, Item>;
  dirs: Set<string>;
}

const parentsOf = (p: string): string[] => p.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));

/** Xếp `items` vào ít lớp: hai bản cũ của một file, hay file `a` và file `a/b` của hai commit khác nhau, phải ở hai lớp. */
async function layersOf(items: Iterable<Item>): Promise<Layer[]> {
  const rest = breather();
  const layers: Layer[] = [];
  /** Lớp đầu tiên còn có thể nhận từng đường dẫn. */
  const next = new Map<string, number>();
  for (const item of items) {
    const parents = parentsOf(item.path);
    const fits = (l: Layer): boolean => !l.files.has(item.path) && !l.dirs.has(item.path) && !parents.some((d) => l.files.has(d));
    let at = next.get(item.path) ?? 0;
    while (at < layers.length && !fits(layers[at] as Layer)) at++;
    const layer = layers[at] ?? { files: new Map<string, Item>(), dirs: new Set<string>() };
    layers[at] = layer;
    layer.files.set(item.path, item);
    for (const d of parents) layer.dirs.add(d);
    next.set(item.path, at + 1);
    const due = rest();
    if (due) await due;
  }
  return layers;
}

type Dir = Map<string, Side | Dir>;

type Made = { type: 'commit' | 'tree'; body: string };

/** Thêm một object vào `out` (theo oid), trả oid. */
function add(out: Map<string, Made>, type: Made['type'], body: string, oidLength: number): string {
  const oid = objectHash(type, body, oidLength);
  out.set(oid, { type, body });
  return oid;
}

/** Ghi object tree của `files` vào `out`, trả oid cây gốc. */
function writeTree(files: Iterable<readonly [string, Side]>, oidLength: number, out: Map<string, Made>): string {
  const top: Dir = new Map();
  for (const [file, side] of files) {
    const parts = file.split('/');
    let dir = top;
    for (const p of parts.slice(0, -1)) {
      const sub = dir.get(p);
      const into: Dir = sub instanceof Map ? sub : new Map();
      dir.set(p, into);
      dir = into;
    }
    dir.set(parts.at(-1) as string, side);
  }
  const write = (dir: Dir): string => {
    // Thứ tự của git: thư mục so như có `/` ở cuối.
    const rows = [...dir].map(([name, e]) => (e instanceof Map ? { key: `${name}/`, name, mode: '40000', oid: write(e) } : { key: name, name, mode: e.mode, oid: e.oid }));
    rows.sort((a, b) => (a.key < b.key ? -1 : 1));
    const body = rows.map((r) => `${r.mode} ${r.name}\0${Buffer.from(r.oid, 'hex').toString('latin1')}`).join('');
    return add(out, 'tree', body, oidLength);
  };
  return write(top);
}

/** Một pack v2 có các object `made`. */
function packOf(made: readonly Made[], oidLength: number): Buffer {
  const head = Buffer.alloc(12);
  head.write('PACK');
  head.writeUInt32BE(2, 4);
  head.writeUInt32BE(made.length, 8);
  const parts = [head];
  for (const o of made) {
    const body = Buffer.from(o.body, 'latin1');
    // Loại 1 = commit, 2 = tree; cỡ ghi 4 bit đầu rồi từng 7 bit. Không nén: pack chỉ sống vài trăm ms.
    const size = [((o.type === 'commit' ? 1 : 2) << 4) | (body.length & 15)];
    for (let n = body.length >>> 4; n > 0; n >>>= 7) {
      size[size.length - 1] = (size.at(-1) as number) | 0x80;
      size.push(n & 0x7f);
    }
    parts.push(Buffer.from(size), deflateSync(body, { level: 0 }));
  }
  const all = Buffer.concat(parts);
  return Buffer.concat([all, createHash(oidLength === 64 ? 'sha256' : 'sha1').update(all).digest()]);
}

/** `diff.algorithm` và `diff.ignoreSubmodules`: `git diff` đọc hai khoá này, `git diff-tree` thì không, nên truyền thành tuỳ chọn. */
async function diffConfig(git: GitClient, root: string): Promise<string[]> {
  const { stdout } = await git.run(root, ['config', '-z', '--get-regexp', '^diff\\.(algorithm|ignoresubmodules)$'], { okCodes: [0, 1] });
  const set = new Map(stdout.split('\0').filter((l) => l !== '').map((l) => l.split('\n') as [string, string | undefined]));
  const options = [['diff.algorithm', '--diff-algorithm'], ['diff.ignoresubmodules', '--ignore-submodules']] as const;
  return options.flatMap(([key, option]) => (set.has(key) ? [`${option}=${set.get(key) ?? ''}`] : []));
}

/** Đường dẫn trong `GIT_ALTERNATE_OBJECT_DIRECTORIES`: đặt trong nháy để dấu ngăn cách trong tên không tách nó làm hai. */
const quoted = (p: string): string => `"${p.replace(/[\\"]/g, '\\$&')}"`;

export interface LineCounts {
  /** Số dòng đổi (số lớn hơn giữa thêm và bớt, như `git diff --numstat`); file nhị phân là 0. */
  changed(item: Item): number;
  /** Số dòng của bản `before` (như `git grep -c -I ''`); file nhị phân, symlink, submodule là 0. */
  lines(item: Item): number;
}

const changeKey = (i: Item): string => [i.path, i.before?.mode, i.before?.oid, i.after?.mode, i.after?.oid].join('\0');
const lineKey = (i: Item): string => [i.path, i.before?.mode, i.before?.oid].join('\0');
const distinct = (items: Iterable<Item>, key: (i: Item) => string): Iterable<Item> => new Map([...items].map((i) => [key(i), i])).values();
const strange = (what: string): WorkspaceError => new WorkspaceError('git_failed', `${what}: output lạ, không đếm được dòng`);

/** Đếm dòng đổi của `changes` và số dòng bản cũ của `files`, mọi file trong một lượt. `oidLength`: 40 hoặc 64. */
export async function countAll(git: GitClient, root: string, oidLength: number, changes: Iterable<Item>, files: Iterable<Item>): Promise<LineCounts> {
  const [diffLayers, lineLayers] = [await layersOf(distinct(changes, changeKey)), await layersOf(distinct(files, lineKey))];
  const rest = breather();
  const made = new Map<string, Made>();
  const treeOf = (layer: Layer, side: 'before' | 'after'): string =>
    writeTree([...layer.files].flatMap(([p, i]) => (i[side] === null ? [] : [[p, i[side]] as const])), oidLength, made);
  const [pairs, roots] = [new Map<string, Layer>(), new Map<string, Layer>()];
  for (const l of diffLayers) {
    pairs.set(`${treeOf(l, 'before')} ${treeOf(l, 'after')}`, l);
    await rest();
  }
  // `git grep` chỉ xét thuộc tính (file nào là nhị phân) khi được đưa commit, không phải khi được đưa cây.
  const commitOf = (tree: string): string => add(made, 'commit', `tree ${tree}\nauthor aidev <> 0 +0000\ncommitter aidev <> 0 +0000\n\n`, oidLength);
  for (const l of lineLayers) {
    roots.set(commitOf(treeOf(l, 'before')), l);
    await rest();
  }
  const [changed, lines] = [new Map<string, number>(), new Map<string, number>()];
  const [objects, config] = await Promise.all([git.out(root, ['rev-parse', '--git-path', 'objects']), diffConfig(git, root)]);

  await withScratchDir(async (tmp) => {
    const dir = path.join(tmp, 'objects');
    fs.mkdirSync(path.join(dir, 'pack'), { recursive: true });
    const pack = path.join(dir, 'pack', 'pack-0.pack');
    fs.writeFileSync(pack, packOf([...made.values()], oidLength));
    const env = { GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: quoted(path.resolve(root, objects)) };
    await git.run(root, ['index-pack', '-o', pack.replace(/pack$/, 'idx'), pack], { env });

    const numstat = async (): Promise<void> => {
      if (pairs.size === 0) return;
      const args = ['diff-tree', '--stdin', '-r', '--numstat', '-z', ...DIFF_FLAGS, ...config];
      const { stdout } = await listAll(git, root, args, { env, stdin: [...pairs.keys()].map((p) => `${p}\n`).join(''), stdoutEncoding: 'latin1' });
      let layer: Layer | undefined;
      // Mỗi cặp cây một dòng đầu (`<oid> <oid>\n`, cả khi có `-z`), rồi một bản ghi cho mỗi file.
      const record = /([0-9a-f]+ [0-9a-f]+)[\n\0]|(-|\d+)\t(-|\d+)\t([^\0]+)\0/y;
      while (record.lastIndex < stdout.length) {
        const [all, pair, added, deleted, file = ''] = record.exec(stdout) ?? [];
        if (pair !== undefined) layer = pairs.get(pair);
        const item = pair === undefined ? layer?.files.get(file) : undefined;
        if (all === undefined || (pair === undefined ? item === undefined : layer === undefined)) throw strange('git diff-tree');
        if (item) changed.set(changeKey(item), Math.max(Number(added) || 0, Number(deleted) || 0));
      }
    };
    const grep = async (commits: readonly string[]): Promise<void> => {
      const { stdout } = await listAll(git, root, ['grep', '-c', '-I', '-z', '-e', '', ...commits, '--'], { env, okCodes: [0, 1], stdoutEncoding: 'latin1' });
      const record = /([0-9a-f]+):([^\0]+)\0(\d+)\n/y;
      while (record.lastIndex < stdout.length) {
        const [, commit = '', file = '', n] = record.exec(stdout) ?? [];
        const item = roots.get(commit)?.files.get(file);
        if (item === undefined) throw strange('git grep');
        lines.set(lineKey(item), Number(n));
      }
    };
    const commits = [...roots.keys()];
    const chunks = Array.from({ length: Math.ceil(commits.length / GREP_COMMITS) }, (_, i) => commits.slice(i * GREP_COMMITS, (i + 1) * GREP_COMMITS));
    // Chờ cả hai xong rồi mới xoá thư mục tạm, kể cả khi một bên lỗi.
    const ends = await Promise.allSettled([numstat(), (async () => { for (const c of chunks) await grep(c); })()]);
    for (const e of ends) if (e.status === 'rejected') throw e.reason;
  });
  return { changed: (i) => changed.get(changeKey(i)) ?? 0, lines: (i) => lines.get(lineKey(i)) ?? 0 };
}
