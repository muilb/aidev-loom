// Bundle apps/desktop → out/, build apps/ui (Vite) → out/renderer, chép better-sqlite3 (ADR-005) và koffi (ADR-006, T-16-37) vào
// out/node_modules, và với --vendor chép file chạy của Claude + vendor Codex (T-06-31) vào out/vendor (ADR-001).
// Giấy phép của các thư viện vào out/licenses (T-16-59).
// `node build/build.ts [--e2e] [--vendor] [--target linux-x64]` — không ghi --target là gói Windows; --e2e bật hằng số `__AIDEV_E2E__` (README Phase 1 §8 Q6).
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { DESKTOP_ROOT, OUT_DIR, TARGETS, bundleOptions } from './bundle.ts';
import { stageLicenses } from './licenses.ts';
import { stageBetterSqlite, stageKoffi } from './native.ts';
import { buildUi, stageRenderer } from './renderer.ts';
import { targetFromArgs } from './target.ts';
import { vendorClaude, vendorCodex } from './vendor.ts';

const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..', '..');
const e2e = process.argv.includes('--e2e');
const platform = targetFromArgs(process.argv);

const t0 = performance.now();
fs.rmSync(OUT_DIR, { recursive: true, force: true });
const bundles = await Promise.all(TARGETS.map((t) => build({ ...bundleOptions(t, { e2e }), absWorkingDir: REPO_ROOT, metafile: true })));
const ui = await buildUi(REPO_ROOT);
const renderer = stageRenderer(ui.dist, path.join(OUT_DIR, 'renderer'));
const native = stageBetterSqlite(REPO_ROOT, DESKTOP_ROOT, platform);
const koffi = stageKoffi(REPO_ROOT, DESKTOP_ROOT, process.argv.includes('--vendor'), platform);
const licenses = stageLicenses(REPO_ROOT, [...bundles.flatMap((b) => Object.keys(b.metafile.inputs)), ...ui.inputs], process.argv.includes('--vendor'), platform);
console.log(`bundle ${e2e ? 'E2E' : 'phát hành'} xong trong ${Math.round(performance.now() - t0)} ms; renderer (apps/ui): ${renderer.files.length} file; better-sqlite3: ${native.files.length} mục; koffi: ${koffi.files.length} mục; giấy phép: ${licenses.length} thư viện`);

if (process.argv.includes('--vendor')) {
  const v = vendorClaude(REPO_ROOT, DESKTOP_ROOT, platform);
  console.log(`vendor: ${path.relative(DESKTOP_ROOT, v.file)} ${(v.bytes / 1024 / 1024).toFixed(1)} MB`);
  const c = vendorCodex(REPO_ROOT, DESKTOP_ROOT, undefined, platform);
  console.log(`vendor: ${path.relative(DESKTOP_ROOT, c.dir)} ${c.files.length} file, ${(c.bytes / 1024 / 1024).toFixed(1)} MB`);
}
