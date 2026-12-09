// Cổng kích thước (03 §5) + chỉ số sức khỏe (03 §6).
// - LOC `kernel` (không tính test) ≤ 4 000 (01 §3.2; vượt phải có ADR).
// - Bundle renderer ≤ 1 MB (chỉ kiểm khi đã build `apps/ui/dist`).
// Giới hạn từng file / hàm / step / component do ESLint `max-lines` ép.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countLines, isTestFile, walk } from './lib/files.ts';

export const KERNEL_LOC_BUDGET = 4000;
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
  if (kernelLoc > KERNEL_LOC_BUDGET) errors.push(`LOC kernel ${kernelLoc} > ${KERNEL_LOC_BUDGET} (01 §3.2 — cần ADR)`);

  const adrCount = walk(root, 'docs/adr').filter((f) => /\/ADR-\d{3}[^/]*\.md$/.test(f)).length;

  let rendererBundleBytes: number | null = null;
  const dist = path.join(root, 'apps/ui/dist');
  if (fs.existsSync(dist)) {
    rendererBundleBytes = walk(root, 'apps/ui/dist')
      .filter((f) => /\.(js|css)$/.test(f))
      .reduce((s, f) => s + fs.statSync(path.join(root, f)).size, 0);
    if (rendererBundleBytes > RENDERER_BUNDLE_BUDGET) {
      errors.push(`Bundle renderer ${rendererBundleBytes} B > ${RENDERER_BUNDLE_BUDGET} B`);
    }
  }
  return { kernelLoc, largestFile, adrCount, rendererBundleBytes, errors };
}

function main(): void {
  const root = process.cwd();
  const r = measure(root);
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
