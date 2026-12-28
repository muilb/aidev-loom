// scripts/risk-level — 03 §11.2.
// Dùng: node scripts/risk-level/index.ts --base <ref> [--head <ref>] [--title "<tiêu đề PR>"]
//         [--coverage-dropped] [--major-finding] [--format text|json|md]
// In mức 0/1/2 + lý do. Exit 0 (mức không phải lỗi); CI dùng kết quả để gắn nhãn `risk:N`.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue } from '../lib/files.ts';
import { readDiff } from './git-diff.ts';
import { riskLevel, type RiskResult } from './rules.ts';

export function formatResult(r: RiskResult, format: string): string {
  if (format === 'json') return JSON.stringify(r, null, 2);
  const lines = r.reasons
    .filter((x) => x.level === r.level)
    .map((x) => `- mức ${x.level}: ${x.rule}${x.path ? ` — \`${x.path}\`` : ''}`);
  const head = format === 'md' ? `### Mức rủi ro: \`risk:${r.level}\`` : `risk:${r.level}`;
  const stats = `${r.stats.files} file, +${r.stats.added} −${r.stats.deleted}`;
  return [head, stats, ...lines].join('\n');
}

/** `origin/int/p2-2a` → `int/p2-2a`; ref khác (sha, `HEAD~1`) giữ nguyên. */
export function targetBranch(base: string): string {
  return base.replace(/^origin\//, '');
}

function main(argv: string[]): void {
  const base = argValue(argv, '--base');
  if (!base) {
    console.error('Thiếu --base <ref>');
    process.exit(64);
  }
  const head = argValue(argv, '--head') ?? 'HEAD';
  const title = argValue(argv, '--title');
  const result = riskLevel({
    files: readDiff(process.cwd(), base, head),
    ...(title !== undefined ? { title } : {}),
    target: targetBranch(base),
    coverageDropped: argv.includes('--coverage-dropped'),
    majorFinding: argv.includes('--major-finding'),
  });
  console.log(formatResult(result, argValue(argv, '--format') ?? 'text'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
