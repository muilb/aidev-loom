// Chép binary CLI của SDK vào out/vendor để electron-builder đưa vào app.asar.unpacked (ADR-001).
// Phase 1 chỉ `claude.exe` (quyết định bổ sung của Owner trong ADR-001); Codex vào gói từ Phase 2 (T-06-31, ADR-001 §89).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Bố cục vendor bên trong app (tương đối gốc app); khi đóng gói nằm ở `<resources>/app.asar.unpacked/<đây>`. */
export const VENDOR_REL = path.join('out', 'vendor');
export const CLAUDE_EXE_REL = path.join(VENDOR_REL, 'claude', 'claude.exe');

/** Gói native của Codex cho nền tảng đóng gói (01 §8: NSIS x64) và triple của nó. */
export const CODEX_NATIVE_PKG = '@openai/codex-win32-x64';
export const CODEX_TRIPLE = 'x86_64-pc-windows-msvc';
/** `vendor/<triple>` của gói native chép nguyên vào đây (giữ bố cục `bin/`, `codex-path/`, `codex-resources/`). */
export const CODEX_VENDOR_REL = path.join(VENDOR_REL, 'codex', CODEX_TRIPLE);
/** Khớp `CODEX_EXE_PACKAGED` của engine-host (`codexPathOverride`); provider thêm `<triple>/codex-path` vào PATH. */
export const CODEX_EXE_REL = path.join(CODEX_VENDOR_REL, 'bin', 'codex.exe');
/** Bỏ khi đóng gói (ADR-001): DLL GStreamer cho voice, aidev không dùng. Đường dẫn tương đối `<triple>`, dấu `/`. */
export const CODEX_EXCLUDE: readonly string[] = ['codex-resources/voice'];

/** Gói khai báo `@anthropic-ai/claude-agent-sdk` trong workspace (01 §3: package DUY NHẤT dùng SDK). */
export function providerClaudePackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'providers', 'provider-claude', 'package.json');
}

/** Gói khai báo `@openai/codex-sdk` trong workspace (package DUY NHẤT dùng SDK Codex). */
export function providerCodexPackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'providers', 'provider-codex', 'package.json');
}

/** `claude.exe` trong gói nền tảng tuỳ chọn `…-win32-x64`, đi từ package khai báo SDK (ADR-001: dev resolve). */
export function devClaudeExe(fromPackageJson: string): string {
  const sdkEntry = createRequire(fromPackageJson).resolve('@anthropic-ai/claude-agent-sdk');
  return createRequire(sdkEntry).resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
}

/** `@openai/codex-sdk` chỉ export `import` nên không `require.resolve` được → đi theo symlink pnpm của nó. */
export function codexSdkDir(fromPackageJson: string): string {
  return fs.realpathSync(path.join(path.dirname(fromPackageJson), 'node_modules', '@openai', 'codex-sdk'));
}

/**
 * Thư mục `vendor/<triple>` của gói native Codex, đi từ package khai báo SDK như SDK tự tìm (S1): SDK → `@openai/codex` → gói
 * native.
 */
export function devCodexVendorDir(fromPackageJson: string): string {
  const codexPkg = createRequire(path.join(codexSdkDir(fromPackageJson), 'package.json')).resolve('@openai/codex/package.json');
  const nativePkg = createRequire(codexPkg).resolve(`${CODEX_NATIVE_PKG}/package.json`);
  return path.join(path.dirname(nativePkg), 'vendor', CODEX_TRIPLE);
}

/** File trong `dir` (đệ quy, tương đối, dấu `/`, đã sắp xếp), bỏ mọi thứ nằm dưới một mục của `exclude`. */
export function listVendorFiles(dir: string, exclude: readonly string[] = []): string[] {
  const skip = (rel: string) => exclude.some((e) => rel === e || rel.startsWith(`${e}/`));
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => !skip(f) && fs.statSync(path.join(dir, f)).isFile())
    .sort();
}

/** Hard link nếu cùng ổ (nhanh, không tốn chỗ), không thì chép. */
export function place(src: string, dst: string): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.rmSync(dst, { force: true });
  try {
    fs.linkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
}

export function vendorClaude(repoRoot: string, appRoot: string): { file: string; bytes: number } {
  const src = devClaudeExe(providerClaudePackageJson(repoRoot));
  const dst = path.join(appRoot, CLAUDE_EXE_REL);
  fs.rmSync(path.dirname(dst), { recursive: true, force: true });
  place(src, dst);
  return { file: dst, bytes: fs.statSync(dst).size };
}

/** Chép `vendor/<triple>` của Codex (trừ `CODEX_EXCLUDE`) vào `out/vendor/codex/<triple>` (ADR-001). */
export function vendorCodex(repoRoot: string, appRoot: string, src = devCodexVendorDir(providerCodexPackageJson(repoRoot))): { dir: string; files: string[]; bytes: number } {
  const dir = path.join(appRoot, CODEX_VENDOR_REL);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  const files = listVendorFiles(src, CODEX_EXCLUDE);
  let bytes = 0;
  for (const f of files) {
    const dst = path.join(dir, ...f.split('/'));
    place(path.join(src, ...f.split('/')), dst);
    bytes += fs.statSync(dst).size;
  }
  return { dir, files, bytes };
}
