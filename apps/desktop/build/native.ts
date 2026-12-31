// better-sqlite3 cho engine trong app (ADR-005): 13.x có prebuild N-API — một file `.node` chạy được ở Node lẫn
// Electron, KHÔNG rebuild. Bundle engine để `better-sqlite3` là external; build chép phần cần của gói vào
// out/node_modules (cạnh out/engine.mjs) — package.json, LICENSE, lib/, prebuilds/<nền tảng>.node — bỏ deps/ src/
// (gói đầy đủ ~27 MB). electron-builder đưa `.node` ra app.asar.unpacked (asarUnpack `**/*.node`).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { place } from './vendor.ts';

export const NATIVE_MODULES_REL = path.join('out', 'node_modules');
export const BETTER_SQLITE_REL = path.join(NATIVE_MODULES_REL, 'better-sqlite3');
/** Nền tảng đóng gói (01 §8: NSIS x64). */
export const PACKAGE_PLATFORM = 'win32-x64';

/** Gói DUY NHẤT import better-sqlite3 (dependency-cruiser `only-store-imports-better-sqlite3`) — lấy đúng bản của nó. */
export function storePackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'adapters', 'store', 'package.json');
}

export function betterSqliteDir(fromPackageJson: string): string {
  return path.dirname(createRequire(fromPackageJson).resolve('better-sqlite3/package.json'));
}

/** Prebuild cần chép: nền tảng đóng gói + nền tảng đang chạy (để `pnpm start` chạy được trên máy dev). */
export function prebuildTargets(platform: string = process.platform, arch: string = process.arch): string[] {
  return [...new Set([PACKAGE_PLATFORM, `${platform}-${arch}`])];
}

export function stageBetterSqlite(repoRoot: string, appRoot: string): { dir: string; files: string[] } {
  const src = betterSqliteDir(storePackageJson(repoRoot));
  const dst = path.join(appRoot, BETTER_SQLITE_REL);
  fs.rmSync(path.join(appRoot, NATIVE_MODULES_REL), { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  fs.copyFileSync(path.join(src, 'package.json'), path.join(dst, 'package.json'));
  fs.copyFileSync(path.join(src, 'LICENSE'), path.join(dst, 'LICENSE'));
  fs.cpSync(path.join(src, 'lib'), path.join(dst, 'lib'), { recursive: true });
  for (const target of prebuildTargets()) {
    const file = path.join(src, 'prebuilds', `${target}.node`);
    if (fs.existsSync(file)) place(file, path.join(dst, 'prebuilds', `${target}.node`));
    else if (target === PACKAGE_PLATFORM) throw new Error(`better-sqlite3 thiếu prebuild ${target}`);
  }
  const files = fs.readdirSync(dst, { recursive: true, encoding: 'utf8' }).map((f) => f.split(path.sep).join('/'));
  return { dir: dst, files: files.sort() };
}

export const KOFFI_REL = path.join(NATIVE_MODULES_REL, 'koffi');

/** Gói DUY NHẤT dùng koffi (`job-object.ts`) — lấy đúng bản của nó. */
export function processAdapterPackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'adapters', 'process', 'package.json');
}

/** `koffi` có `exports` không gồm package.json → đi theo symlink pnpm của gói adapters/process. */
export function koffiDir(repoRoot: string): string {
  return fs.realpathSync(path.join(path.dirname(processAdapterPackageJson(repoRoot)), 'node_modules', 'koffi'));
}

/** JS cần để nạp koffi (bỏ doc/, vendor/, lib/ và mã C++): `*.js`, `*.cjs`, package.json, giấy phép. */
const KOFFI_FILE = /(^|\/)(package\.json|LICENSE\.txt)$|\.c?js$/;
const KOFFI_SKIP = /^(doc|vendor|lib)\//;

function copyMatching(src: string, dst: string, keep: (rel: string) => boolean): string[] {
  const files = (fs.readdirSync(src, { recursive: true, encoding: 'utf8' }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => keep(f) && fs.statSync(path.join(src, f)).isFile());
  for (const f of files) place(path.join(src, f), path.join(dst, f));
  return files;
}

/**
 * Chép koffi vào `out/node_modules` (sau `stageBetterSqlite`, vì hàm đó xoá thư mục). `strict` (build đóng gói `--vendor`):
 * thiếu prebuild win32-x64 thì báo lỗi thay vì ra bản cài không có Job Object.
 */
export function stageKoffi(repoRoot: string, appRoot: string, strict: boolean): { dir: string; files: string[] } {
  const src = koffiDir(repoRoot);
  const dst = path.join(appRoot, KOFFI_REL);
  fs.rmSync(dst, { recursive: true, force: true });
  const files = copyMatching(src, dst, (f) => KOFFI_FILE.test(f) && !KOFFI_SKIP.test(f));
  const req = createRequire(path.join(src, 'package.json'));
  for (const target of prebuildTargets()) {
    const name = `@koromix/koffi-${target}`;
    let pkg: string;
    try {
      pkg = path.dirname(req.resolve(`${name}/package.json`));
    } catch {
      if (strict && target === PACKAGE_PLATFORM) throw new Error(`koffi thiếu prebuild ${name}`);
      continue;
    }
    for (const f of copyMatching(pkg, path.join(appRoot, NATIVE_MODULES_REL, name), (r) => r !== 'README.md')) files.push(`../${name}/${f}`);
  }
  return { dir: dst, files: files.sort() };
}
