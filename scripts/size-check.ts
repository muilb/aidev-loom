// Cổng kích thước (03 §5) + chỉ số sức khỏe (03 §6).
// - LOC từng package (không tính test) ≤ trần trong `PACKAGE_LOC_BUDGETS` (quy tắc ADR-013 §4, bảng trần ADR-014 §4:
//   lõi `kernel` 8 000, `guard` 1 200 và `event-log` 800 theo ADR-038, `service-memory` 3 000 theo ADR-016, `service-memory-retrieval` 2 400 theo ADR-018,
//   `service-board` 1 600 và `service-board-claims` 600 theo ADR-026, `service-station-link` 1 000 theo ADR-023, `service-board-take` 500 theo ADR-024, `service-board-plan` 500 theo ADR-031, `service-board-drafts` 400 theo ADR-033, `service-pr-feedback` 600 và `service-pr-fix` 400 theo ADR-030, `service-review` 400 và `service-findings` 800 theo ADR-027, `service-views` 1 000 và `service-session-views` 800 theo ADR-035, `station-board` 1 200 và `apps/station` 1 600 theo ADR-025). Thư mục dưới `packages/services/` chưa có trần → fail; đạt 90 % trần → cảnh báo (không fail).
// - Bundle renderer (JS + CSS trong `apps/ui/dist`): một trần cho code, một trần cho chữ của từng ngôn ngữ (ADR-048); phần nạp lúc mở app ≤ 1,5 MiB (01 §3.2, ADR-039). Khi `apps/ui` có `vite.config.ts`,
//   cổng tự chạy `vite build` trước khi đo (T-16-03) để CI luôn đo bản mới; `--no-build` đo bản đã có.
//   Phần được phép nạp sau khai ở `lib/opening-size.ts` (T-05-64).
// Giới hạn từng file / hàm / step / component do ESLint `max-lines` ép.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IGNORED_DIRS, countLines, isTestFile, walk } from './lib/files.ts';
import { MANIFEST, type OpeningSize, openingSize, textSizes } from './lib/opening-size.ts';

export const UI_DIR = 'apps/ui';

/**
 * Trần LOC (`.ts/.tsx` dưới `<package>/src`, không tính test) theo bảng ADR-014 §4; lõi theo ADR-017, `memory` theo ADR-016, `memory-retrieval` theo ADR-018, `board` theo ADR-026, `station-board` và `apps/station` theo ADR-025. Không nâng trần nào khi chưa có ADR.
 * Package dịch vụ mới phải thêm trần ở đây trong cùng PR tạo nó (bốn package của ADR-014 §2: T-06-44).
 */
