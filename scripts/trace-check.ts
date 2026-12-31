// scripts/trace-check — 03 §2.
// - Mọi AC của feature `approved` và mọi INV trong 02 §15 phải có ≥ 1 test có tên chứa ID.
//   Test đang tắt (`.skip`, `.todo`…) không tính; test chạy có điều kiện (`skipIf`, `runIf`) vẫn tính, nhưng ID chỉ có loại này
//   thì in ⚠. Cách phân loại: `lib/test-ids.ts`.
// - Mọi ID trong tên test (kể cả test đang tắt) phải trỏ tới AC / INV tồn tại.
// Luôn FAIL khi test trỏ tới ID không tồn tại.
// `--phase N` (cổng thoát phase; CI gọi `pnpm trace`, N đặt ở package.json): strict theo phase — AC của các phase ≤ N
//   (dòng "Theo phase" ở §7 của feature, §4 với F06; AC "một phần" vẫn cần ≥ 1 test; feature không có dòng này mà đầu spec ghi đúng một
//   phase thì mọi AC thuộc phase đó) và INV áp dụng (PHASE_INVS, sao từ 03 §2) thiếu test → FAIL; dòng "Theo phase" hoặc
//   đầu spec không phân tích được, hay trỏ AC không có → FAIL. ID ngoài tập: chỉ BÁO.
// `--feature F17[,F18]` (cổng đóng tính năng; `pnpm trace:feature`): mọi AC của các feature đó và mọi INV mà AC của chúng nhắc tới
//   thiếu test → FAIL. `--later AC-17-42[,…]`: tiêu chí thêm sau khi tính năng đã đóng, chưa tới lượt làm → chỉ BÁO; mã đã có test
//   hay không có trong spec thì in ⚠ để bỏ khỏi danh sách.
// Tiêu chí chỉ thử tay được: có dòng đúng trong `manual-tests.md` của thư mục spec thì tính là đã kiểm; dòng sai luôn FAIL
//   (`lib/manual-tests.ts`).
// `--strict`: strict toàn bộ (mọi AC approved + mọi INV) — bật khi mọi feature `done`.
// Không cờ: chỉ BÁO thiếu test.
// Nguồn spec: `--spec-dir <dir>` | env AIDEV_SPEC_DIR | `docs/v2` (spec nằm trong repo từ 2026-12-09). Không tìm thấy → FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue, isTestFile, walk } from './lib/files.ts';
import { readManualTests } from './lib/manual-tests.ts';
import { type TestId, readTestIds } from './lib/test-ids.ts';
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

export interface TraceReport {
  /** ID có ít nhất một test không bị tắt. */
  covered: Set<string>;
  /** ID mà mọi test còn bật đều chạy có điều kiện: máy không đủ điều kiện thì không có gì kiểm ID này. */
  conditionalOnly: string[];
  /** ID mà mọi test đều đang tắt → các file chứa test đó. */
  disabled: Map<string, string[]>;
  missingAc: string[];
  missingInv: string[];
  dangling: { id: string; file: string }[];
}

export function trace(spec: SpecIds, tests: Map<string, TestId[]>): TraceReport {
  const found = [...tests].flatMap(([file, ids]) => ids.map((t) => ({ ...t, file })));
  const idsIn = (state: TestId['state']): Set<string> => new Set(found.filter((t) => t.state === state).map((t) => t.id));
  const always = idsIn('on');
  const conditional = idsIn('conditional');
  const covered = new Set([...always, ...conditional]);
  const disabled = new Map<string, string[]>();
  for (const t of found) if (!covered.has(t.id)) disabled.set(t.id, [...new Set([...(disabled.get(t.id) ?? []), t.file])]);
  return {
    covered,
    conditionalOnly: [...conditional].filter((id) => !always.has(id)).sort(),
    disabled,
    missingAc: [...spec.approvedAcs].filter((a) => !covered.has(a)).sort(),
    missingInv: [...spec.invs].filter((i) => !covered.has(i)).sort(),
    dangling: found.filter((t) => !(t.id.startsWith('AC-') ? spec.allAcs : spec.invs).has(t.id)).map(({ id, file }) => ({ id, file })),
  };
}

export interface RequiredSet {
  ids: Set<string>;
  errors: string[];
}

