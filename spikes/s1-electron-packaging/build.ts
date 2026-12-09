// Bundle spike S1 bằng esbuild → out/, và (với --vendor) chép binary CLI của hai SDK vào out/vendor
// để electron-builder đưa vào app.asar.unpacked. Chạy: `node build.ts [--vendor]`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { BuildOptions } from 'esbuild';
import { CODEX_TRIPLE, VENDOR_REL, devClaudeExe, devCodexRoot } from './src/binaries.ts';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'out');
/** Bỏ phần "voice" của Codex (~20 MB DLL GStreamer) — không dùng trong aidev. */
const CODEX_SKIP = [path.join('codex-resources', 'voice')];

const common: BuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
};

async function bundle(): Promise<void> {
  const t0 = performance.now();
  await Promise.all([
    build({ ...common, entryPoints: [path.join(ROOT, 'src/main.ts')], outfile: path.join(OUT, 'main.cjs'), format: 'cjs' }),
    build({ ...common, entryPoints: [path.join(ROOT, 'src/preload.ts')], outfile: path.join(OUT, 'preload.cjs'), format: 'cjs' }),
    build({
      ...common,
      entryPoints: [path.join(ROOT, 'src/engine.ts')],
      outfile: path.join(OUT, 'engine.mjs'),
      format: 'esm',
      // Phòng khi dependency CJS trong bundle gọi require() động.
      banner: { js: "import { createRequire as __aidevCreateRequire } from 'node:module'; const require = __aidevCreateRequire(import.meta.url);" },
    }),
    build({
      ...common,
      platform: 'browser',
      target: 'chrome140',
      entryPoints: [path.join(ROOT, 'src/renderer.ts')],
      outfile: path.join(OUT, 'renderer.js'),
      format: 'iife',
    }),
  ]);
  fs.copyFileSync(path.join(ROOT, 'src/index.html'), path.join(OUT, 'index.html'));
  console.log(`bundle xong trong ${Math.round(performance.now() - t0)} ms`);
}

/** Hard link nếu cùng ổ (nhanh, không tốn chỗ), không thì chép. */
function place(src: string, dst: string): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.rmSync(dst, { force: true });
  try {
    fs.linkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
}

function placeTree(srcDir: string, dstDir: string, skip: string[]): number {
  let bytes = 0;
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true, recursive: true })) {
    if (!ent.isFile()) continue;
    const abs = path.join(ent.parentPath, ent.name);
    const rel = path.relative(srcDir, abs);
    if (skip.some((s) => rel.startsWith(s))) continue;
    place(abs, path.join(dstDir, rel));
    bytes += fs.statSync(abs).size;
  }
  return bytes;
}

function vendor(): void {
  const dir = path.join(ROOT, VENDOR_REL);
  fs.rmSync(dir, { recursive: true, force: true });
  const claude = devClaudeExe(path.join(ROOT, 'package.json'));
  place(claude, path.join(dir, 'claude', 'claude.exe'));
  const codexBytes = placeTree(devCodexRoot(ROOT), path.join(dir, 'codex', CODEX_TRIPLE), CODEX_SKIP);
  const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;
  console.log(`vendor: claude.exe ${mb(fs.statSync(claude).size)}, codex/${CODEX_TRIPLE} ${mb(codexBytes)}`);
}

fs.rmSync(OUT, { recursive: true, force: true });
await bundle();
if (process.argv.includes('--vendor')) vendor();
