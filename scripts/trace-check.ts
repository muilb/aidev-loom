// scripts/trace-check — 03 §2.
// - Mọi AC của feature `approved` và mọi INV trong 02 §15 phải có ≥ 1 test có tên chứa ID.
// - Mọi ID trong tên test phải trỏ tới AC / INV tồn tại.
// Luôn FAIL khi test trỏ tới ID không tồn tại.
// `--phase N` (cổng thoát phase; CI gọi `pnpm trace`, N đặt ở package.json): strict theo phase — AC của các phase ≤ N
//   (dòng "Theo phase" ở §7 của feature, §4 với F06; AC "một phần" vẫn cần ≥ 1 test; feature không có dòng này mà đầu spec ghi đúng một
//   phase thì mọi AC thuộc phase đó) và INV áp dụng (PHASE_INVS, sao từ 03 §2) thiếu test → FAIL; dòng "Theo phase" hoặc
//   đầu spec không phân tích được, hay trỏ AC không có → FAIL. ID ngoài tập: chỉ BÁO.
// `--strict`: strict toàn bộ (mọi AC approved + mọi INV) — bật khi mọi feature `done`.
// Không cờ: chỉ BÁO thiếu test.
// Nguồn spec: `--spec-dir <dir>` | env AIDEV_SPEC_DIR | `docs/v2` (spec nằm trong repo từ 2026-12-09). Không tìm thấy → FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue, isTestFile, walk } from './lib/files.ts';
import { PHASE_INVS, PhaseParseError, acsUpToPhase, invsForPhase, parseFeaturePhases, singlePhaseOf } from './lib/trace-phase.ts';

export interface SpecIds {
  approvedAcs: Set<string>;
  allAcs: Set<string>;
  invs: Set<string>;
  /** Feature (F01…) → nội dung spec.md, dùng cho `--phase`. */
  featureTexts: Map<string, string>;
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
  const ids: SpecIds = { approvedAcs: new Set(), allAcs: new Set(), invs: new Set(), featureTexts: new Map() };
  for (const f of walk(specDir, 'features').filter((x) => x.endsWith('/spec.md'))) {
    const text = fs.readFileSync(path.join(specDir, f), 'utf8');
    const feature = /(?:^|\/)(F\d{2})-[^/]*\/spec\.md$/.exec(f)?.[1];
    if (feature) ids.featureTexts.set(feature, text);
    const { status, acs } = parseFeatureSpec(text);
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

export interface PhaseSet {
  ids: Set<string>;
  errors: string[];
}

/** Tập ID bắt buộc có test khi `--phase N`: AC theo "Theo phase" (hoặc phase duy nhất ở đầu spec) + INV áp dụng (03 §2). */
export function phaseRequiredIds(spec: SpecIds, phase: number): PhaseSet {
  const ids = new Set<string>();
  const errors: string[] = [];
  for (const [feature, text] of [...spec.featureTexts].sort(([a], [b]) => a.localeCompare(b))) {
    try {
      const p = parseFeaturePhases(feature, text);
      if (!p) {
        const only = singlePhaseOf(feature, text);
        if (only > phase) continue;
        const { acs } = parseFeatureSpec(text);
        if (!acs.length) errors.push(`${feature}: thuộc Phase ${only} nhưng không đọc được AC nào trong spec`);
        for (const ac of acs) ids.add(ac);
        continue;
      }
      for (const ac of acsUpToPhase(feature, p, phase)) {
        if (spec.allAcs.has(ac)) ids.add(ac);
        else errors.push(`${feature} "Theo phase": ${ac} không có trong danh sách AC của spec`);
      }
    } catch (e) {
      if (!(e instanceof PhaseParseError)) throw e;
      errors.push(e.message);
    }
  }
  const invs = invsForPhase(phase);
  if (!PHASE_INVS[phase]) errors.push(`Phase ${phase}: chưa khai báo INV áp dụng (PHASE_INVS, 03 §2)`);
  for (const inv of invs) {
    if (spec.invs.has(inv)) ids.add(inv);
    else errors.push(`${inv} (INV áp dụng Phase ${phase}, 03 §2) không có trong 02 §15`);
  }
  return { ids, errors };
}

function parsePhaseArg(argv: string[]): number | null {
  if (!argv.includes('--phase')) return null;
  const v = argValue(argv, '--phase');
  if (!v || !/^\d+$/.test(v) || Number(v) < 1) {
    console.error(`✘ trace-check: --phase cần số phase ≥ 1 (nhận "${v ?? ''}")`);
    process.exit(1);
  }
  return Number(v);
}

function main(argv: string[]): void {
  const root = process.cwd();
  const strict = argv.includes('--strict');
  const phase = parsePhaseArg(argv);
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
  const covered = new Set([...tests.values()].flat());
  let phaseFail = false;
  if (phase !== null && !strict) {
    const req = phaseRequiredIds(spec, phase);
    for (const e of req.errors) console.error(`✘ ${e}`);
    const miss = [...req.ids].filter((id) => !covered.has(id)).sort();
    console.log(`trace-check --phase ${phase}: ${req.ids.size} ID bắt buộc, ${req.ids.size - miss.length} có test`);
    if (miss.length) console.error(`✘ Phase ${phase} chưa có test: ${miss.length} ID (${miss.join(', ')})`);
    const outside = missing.filter((id) => !req.ids.has(id));
    if (outside.length) console.log(`⚠ Ngoài Phase ≤ ${phase}, chưa có test: ${outside.length} ID (chỉ báo)`);
    phaseFail = req.errors.length > 0 || miss.length > 0;
  } else if (missing.length) {
    const msg = `${strict ? '✘' : '⚠'} Chưa có test: ${missing.length} ID (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''})`;
    (strict ? console.error : console.log)(msg);
  }
  if (r.dangling.length || phaseFail || (strict && missing.length)) process.exit(1);
  const mode = strict ? 'strict' : phase !== null ? `strict theo Phase ≤ ${phase}` : 'chỉ báo thiếu test, chưa strict';
  console.log(`✔ trace-check xanh (${mode})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