export const PACKAGE_LOC_BUDGETS: Readonly<Record<string, number>> = {
  'packages/kernel': 8000,
  // ADR-038: tách từ lõi.
  'packages/guard': 1200,
  'packages/event-log': 800,
  'packages/services/project': 1600,
  // Tách từ `service-project` (ADR-022).
  'packages/services/project-cleanup': 300,
  'packages/services/workspace-precheck': 300,
  // ADR-029: phần của tab Checks tách từ `project` và `config`.
  'packages/services/project-checks': 800,
  // ADR-029: bộ dò của đề xuất `checks.yaml`.
  'packages/services/checks-detect': 400,
  'packages/services/views': 1000,
  // ADR-035: phần của màn session tách từ `views`, kèm hạ trần `views` từ 1 400.
  'packages/services/session-views': 800,
  // ADR-044: từng vòng của session, tách từ `session-views`.
  'packages/services/session-rounds': 400,
  'packages/services/agents': 1000,
  'packages/services/workflow-catalog': 1000,
  'packages/services/diagnostics': 600,
  'packages/services/settings': 500,
  'packages/services/memory': 3000,
  // ADR-018 §3: phần truy xuất tách từ `memory` (T-15-26).
  'packages/services/memory-retrieval': 2400,
  // ADR-014 §2, §4: bốn package dịch vụ mới, khung do T-06-44 tạo.
  'packages/services/decisions': 900,
  // ADR-045: gợi ý workflow bằng Jev khi chưa có session.
  'packages/services/workflow-suggest': 300,
  'packages/services/audit': 1000,
  // Tách từ `service-audit` (ADR-042).
  'packages/services/data-cleanup': 700,
  'packages/services/review': 400,
  'packages/services/findings': 800,
  // ADR-028: workflow của người dùng (F05).
  'packages/services/workflow-library': 1000,
  'packages/services/workflow-dry-run': 300,
  // ADR-037: nhập kit, tách từ `workflow-library`.
  'packages/services/workflow-kit': 300,
  // Mục lục của repo cho "Soạn workflow" (ADR-040).
  'packages/services/repo-outline': 400,
  // ADR-043: ghi nhớ tạm và bài học.
  'packages/services/memory-notes': 1400,
  'packages/services/memory-assist': 400,
  'packages/services/memory-lessons': 620,
  'packages/services/config': 1200,
  // ADR-034: phần tin cậy lệnh (INV-21) tách từ `config`.
  'packages/services/config-trust': 600,
  // Plan F17 §3: phần nối trạm trong engine và trạm tin, khung do T-17-05 tạo.
  'packages/services/board': 1600,
  // ADR-023: phần gọi trạm tách từ `board`.
  'packages/services/station-link': 1000,
  // ADR-024: phần máy tự lấy thẻ tách từ `board`.
  'packages/services/board-take': 500,
  // ADR-026: phần giữ thẻ và báo trạm tách từ `board`, kèm hạ trần `board` từ 1 800.
  'packages/services/board-claims': 600,
  // ADR-043 §7: gửi ghi nhớ lên trạm.
  'packages/services/board-notes': 400,
  // ADR-031: bản nháp kế hoạch sprint và lần đưa đi.
  'packages/services/board-plan': 500,
  // ADR-033: tạo nhiều thẻ từ danh sách nháp.
  'packages/services/board-drafts': 400,
  'packages/services/pr-feedback': 600,
  'packages/services/pr-fix': 400,
  // ADR-036: bắt đầu session từ một PR đang mở, đăng nhận xét.
  'packages/services/pr-review': 600,
  // ADR-032: ảnh và file người dùng đính kèm.
  'packages/services/attachments': 700,
  // ADR-025: phần bảng việc tách từ `apps/station`; trần của trạm hạ từ 2 200.
  'packages/station-board': 1200,
  'apps/station': 1600,
};
export const SERVICES_DIR = 'packages/services';
/** Đạt tỉ lệ này của trần → cảnh báo để phiên điều phối đưa vào plan kế tiếp (ADR-013 §4; lõi: 7 200, ADR-038). */
export const LOC_WARN_PERCENT = 90;
/** JS + CSS trừ chữ dịch (ADR-048). Cây khoá của chữ dùng chung cho mọi ngôn ngữ nên tính ở đây. Không nâng khi chưa có ADR. */
export const RENDERER_CODE_BUDGET = 2176 * 1024;
/** Chữ dịch của từng ngôn ngữ (ADR-048). Ngôn ngữ mới phải có dòng ở đây, quên thì cổng đỏ. Không nâng khi chưa có ADR. */
export const RENDERER_TEXT_BUDGETS: Readonly<Record<string, number>> = {
  vi: 184 * 1024,
  ja: 240 * 1024,
};
/** Phần người dùng phải chờ lúc mở app (ADR-039). Không nâng khi chưa có ADR. */
export const RENDERER_OPENING_BUDGET = 1.5 * 1024 * 1024;
const CODE = /\.(ts|tsx)$/;

export interface PackageLoc {
  pkg: string;
  /** `null` khi thư mục package chưa tồn tại (ví dụ `service-memory` trước F15). */
  loc: number | null;
  budget: number;
}

export interface SizeReport {
  packages: PackageLoc[];
  largestFile: { file: string; lines: number } | null;
  adrCount: number;
  rendererBundleBytes: number | null;
  /** Chữ của từng ngôn ngữ, nằm trong `rendererBundleBytes`. */
  rendererTextBytes: Record<string, number>;
  /** Phần nạp lúc mở app; `null` khi chưa build hoặc bản build không kèm manifest. */
  rendererOpening: OpeningSize | null;
  /** Đo hỏng và `errors` đã nêu lý do, nên không phải thiếu manifest. */
  openingFailed: boolean;
  errors: string[];
  warnings: string[];
}

