// Cổng bảo mật (03 §5): quét secret trong file git theo dõi (kể cả file mới chưa add).
// Bổ sung cho `pnpm audit --prod`. Không thay thế công cụ chuyên dụng (gitleaks) — có thể thêm trong CI sau.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitTrackedFiles } from './lib/files.ts';

export const PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'Anthropic API key', re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: 'OpenAI API key', re: /sk-(proj-)?[A-Za-z0-9]{32,}/ },
  { name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|github_pat_[A-Za-z0-9_]{50,}/ },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Private key', re: /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Bearer literal', re: /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{30,}/i },
  { name: 'Generic secret assignment', re: /\b(TYPESAFE_API_KEY|AIMLAPI_API_KEY|ANTHROPIC_API_KEY|OPENAI_API_KEY|CODEX_API_KEY)\s*[=:]\s*(['"][A-Za-z0-9._-]{16,}['"]|[A-Za-z0-9_-]{16,}\s*$)/ },
];

const SKIP = /\.(png|jpe?g|gif|ico|webp|pdf|zip|exe|dll|node|woff2?|ttf)$|(^|\/)pnpm-lock\.yaml$/;
/** Dòng có đánh dấu này được bỏ qua (chỉ dùng cho fixture giả có chủ đích, kèm lý do). */
export const ALLOW_MARK = 'secret-scan:allow';

export function scanText(text: string): { line: number; name: string }[] {
  const hits: { line: number; name: string }[] = [];
  text.split('\n').forEach((l, i) => {
    if (l.includes(ALLOW_MARK)) return;
    for (const p of PATTERNS) if (p.re.test(l)) hits.push({ line: i + 1, name: p.name });
  });
  return hits;
}

function main(): void {
  const root = process.cwd();
  let found = 0;
  for (const f of gitTrackedFiles(root)) {
    if (SKIP.test(f)) continue;
    const abs = path.join(root, f);
    if (!fs.existsSync(abs) || fs.statSync(abs).size > 5 * 1024 * 1024) continue;
    for (const h of scanText(fs.readFileSync(abs, 'utf8'))) {
      console.error(`✘ ${f}:${h.line} — nghi là ${h.name}`);
      found++;
    }
  }
  if (found) process.exit(1);
  console.log('✔ secret-scan xanh');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
