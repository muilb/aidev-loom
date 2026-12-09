// Tìm binary CLI của hai SDK: dev (node_modules của pnpm) vs bản đóng gói (app.asar.unpacked).
// Engine được bundle bằng esbuild nên `import.meta.url` của SDK trỏ vào bundle → cơ chế tự tìm của SDK
// (createRequire(import.meta.url)) KHÔNG dùng được; luôn truyền `pathToClaudeCodeExecutable` / `codexPathOverride`.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const CODEX_TRIPLE = 'x86_64-pc-windows-msvc';

/** Vị trí thư mục vendor bên trong app (đường dẫn tương đối gốc app). build.ts chép binary vào đây. */
export const VENDOR_REL = path.join('out', 'vendor');

export interface BinaryPaths {
  claudeExe: string;
  codexExe: string;
  /** Thư mục phải đứng đầu PATH của codex (rg.exe). SDK chỉ tự thêm khi KHÔNG dùng `codexPathOverride`. */
  codexPathDirs: string[];
}

export interface ResolveInput {
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
}

/** Bố cục vendor (giống nhau trong out/ khi dev-build và trong app.asar.unpacked khi đóng gói). */
export function vendorLayout(vendorDir: string): BinaryPaths {
  const codexRoot = path.join(vendorDir, 'codex', CODEX_TRIPLE);
  return {
    claudeExe: path.join(vendorDir, 'claude', 'claude.exe'),
    codexExe: path.join(codexRoot, 'bin', 'codex.exe'),
    codexPathDirs: [path.join(codexRoot, 'codex-path')],
  };
}

/** Packaged: `<resources>/app.asar.unpacked/out/vendor`. File trong asarUnpack nằm ở đó, spawn được trực tiếp. */
export function packagedVendorDir(resourcesPath: string): string {
  return path.join(resourcesPath, 'app.asar.unpacked', VENDOR_REL);
}

/** Thư mục gói nền tảng của Claude (`claude.exe`) trong node_modules, đi từ package có khai báo SDK. */
export function devClaudeExe(fromPackageJson: string): string {
  const req = createRequire(fromPackageJson);
  const sdkEntry = req.resolve('@anthropic-ai/claude-agent-sdk');
  return createRequire(sdkEntry).resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
}

/** Codex: codex-sdk → @openai/codex → @openai/codex-win32-x64/vendor/<triple> (giống findCodexPath của SDK). */
export function devCodexRoot(fromDir: string): string {
  // `@openai/codex-sdk` chỉ có exports điều kiện "import" → không require.resolve được; đi qua realpath thư mục.
  const sdkDir = fs.realpathSync(path.join(fromDir, 'node_modules', '@openai', 'codex-sdk'));
  const codexPkg = createRequire(path.join(sdkDir, 'package.json')).resolve('@openai/codex/package.json');
  const platformPkg = createRequire(codexPkg).resolve('@openai/codex-win32-x64/package.json');
  return path.join(path.dirname(platformPkg), 'vendor', CODEX_TRIPLE);
}

export function resolveBinaries(input: ResolveInput): BinaryPaths {
  if (input.isPackaged) return vendorLayout(packagedVendorDir(input.resourcesPath));
  const codexRoot = devCodexRoot(input.appPath);
  return {
    claudeExe: devClaudeExe(path.join(input.appPath, 'package.json')),
    codexExe: path.join(codexRoot, 'bin', 'codex.exe'),
    codexPathDirs: [path.join(codexRoot, 'codex-path')],
  };
}

/** PATH cho tiến trình con, có các thư mục bổ sung ở đầu (Windows: key có thể là `Path`). */
export function envWithPath(base: NodeJS.ProcessEnv, extraDirs: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined) env[k] = v;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env[key] = [...extraDirs, env[key] ?? ''].filter(Boolean).join(path.delimiter);
  return env;
}
