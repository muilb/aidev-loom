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
