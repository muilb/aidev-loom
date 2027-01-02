// Thư mục `licenses/` của bản cài (T-16-59): thư viện trong bundle (main, preload, engine, giao diện), gói chép riêng, Electron và
// Chromium. electron-builder chép `out/licenses` sang `<resources>/licenses`; giấy phép của Electron và Chromium do after-pack.ts dời vào.
import fs from 'node:fs';
import path from 'node:path';
import { type DesktopPlatform, WINDOWS } from '@aidev/engine-host/platform';
import { bundledPackages, copyLicenses, type LicenseSource } from '../../../scripts/lib/licenses.ts';
import { OUT_DIR } from './bundle.ts';
import { betterSqliteDir, koffiDir, storePackageJson } from './native.ts';
import { CODEX_VENDOR_REL, codexSdkDir, devClaudeExe, providerClaudePackageJson, providerCodexPackageJson } from './vendor.ts';

export const LICENSES_DIR = path.join(OUT_DIR, 'licenses');
/** File electron-builder để cạnh `aidev.exe` → tên trong `licenses/`. */
export const RUNTIME_LICENSES = { 'LICENSE.electron.txt': 'electron.txt', 'LICENSES.chromium.html': 'chromium.html' } as const;

/**
 * `rg` và `bwrap` (chỉ bản Linux) đi trong gói native của Codex mà không kèm giấy phép: bản nguyên văn để ở `build/licenses/`, tên theo
 * `codexToolLicenses` của bảng nền tảng. Codex đổi phiên bản của chúng thì xem lại file này; Codex ra khỏi bộ cài thì bỏ.
 */
export const RIPGREP_LICENSE = 'ripgrep.txt';
export const RIPGREP_EXE_REL = path.join(CODEX_VENDOR_REL, 'codex-path', 'rg.exe');

/** Thư viện khai giấy phép trong package.json nhưng không kèm file → gói cùng tác giả có file. */
const SIBLINGS = { 'react-remove-scroll-bar': 'react-remove-scroll' } as const;

/** Gói không nằm trong bundle mà được chép riêng (native.ts, vendor.ts). `vendor`: bản đóng gói, có thêm Claude và Codex. */
function stagedPackages(repoRoot: string, vendor: boolean, platform: DesktopPlatform): LicenseSource[] {
  const native = [{ dir: betterSqliteDir(storePackageJson(repoRoot)) }, { dir: koffiDir(repoRoot) }];
  if (!vendor) return native;
  return [
    ...native,
    { dir: path.dirname(devClaudeExe(providerClaudePackageJson(repoRoot), platform)) },
    // Gói `@openai/codex` không kèm file giấy phép; SDK cùng kho mã nguồn, cùng giấy phép Apache-2.0 thì có.
    { dir: codexSdkDir(providerCodexPackageJson(repoRoot)), name: '@openai/codex' },
  ];
}

/** `inputs`: file mà esbuild và Vite đã đọc. Thư viện nào thiếu giấy phép thì dừng build. */
export function stageLicenses(repoRoot: string, inputs: readonly string[], vendor: boolean, platform: DesktopPlatform = WINDOWS): string[] {
  const files = copyLicenses([...bundledPackages(inputs, repoRoot), ...stagedPackages(repoRoot, vendor, platform)], LICENSES_DIR, SIBLINGS);
  if (!vendor) return files;
  const tools = Object.values(platform.codexToolLicenses);
  for (const f of tools) fs.copyFileSync(path.join(import.meta.dirname, 'licenses', f), path.join(LICENSES_DIR, f));
  return [...files, ...tools].sort();
}

/** Dời giấy phép của Electron và Chromium vào `<resources>/licenses`, để người dùng thấy đủ ở một chỗ. */
export function moveRuntimeLicenses(appOutDir: string): void {
  for (const [from, to] of Object.entries(RUNTIME_LICENSES)) fs.renameSync(path.join(appOutDir, from), path.join(appOutDir, 'resources', 'licenses', to));
}
