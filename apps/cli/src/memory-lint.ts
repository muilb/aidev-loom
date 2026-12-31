// `aidev-cli memory lint [--project <path>] [--at <commit>]` (F15 R21, AC-15-28; T-15-13). Chỉ đọc git: không mở engine, không cần
// `AIDEV_HOME`, không mạng, không LLM. Đọc ở commit, không đọc file chưa commit.
// Mã thoát: 0 = không có lỗi (có thể có cảnh báo); 1 = có lỗi lint, hoặc không đọc được kho; 2 = tham số sai, không có commit.
import { redactSecrets } from '@aidev/contracts';
import { lintMemoryAt, type MemoryLintAt, MemoryLintError } from '@aidev/engine-host';
import { ArgsError, USAGE } from './args.ts';

const EXIT = { ok: 0, failed: 1, input: 2 } as const;
type Issue = MemoryLintAt['issues'][number];

export interface MemoryLintArgs {
  project: string;
  at: string;
}

export const isMemoryLint = (argv: readonly string[]): boolean => argv[0] === 'memory' && argv[1] === 'lint';

/** `argv` gồm cả `memory lint`. */
export function parseMemoryLintArgs(argv: readonly string[]): MemoryLintArgs {
  const out: MemoryLintArgs = { project: '.', at: 'HEAD' };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (a !== '--project' && a !== '--at') throw new ArgsError(`${a.startsWith('--') ? 'tham số lạ' : 'thừa tham số'}: ${a}\n${USAGE}`);
    const v = rest[++i];
    if (v === undefined || v === '') throw new ArgsError(`${a} thiếu giá trị`);
    out[a === '--project' ? 'project' : 'at'] = v;
  }
  return out;
}

/**
 * Chữ của repo không điều khiển được terminal hay CI: bỏ ký tự điều khiển (kể cả xuống dòng), ký tự ẩn và ký tự đảo chiều; che secret;
 * tách `##[…` / `##vso[…`, vì log của GitHub Actions và Azure Pipelines coi đó là lệnh dù đứng giữa dòng.
 */
export const plain = (s: string): string => redactSecrets(s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')).replace(/##(?=\w*\[)/g, '# #');

const line = (i: Issue): string =>
  plain(`${i.severity === 'error' ? 'lỗi' : 'cảnh báo'} ${i.file ?? '-'} [${i.code}]${i.field === null ? '' : ` ${i.field}`}: ${i.message}`);

export function renderLint(r: MemoryLintAt): string[] {
  const at = `commit ${r.sha.slice(0, 12)}`;
  if (r.treeHash === null) return [`Không có .aidev/memory ở ${at}: không có gì để kiểm`];
  const errors = r.issues.filter((i) => i.severity === 'error').length;
  return [...r.issues.map(line), `Memory ở ${at}: ${r.units} mục hợp lệ, ${errors} lỗi, ${r.issues.length - errors} cảnh báo`];
}

export async function runMemoryLint(argv: readonly string[], io: { out(line: string): void; err(line: string): void }): Promise<number> {
  const fail = (error: string, message: string, code: number): number => {
    io.err(JSON.stringify({ error, message: plain(message) }));
    return code;
  };
  try {
    const { project, at } = parseMemoryLintArgs(argv);
    const report = await lintMemoryAt(project, at);
    for (const l of renderLint(report)) io.out(l);
    return report.issues.some((i) => i.severity === 'error') ? EXIT.failed : EXIT.ok;
  } catch (err) {
    if (err instanceof ArgsError) return fail('invalid_args', err.message, EXIT.input);
    const message = err instanceof Error ? err.message : String(err);
    return err instanceof MemoryLintError ? fail(err.code, message, EXIT.input) : fail('memory_unreadable', message, EXIT.failed);
  }
}
