// CI chia bộ test cho hai job rồi gộp báo cáo (03 §5.1). Vitest chỉ xét ngưỡng trên những gì báo cáo có: thiếu một phần, hay đường dẫn
// không khớp, thì ngưỡng vẫn đạt mà không đo gì. Cổng này so báo cáo đã gộp với file có thật trong repo.
//   node scripts/merged-check.ts
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gitTrackedFiles } from './lib/files.ts';

/** Như `include`, `exclude` của vitest.config.ts. */
const isUnitTest = (f: string): boolean => /^(packages|apps|scripts|spikes)\/.*\.test\.tsx?$/.test(f) && !/(^|\/)(e2e|dist|node_modules)\//.test(f);
/** Gói có ngưỡng coverage: `packages/kernel`, `packages/guard`, `packages/event-log`, `packages/services/<tên>`. */
const measuredPackage = (f: string): string | undefined => /^(packages\/(?:kernel|guard|event-log|services\/[^/]+))\/src\/.*\.tsx?$/.exec(f)?.[1];

export interface Merged {
  /** File test có trong báo cáo, đường dẫn từ gốc repo. */
  ran: readonly string[];
  /** File nguồn có số đo → số dòng đo được. */
  measured: ReadonlyMap<string, number>;
}

/** Rỗng = báo cáo đủ. */
export function mergedProblems(files: readonly string[], { ran, measured }: Merged): string[] {
  const seen = new Set(ran);
  const packages = new Set(files.flatMap((f) => measuredPackage(f) ?? []));
  const withLines = new Set([...measured].flatMap(([f, lines]) => (lines > 0 ? (measuredPackage(f) ?? []) : [])));
  return [
    ...files.filter((f) => isUnitTest(f) && !seen.has(f)).map((f) => `${f}: không phần nào chạy file test này`),
    ...(ran.length === seen.size ? [] : [`${ran.length - seen.size} file test chạy hai lần`]),
    ...(packages.size > 0 ? [] : ['không tìm thấy gói nào phải xét coverage']),
    ...[...packages].filter((p) => !withLines.has(p)).map((p) => `${p}: không có số đo coverage`),
  ];
}

export function readMerged(root: string): Merged {
  const json = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(root, 'coverage', f), 'utf8'));
  const rel = (f: string): string => path.relative(root, f).replaceAll('\\', '/');
  const { testResults } = json('tests.json') as { testResults: { name: string }[] };
  const summary = json('coverage-summary.json') as Record<string, { lines: { total: number } }>;
  return {
    ran: testResults.map((t) => rel(t.name)),
    measured: new Map(Object.entries(summary).filter(([f]) => f !== 'total').map(([f, s]) => [rel(f), s.lines.total])),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const merged = readMerged(root);
  const problems = mergedProblems(gitTrackedFiles(root).filter((f) => fs.existsSync(path.join(root, f))), merged);
  for (const p of problems) console.error(`✘ ${p}`);
  if (problems.length === 0) console.log(`✔ merged-check xanh: ${merged.ran.length} file test, ${merged.measured.size} file nguồn có số đo`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
