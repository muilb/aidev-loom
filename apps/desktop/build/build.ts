// Bundle apps/desktop → out/, build apps/ui (Vite) → out/renderer, chép better-sqlite3 (ADR-005) và koffi (ADR-006, T-16-37) vào
// out/node_modules, và với --vendor chép claude.exe + vendor Codex (T-06-31) vào out/vendor (ADR-001).
// `node build/build.ts [--e2e] [--vendor] [--maps]` — --e2e bật hằng số `__AIDEV_E2E__` (README Phase 1 §8 Q6);
// --maps ghi source map vào release/maps (ngoài out/, không vào bản cài) để tra stack trace đã rút gọn.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { DESKTOP_ROOT, OUT_DIR, TARGETS, bundleOptions } from './bundle.ts';
import { stageBetterSqlite, stageKoffi } from './native.ts';
import { buildUi, stageRenderer } from './renderer.ts';
import { vendorClaude, vendorCodex } from './vendor.ts';

const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..', '..');
const e2e = process.argv.includes('--e2e');

const t0 = performance.now();
fs.rmSync(OUT_DIR, { recursive: true, force: true });
await Promise.all(TARGETS.map((t) => build(bundleOptions(t, { e2e }))));
if (process.argv.includes('--maps')) {
  const dir = path.join(DESKTOP_ROOT, 'release', 'maps');
  await Promise.all(TARGETS.map(async (t) => {
    const o = bundleOptions(t, { e2e });
    const outfile = path.join(dir, path.basename(o.outfile ?? t));
    await build({ ...o, outfile, sourcemap: 'external' });
    fs.rmSync(outfile); // giống hệt bản trong out/; để lại thì `pnpm deps` quét phải
  }));
  console.log(`source map: ${path.relative(DESKTOP_ROOT, dir)}`);
}
const renderer = stageRenderer(buildUi(REPO_ROOT), path.join(OUT_DIR, 'renderer'));
const native = stageBetterSqlite(REPO_ROOT, DESKTOP_ROOT);
const koffi = stageKoffi(REPO_ROOT, DESKTOP_ROOT, process.argv.includes('--vendor'));
console.log(`bundle ${e2e ? 'E2E' : 'phát hành'} xong trong ${Math.round(performance.now() - t0)} ms; renderer (apps/ui): ${renderer.files.length} file; better-sqlite3: ${native.files.length} mục; koffi: ${koffi.files.length} mục`);

if (process.argv.includes('--vendor')) {
  const v = vendorClaude(REPO_ROOT, DESKTOP_ROOT);
  console.log(`vendor: ${path.relative(DESKTOP_ROOT, v.file)} ${(v.bytes / 1024 / 1024).toFixed(1)} MB`);
  const c = vendorCodex(REPO_ROOT, DESKTOP_ROOT);
  console.log(`vendor: ${path.relative(DESKTOP_ROOT, c.dir)} ${c.files.length} file, ${(c.bytes / 1024 / 1024).toFixed(1)} MB`);
}
