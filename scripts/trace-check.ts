// scripts/trace-check — 03 §2.
// - Mọi AC của feature `approved` và mọi INV trong 02 §15 phải có ≥ 1 test có tên chứa ID.
// - Mọi ID trong tên test phải trỏ tới AC / INV tồn tại.
// Mặc định: FAIL khi test trỏ tới ID không tồn tại; chỉ BÁO AC/INV thiếu test (code feature chưa xong).
// Bật `--strict` để fail cả khi thiếu test (lộ trình bật: kế hoạch Phase 1).
// Nguồn spec: `--spec-dir <dir>` | env AIDEV_SPEC_DIR | `docs/v2` (spec nằm trong repo từ 2026-12-09). Không tìm thấy → FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue, isTestFile, walk } from './lib/files.ts';

export interface SpecIds {
  approvedAcs: Set<string>;
  allAcs: Set<string>;
  invs: Set<string>;
}

// Cho phép chú thích trong ngoặc sau ID, ví dụ `- AC-06-13 (INV-13): …`, `- AC-01-09 (NFR-02): …`.
const AC_DEF = /^\s*[-*]\s*\**(AC-\d{2}-\d{2})\**(?:\s*\([^)\n]*\))?\s*:/gm;
const STATUS = /^Trạng thái:\s*([a-z_]+)/m;
const INV_DEF = /^\|\s*(INV-\d{2})\s*\|/gm;

export function parseFeatureSpec(text: string): { status: string; acs: string[] } {
  const status = STATUS.exec(text)?.[1] ?? 'draft';
  return { status, acs: [...text.matchAll(AC_DEF)].map((m) => m[1] as string) };
}

export function parseInvs(frameworkSpec: string): string[] {
  return [...frameworkSpec.matchAll(INV_DEF)].map((m) => m[1] as string);
}

export function loadSpec(specDir: string): SpecIds {
  const ids: SpecIds = { approvedAcs: new Set(), allAcs: new Set(), invs: new Set() };
  for (const f of walk(specDir, 'features').filter((x) => x.endsWith('/spec.md'))) {
    const { status, acs } = parseFeatureSpec(fs.readFileSync(path.join(specDir, f), 'utf8'));
    for (const a of acs) {
      ids.allAcs.add(a);
      if (['approved', 'in_progress', 'done'].includes(status)) ids.approvedAcs.add(a);
    }
  }
  const fw = path.join(specDir, '02-framework-spec.md');
  if (fs.existsSync(fw)) for (const i of parseInvs(fs.readFileSync(fw, 'utf8'))) ids.invs.add(i);
  return ids;
}

/** ID xuất hiện trong tên test: it('AC-06-03: …') / test("INV-05 …") / describe(`INV-13 …`). */
export function testIds(source: string): string[] {
  const out: string[] = [];
  const re = /\b(?:it|test|describe)(?:\.\w+)*\s*\(\s*(['"`])((?:(?!\1).)*)\1/g;
  for (const m of source.matchAll(re)) {
    for (const id of (m[2] as string).matchAll(/\b(AC-\d{2}-\d{2}|INV-\d{2})\b/g)) out.push(id[1] as string);
  }
  return out;
}

export interface TraceReport {
  missingAc: string[];
  missingInv: string[];
  dangling: { id: string; file: string }[];
}

export function trace(spec: SpecIds, tests: Map<string, string[]>): TraceReport {
  const covered = new Set<string>();
  const dangling: TraceReport['dangling'] = [];
  for (const [file, ids] of tests) {
    for (const id of ids) {
      covered.add(id);
      const known = id.startsWith('AC-') ? spec.allAcs.has(id) : spec.invs.has(id);
      if (!known) dangling.push({ id, file });
    }
  }
  return {
    missingAc: [...spec.approvedAcs].filter((a) => !covered.has(a)).sort(),
    missingInv: [...spec.invs].filter((i) => !covered.has(i)).sort(),
    dangling,
  };
}

function main(argv: string[]): void {
  const root = process.cwd();
  const strict = argv.includes('--strict');
  const specDir = path.resolve(root, argValue(argv, '--spec-dir') ?? process.env.AIDEV_SPEC_DIR ?? 'docs/v2');
  if (!fs.existsSync(specDir)) {
    console.error(`✘ trace-check: không thấy thư mục spec ${specDir} (spec phải nằm trong repo, mặc định docs/v2).`);
    process.exit(1);
  }
  const spec = loadSpec(specDir);
  const tests = new Map<string, string[]>();
  for (const f of walk(root).filter((x) => isTestFile(x) && /\.(ts|tsx)$/.test(x))) {
    const ids = testIds(fs.readFileSync(path.join(root, f), 'utf8'));
    if (ids.length) tests.set(f, ids);
  }
  const r = trace(spec, tests);
  console.log(`trace-check: ${spec.approvedAcs.size} AC approved, ${spec.invs.size} INV, ${tests.size} file test có ID`);
  for (const d of r.dangling) console.error(`✘ ${d.file}: ${d.id} không tồn tại trong spec`);
  const missing = [...r.missingAc, ...r.missingInv];
  if (missing.length) {
    const msg = `${strict ? '✘' : '⚠'} Chưa có test: ${missing.length} ID (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''})`;
    (strict ? console.error : console.log)(msg);
  }
  if (r.dangling.length || (strict && missing.length)) process.exit(1);
  console.log(strict ? '✔ trace-check xanh (strict)' : '✔ trace-check xanh (chỉ báo thiếu test, chưa strict)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
