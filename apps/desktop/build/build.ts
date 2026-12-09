// Bundle apps/desktop → out/ (và với --vendor chép claude.exe vào out/vendor).
// `node build/build.ts [--e2e] [--vendor]` — --e2e bật hằng số `__AIDEV_E2E__` (README Phase 1 §8 Q6).
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { DESKTOP_ROOT, OUT_DIR, TARGETS, bundleOptions } from './bundle.ts';
import { vendorClaude } from './vendor.ts';

const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..', '..');
const e2e = process.argv.includes('--e2e');

const t0 = performance.now();
fs.rmSync(OUT_DIR, { recursive: true, force: true });
await Promise.all(TARGETS.map((t) => build(bundleOptions(t, { e2e }))));
fs.cpSync(path.join(DESKTOP_ROOT, 'static', 'renderer'), path.join(OUT_DIR, 'renderer'), { recursive: true });
console.log(`bundle ${e2e ? 'E2E' : 'phát hành'} xong trong ${Math.round(performance.now() - t0)} ms`);

if (process.argv.includes('--vendor')) {
  const v = vendorClaude(REPO_ROOT, DESKTOP_ROOT);
  console.log(`vendor: ${path.relative(DESKTOP_ROOT, v.file)} ${(v.bytes / 1024 / 1024).toFixed(1)} MB`);
}