/** Thư mục con trực tiếp của `packages/services/` (dấu `/`, tương đối so với `root`). */
function serviceDirs(root: string): string[] {
  const abs = path.join(root, SERVICES_DIR);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !IGNORED_DIRS.has(e.name))
    .map((e) => `${SERVICES_DIR}/${e.name}`)
    .sort();
}

function checkBudgets(root: string, locOf: Map<string, number>, errors: string[], warnings: string[]): PackageLoc[] {
  const packages: PackageLoc[] = [];
  for (const [pkg, budget] of Object.entries(PACKAGE_LOC_BUDGETS)) {
    const loc = fs.existsSync(path.join(root, pkg)) ? (locOf.get(pkg) ?? 0) : null;
    packages.push({ pkg, loc, budget });
    if (loc === null) continue;
    if (loc > budget) errors.push(`LOC ${pkg} ${loc} > ${budget} (ADR-014 §4 — không nâng trần khi chưa có ADR)`);
    else if (loc * 100 >= budget * LOC_WARN_PERCENT) {
      warnings.push(`LOC ${pkg} ${loc} / ${budget} (≥ ${LOC_WARN_PERCENT} % trần, ADR-014 §4 — đưa vào plan kế tiếp)`);
    }
  }
  for (const dir of serviceDirs(root)) {
    if (!Object.hasOwn(PACKAGE_LOC_BUDGETS, dir)) {
      errors.push(`${dir} chưa có trần trong PACKAGE_LOC_BUDGETS (ADR-013 §4 — thêm trần trong cùng PR tạo package)`);
    }
  }
  return packages;
}

/** `undefined` = ngôn ngữ chưa khai trần. */
function textBudget(lang: string): number | undefined {
  return Object.hasOwn(RENDERER_TEXT_BUDGETS, lang) ? RENDERER_TEXT_BUDGETS[lang] : undefined;
}

/** Code và chữ của từng ngôn ngữ, mỗi phần một trần (ADR-048). Ngôn ngữ chưa khai trần, hoặc khai mà bản build không có, đều là lỗi. */
function bundleErrors(total: number, texts: Record<string, number>): string[] {
  const code = codeBytes(total, texts);
  const errors = code > RENDERER_CODE_BUDGET ? [`Code giao diện ${code} B > ${RENDERER_CODE_BUDGET} B (không tính chữ dịch; ADR-048)`] : [];
  for (const [lang, bytes] of Object.entries(texts)) {
    const budget = textBudget(lang);
    if (budget === undefined) errors.push(`Chữ dịch "${lang}" (${bytes} B) chưa có trần trong RENDERER_TEXT_BUDGETS (ADR-048 — thêm trần trong cùng PR thêm ngôn ngữ)`);
    else if (bytes > budget) errors.push(`Chữ dịch "${lang}" ${bytes} B > ${budget} B (ADR-048)`);
  }
  if (Object.keys(texts).length === 0) return errors;
  const gone = Object.keys(RENDERER_TEXT_BUDGETS).filter((lang) => !Object.hasOwn(texts, lang));
  return [...errors, ...gone.map((lang) => `RENDERER_TEXT_BUDGETS có "${lang}" nhưng bản build không có chữ của ngôn ngữ này (ADR-048)`)];
}

export function codeBytes(total: number, texts: Record<string, number>): number {
  return Object.values(texts).reduce((left, bytes) => left - bytes, total);
}

