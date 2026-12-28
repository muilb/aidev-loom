// Sửa thẳng kho object của repo trong test: object rời, pack.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const raw = (dir: string, args: string[], input?: Buffer): Buffer => execFileSync('git', args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], ...(input ? { input } : {}) });
export const store = (dir: string): string => path.join(path.resolve(dir, raw(dir, ['rev-parse', '--git-common-dir']).toString().trim()), 'objects');
export const looseFile = (objects: string, oid: string): string => path.join(objects, oid.slice(0, 2), oid.slice(2));

/** Xoá object rời; git để file đó chỉ đọc, Windows không xoá được file chỉ đọc. */
export function dropLoose(objects: string, oid: string): void {
  const file = looseFile(objects, oid);
  if (fs.existsSync(file)) fs.chmodSync(file, 0o644);
  fs.rmSync(file, { force: true });
}
/** Ghi `body` thành object rời mang tên `oid`, không kiểm mã băm. */
export function putLoose(objects: string, oid: string, type: string, body: Buffer): void {
  const file = looseFile(objects, oid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  dropLoose(objects, oid);
  fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body])));
}
/** Bung mọi pack thành object rời. */
export function unpack(dir: string, objects: string): void {
  const packs = path.join(objects, 'pack');
  for (const name of fs.readdirSync(packs).filter((n) => n.endsWith('.pack'))) {
    const data = fs.readFileSync(path.join(packs, name));
    for (const ext of ['.pack', '.idx', '.rev']) fs.rmSync(path.join(packs, name.replace(/\.pack$/, ext)), { force: true });
    raw(dir, ['unpack-objects', '-q'], data);
  }
}
/** Đóng riêng `oid` vào một pack có mtime `time`, bỏ bản rời. */
export function packOne(dir: string, objects: string, oid: string, time: Date): void {
  const name = raw(dir, ['pack-objects', '-q', path.join(objects, 'pack', `pack-${time.getTime()}`)], Buffer.from(`${oid}\n`)).toString().trim();
  fs.rmSync(looseFile(objects, oid));
  for (const ext of ['pack', 'idx']) fs.utimesSync(path.join(objects, 'pack', `pack-${time.getTime()}-${name}.${ext}`), time, time);
}
