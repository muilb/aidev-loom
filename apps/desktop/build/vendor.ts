// Chép binary CLI của SDK vào out/vendor để electron-builder đưa vào app.asar.unpacked (ADR-001).
// Tên file và chỗ để theo hệ ở bảng `@aidev/engine-host/platform` (T-16-81); hằng số ở đây là của gói Windows.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { claudeExePath, codexExePath, codexVendorPath, type DesktopPlatform, WINDOWS } from '@aidev/engine-host/platform';

/** Bố cục vendor bên trong app (tương đối gốc app); khi đóng gói nằm ở `<resources>/app.asar.unpacked/<đây>`. */
export const CLAUDE_EXE_REL = path.join(...claudeExePath(WINDOWS));
export const CODEX_VENDOR_REL = path.join(...codexVendorPath(WINDOWS));
export const CODEX_EXE_REL = path.join(...codexExePath(WINDOWS));
/** Bỏ khi đóng gói (ADR-001): thư viện GStreamer cho voice, aidev không dùng. Đường dẫn tương đối `<triple>`, dấu `/`. */
export const CODEX_EXCLUDE: readonly string[] = ['codex-resources/voice'];

/** Gói khai báo `@anthropic-ai/claude-agent-sdk` trong workspace (01 §3: package DUY NHẤT dùng SDK). */
export function providerClaudePackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'providers', 'provider-claude', 'package.json');
}

/** Gói khai báo `@openai/codex-sdk` trong workspace (package DUY NHẤT dùng SDK Codex). */
export function providerCodexPackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'providers', 'provider-codex', 'package.json');
}

/** File chạy của Claude trong gói nền tảng tuỳ chọn `…-<id>`, đi từ package khai báo SDK (ADR-001: dev resolve). */
export function devClaudeExe(fromPackageJson: string, platform: DesktopPlatform = WINDOWS): string {
  const sdkEntry = createRequire(fromPackageJson).resolve('@anthropic-ai/claude-agent-sdk');
  return createRequire(sdkEntry).resolve(`@anthropic-ai/claude-agent-sdk-${platform.id}/${platform.claudeExe}`);
}

/** `@openai/codex-sdk` chỉ export `import` nên không `require.resolve` được → đi theo symlink pnpm của nó. */
export function codexSdkDir(fromPackageJson: string): string {
  return fs.realpathSync(path.join(path.dirname(fromPackageJson), 'node_modules', '@openai', 'codex-sdk'));
}

/**
 * Thư mục `vendor/<triple>` của gói native Codex, đi từ package khai báo SDK như SDK tự tìm (S1): SDK → `@openai/codex` → gói
 * native.
 */
export function devCodexVendorDir(fromPackageJson: string, platform: DesktopPlatform = WINDOWS): string {
  const codexPkg = createRequire(path.join(codexSdkDir(fromPackageJson), 'package.json')).resolve('@openai/codex/package.json');
  const nativePkg = createRequire(codexPkg).resolve(`@openai/codex-${platform.id}/package.json`);
  return path.join(path.dirname(nativePkg), 'vendor', platform.codexTriple);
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

export function vendorClaude(repoRoot: string, appRoot: string, platform: DesktopPlatform = WINDOWS): { file: string; bytes: number } {
  const src = devClaudeExe(providerClaudePackageJson(repoRoot), platform);
  const dst = path.join(appRoot, ...claudeExePath(platform));
  fs.rmSync(path.dirname(dst), { recursive: true, force: true });
  place(src, dst);
  return { file: dst, bytes: fs.statSync(dst).size };
}

/** Chép `vendor/<triple>` của Codex (trừ `CODEX_EXCLUDE`) vào `out/vendor/codex/<triple>` (ADR-001). */
export function vendorCodex(
  repoRoot: string,
  appRoot: string,
  src?: string,
  platform: DesktopPlatform = WINDOWS,
): { dir: string; files: string[]; bytes: number } {
  const from = src ?? devCodexVendorDir(providerCodexPackageJson(repoRoot), platform);
  const dir = path.join(appRoot, ...codexVendorPath(platform));
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  const files = listVendorFiles(from, CODEX_EXCLUDE);
  let bytes = 0;
  for (const f of files) {
    const dst = path.join(dir, ...f.split('/'));
    place(path.join(from, ...f.split('/')), dst);
    bytes += fs.statSync(dst).size;
  }
  return { dir, files, bytes };
}