export function measure(root: string): SizeReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const code = walk(root, 'packages').concat(walk(root, 'apps')).filter((f) => CODE.test(f) && !isTestFile(f));
  const locOf = new Map<string, number>();
  let largestFile: SizeReport['largestFile'] = null;
  for (const f of code) {
    const lines = countLines(fs.readFileSync(path.join(root, f), 'utf8'));
    const pkg = Object.keys(PACKAGE_LOC_BUDGETS).find((p) => f.startsWith(`${p}/src/`));
    if (pkg) locOf.set(pkg, (locOf.get(pkg) ?? 0) + lines);
    if (!largestFile || lines > largestFile.lines) largestFile = { file: f, lines };
  }
  const packages = checkBudgets(root, locOf, errors, warnings);

  const adrCount = walk(root, 'docs/adr').filter((f) => /\/ADR-\d{3}[^/]*\.md$/.test(f)).length;

  let rendererBundleBytes: number | null = null;
  let rendererTextBytes: Record<string, number> = {};
  let rendererOpening: OpeningSize | null = null;
  let openingFailed = false;
  const dist = path.join(root, UI_DIR, 'dist');
  if (fs.existsSync(dist)) {
    rendererBundleBytes = walk(root, `${UI_DIR}/dist`)
      .filter((f) => /\.(js|css)$/.test(f))
      .reduce((s, f) => s + fs.statSync(path.join(root, f)).size, 0);
    try {
      rendererTextBytes = textSizes(dist);
      rendererOpening = openingSize(dist);
    } catch (e) {
      openingFailed = true;
      errors.push((e as Error).message);
    }
    if (rendererOpening && rendererOpening.bytes > RENDERER_OPENING_BUDGET) {
      errors.push(`Nạp lúc mở app ${rendererOpening.bytes} B > ${RENDERER_OPENING_BUDGET} B (nặng nhất: ${rendererOpening.screen}; ADR-039 — phần nào nạp sau được thì đưa vào import động)`);
    }
    errors.push(...bundleErrors(rendererBundleBytes, rendererTextBytes));
  }
  return { packages, largestFile, adrCount, rendererBundleBytes, rendererTextBytes, rendererOpening, openingFailed, errors, warnings };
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
  execFileSync(process.execPath, [path.join(path.dirname(pkgJson), bin), 'build', '--manifest', '--logLevel', 'warn'], {
    cwd: uiDir,
    stdio: 'inherit',
  });
}

/** Trần không đo được thì phải đỏ, không im lặng. `built`: cổng vừa tự chạy `vite build`. */
export function unmeasured(r: Pick<SizeReport, 'rendererBundleBytes' | 'rendererOpening' | 'openingFailed'>, built: boolean): string[] {
  if (r.rendererBundleBytes === null) return built ? ['vite build xong nhưng không thấy apps/ui/dist'] : [];
  return r.rendererOpening === null && !r.openingFailed ? [`Không đo được phần nạp lúc mở app: bản build thiếu ${MANIFEST}, chạy \`vite build --manifest\` (ADR-039)`] : [];
}

/** Mỗi phần: đang dùng, trần, còn trống. */
function bundleLines({ rendererBundleBytes: total, rendererTextBytes: texts, rendererOpening: opening }: SizeReport): string[] {
  if (total === null) return ['  Bundle renderer: chưa build'];
  const line = (name: string, bytes: number, budget: number | undefined): string =>
    `    ${name}: ${bytes} B / ${budget === undefined ? 'chưa có trần' : `${budget} B (còn ${budget - bytes} B)`}`;
  return [
    `  Bundle renderer: ${total} B`,
    line('code', codeBytes(total, texts), RENDERER_CODE_BUDGET),
    ...Object.entries(texts).map(([lang, bytes]) => line(`chữ ${lang}`, bytes, textBudget(lang))),
    ...(opening ? [`${line('nạp lúc mở app', opening.bytes, RENDERER_OPENING_BUDGET)}, nặng nhất: ${opening.screen}`] : []),
  ];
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
  r.errors.push(...unmeasured(r, build));
  console.log('Chỉ số sức khỏe (03 §6):');
  console.log('  LOC theo package (ADR-014 §4):');
  for (const p of r.packages) console.log(`    ${p.pkg}: ${p.loc === null ? 'chưa có' : p.loc} / ${p.budget}`);
  console.log(`  File lớn nhất: ${r.largestFile ? `${r.largestFile.file} (${r.largestFile.lines} dòng)` : '—'}`);
  console.log(`  Số ADR: ${r.adrCount}`);
  for (const line of bundleLines(r)) console.log(line);
  for (const w of r.warnings) console.warn(`⚠ ${w}`);
  if (r.errors.length) {
    for (const e of r.errors) console.error(`✘ ${e}`);
    process.exit(1);
  }
  console.log('✔ size-check xanh');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