/** Tập ID bắt buộc có test khi `--phase N`: AC theo "Theo phase" (hoặc phase duy nhất ở đầu spec) + INV áp dụng (03 §2). */
export function phaseRequiredIds(spec: SpecIds, phase: number): RequiredSet {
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

/** Tập ID bắt buộc có test khi `--feature`: mọi AC của feature (trừ `later`) và mọi INV ghi trong ngoặc sau mã AC. */
export function featureRequiredIds(spec: SpecIds, features: readonly string[], later: readonly string[] = []): RequiredSet {
  const ids = new Set<string>();
  const errors: string[] = [];
  for (const feature of features) {
    const text = spec.featureTexts.get(feature);
    const defs = [...(text ?? '').matchAll(AC_DEF)];
    if (text === undefined) errors.push(`--feature: không có spec của ${feature}`);
    else if (!defs.length) errors.push(`${feature}: không đọc được AC nào trong spec`);
    for (const [line, ac] of defs) {
      if (later.includes(ac as string)) continue;
      ids.add(ac as string);
      for (const [inv] of line.matchAll(/INV-\d{2}/g)) {
        if (spec.invs.has(inv)) ids.add(inv);
        else errors.push(`${ac}: ${inv} không có trong 02 §15`);
      }
    }
  }
  return { ids, errors };
}

function parseFeatureArg(argv: string[]): string[] | null {
  if (!argv.includes('--feature')) return null;
  const v = argValue(argv, '--feature') ?? '';
  if (!/^F\d{2}(,F\d{2})*$/.test(v) || argv.includes('--phase') || argv.includes('--strict')) {
    console.error(`✘ trace-check: --feature cần mã dạng F17 hoặc F17,F18, và không đi cùng --phase hay --strict (nhận "${v}")`);
    process.exit(1);
  }
  return v.split(',');
}

function parseLaterArg(argv: string[], features: string[] | null): string[] {
  if (!argv.includes('--later')) return [];
  const v = argValue(argv, '--later') ?? '';
  if (!features || !/^AC-\d{2}-\d{2}(,AC-\d{2}-\d{2})*$/.test(v)) {
    console.error(`✘ trace-check: --later chỉ đi cùng --feature và cần mã dạng AC-17-42,AC-17-43 (nhận "${v}")`);
    process.exit(1);
  }
  return v.split(',');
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

function readTests(root: string): Map<string, TestId[]> {
  const tests = new Map<string, TestId[]>();
  for (const f of walk(root).filter((x) => isTestFile(x) && /\.(ts|tsx)$/.test(x))) {
    const ids = readTestIds(fs.readFileSync(path.join(root, f), 'utf8'), f);
    if (ids.length) tests.set(f, ids);
  }
  return tests;
}

/** In phần còn thiếu của tập bắt buộc; `true` = cổng đỏ. */
function reportScope({ ids, errors }: RequiredSet, flag: string, name: string, checked: ReadonlySet<string>): boolean {
  for (const e of errors) console.error(`✘ ${e}`);
  const miss = [...ids].filter((id) => !checked.has(id)).sort();
  console.log(`trace-check ${flag}: ${ids.size} ID bắt buộc, ${ids.size - miss.length} có test`);
  if (miss.length) console.error(`✘ ${name} chưa có test: ${miss.length} ID (${miss.join(', ')})`);
  return errors.length > 0 || miss.length > 0;
}

function main(argv: string[]): void {
  const root = process.cwd();
  const strict = argv.includes('--strict');
  const phase = parsePhaseArg(argv);
  const features = parseFeatureArg(argv);
  const later = parseLaterArg(argv, features);
  const specDir = path.resolve(root, argValue(argv, '--spec-dir') ?? process.env.AIDEV_SPEC_DIR ?? 'docs/v2');
  if (!fs.existsSync(specDir)) {
    console.error(`✘ trace-check: không thấy thư mục spec ${specDir} (spec phải nằm trong repo, mặc định docs/v2).`);
    process.exit(1);
  }
  const spec = loadSpec(specDir);
  const tests = readTests(root);
  const r = trace(spec, tests);
  const manual = readManualTests(specDir, spec.allAcs, root);
  const checked = new Set([...r.covered, ...manual.ids]);
  console.log(`trace-check: ${spec.approvedAcs.size} AC approved, ${spec.invs.size} INV, ${tests.size} file test có ID`);
  for (const d of r.dangling) console.error(`✘ ${d.file}: ${d.id} không tồn tại trong spec`);
  for (const [id, files] of r.disabled) console.log(`⚠ ${id}: chỉ có test đang tắt, không tính là đã phủ (${files.join(', ')})`);
  if (r.conditionalOnly.length) console.log(`⚠ Chỉ có test chạy có điều kiện: ${r.conditionalOnly.length} ID (${r.conditionalOnly.join(', ')})`);
  for (const e of manual.errors) console.error(`✘ ${e}`);
  if (manual.ids.size) console.log(`Thử tay: ${manual.ids.size} ID (${[...manual.ids].join(', ')})`);
  for (const id of later) if (checked.has(id) || !spec.allAcs.has(id)) console.log(`⚠ --later: ${id} ${checked.has(id) ? 'đã có test' : 'không có trong spec'}, bỏ khỏi danh sách`);
  const missing = [...r.missingAc, ...r.missingInv].filter((id) => !checked.has(id));
  const scope = features ? `feature ${features.join(', ')}` : phase !== null && !strict ? `Phase ≤ ${phase}` : null;
  let scopeFail = false;
  if (scope !== null) {
    const req = features ? featureRequiredIds(spec, features, later) : phaseRequiredIds(spec, phase as number);
    scopeFail = reportScope(req, features ? `--feature ${features.join(',')}` : `--phase ${phase}`, features ? scope : `Phase ${phase}`, checked);
    const outside = missing.filter((id) => !req.ids.has(id));
    if (outside.length) console.log(`⚠ Ngoài ${scope}, chưa có test: ${outside.length} ID (chỉ báo)`);
  } else if (missing.length) {
    const msg = `${strict ? '✘' : '⚠'} Chưa có test: ${missing.length} ID (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''})`;
    (strict ? console.error : console.log)(msg);
  }
  if (r.dangling.length || manual.errors.length || scopeFail || (strict && missing.length)) process.exit(1);
  const mode = strict ? 'strict' : scope !== null ? `strict theo ${scope}` : 'chỉ báo thiếu test, chưa strict';
  console.log(`✔ trace-check xanh (${mode})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
