// Cổng kích thước (03 §5) + chỉ số sức khỏe (03 §6).
// - LOC `kernel` (không tính test) ≤ 6 000 cho Phase 1 (01 §3.2, ADR-012; Phase 2 phải tách package trước).
// - Bundle renderer (JS + CSS trong `apps/ui/dist`) ≤ 1 MB (01 §3.2). Khi `apps/ui` có `vite.config.ts`,
//   cổng tự chạy `vite build` trước khi đo (T-16-03) để CI luôn đo bản mới; `--no-build` đo bản đã có.
// Giới hạn từng file / hàm / step / component do ESLint `max-lines` ép.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countLines, isTestFile, walk } from './lib/files.ts';

export const UI_DIR = 'apps/ui';

export const KERNEL_LOC_BUDGET = 6000; // ADR-012: chỉ cho Phase 1
export const RENDERER_BUNDLE_BUDGET = 1024 * 1024;
const CODE = /\.(ts|tsx)$/;

export interface SizeReport {
  kernelLoc: number;
  largestFile: { file: string; lines: number } | null;
  adrCount: number;
  rendererBundleBytes: number | null;
  errors: string[];
}

export function measure(root: string): SizeReport {
  const errors: string[] = [];
  const code = walk(root, 'packages').concat(walk(root, 'apps')).filter((f) => CODE.test(f) && !isTestFile(f));
  let kernelLoc = 0;
  let largestFile: SizeReport['largestFile'] = null;
  for (const f of code) {
    const lines = countLines(fs.readFileSync(path.join(root, f), 'utf8'));
    if (f.startsWith('packages/kernel/src/')) kernelLoc += lines;
    if (!largestFile || lines > largestFile.lines) largestFile = { file: f, lines };
  }
  if (kernelLoc > KERNEL_LOC_BUDGET) errors.push(`LOC kernel ${kernelLoc} > ${KERNEL_LOC_BUDGET} (01 §3.2, ADR-012 — tách package trước khi nâng tiếp)`);

  const adrCount = walk(root, 'docs/adr').filter((f) => /\/ADR-\d{3}[^/]*\.md$/.test(f)).length;

  let rendererBundleBytes: number | null = null;
  const dist = path.join(root, UI_DIR, 'dist');
  if (fs.existsSync(dist)) {
    rendererBundleBytes = walk(root, `${UI_DIR}/dist`)
      .filter((f) => /\.(js|css)$/.test(f))
      .reduce((s, f) => s + fs.statSync(path.join(root, f)).size, 0);
    if (rendererBundleBytes > RENDERER_BUNDLE_BUDGET) {
      errors.push(`Bundle renderer ${rendererBundleBytes} B > ${RENDERER_BUNDLE_BUDGET} B`);
    }
  }
  return { kernelLoc, largestFile, adrCount, rendererBundleBytes, errors };
}

/** Renderer dùng Vite? (có `apps/ui/vite.config.ts`) */
export function hasRendererBuild(root: string): boolean {
  return fs.existsSync(path.join(root, UI_DIR, 'vite.config.ts'));
}

/** Chạy `vite build` của `apps/ui` bằng chính Node đang chạy (không cần shell / pnpm.cmd trên Windows). */
export function buildRenderer(root: string): void {
  const uiDir = path.join(root, UI_DIR);
  const req = createRequire(path.join(uiDir, 'package.json'));
  const pkgJson = req.resolve('vite/package.json');
  const bin = (JSON.parse(fs.readFileSync(pkgJson, 'utf8')) as { bin: Record<string, string> }).bin['vite'];
  if (!bin) throw new Error('vite/package.json không có bin "vite"');
  execFileSync(process.execPath, [path.join(path.dirname(pkgJson), bin), 'build', '--logLevel', 'warn'], {
    cwd: uiDir,
    stdio: 'inherit',
  });
}

function main(): void {
  const root = process.cwd();
  const build = hasRendererBuild(root) && !process.argv.includes('--no-build');
  if (build) {
    try {
      buildRenderer(root);
    } catch (e) {
      console.error(`✘ vite build apps/ui thất bại: ${(e as Error).message}`);
      process.exit(1);
    }
  }
  const r = measure(root);
  if (build && r.rendererBundleBytes === null) r.errors.push('vite build xong nhưng không thấy apps/ui/dist');
  console.log('Chỉ số sức khỏe (03 §6):');
  console.log(`  LOC kernel: ${r.kernelLoc} / ${KERNEL_LOC_BUDGET}`);
  console.log(`  File lớn nhất: ${r.largestFile ? `${r.largestFile.file} (${r.largestFile.lines} dòng)` : '—'}`);
  console.log(`  Số ADR: ${r.adrCount}`);
  console.log(`  Bundle renderer: ${r.rendererBundleBytes === null ? 'chưa build' : `${r.rendererBundleBytes} B`}`);
  if (r.errors.length) {
    for (const e of r.errors) console.error(`✘ ${e}`);
    process.exit(1);
  }
  console.log('✔ size-check xanh');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
