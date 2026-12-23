// `aidev-cli verify --base <commit> --head <commit> [--format md|json] [--strict-memory]` cho CI của nhóm (01 §6.5; F15 R21, AC-15-28,
// AC-15-29; T-15-14). Bản Phase 2 chỉ có phần memory (Q1-F15-3); đầu ra nói rõ phần chưa kiểm. Chỉ đọc git: không engine, không
// `AIDEV_HOME`, không mạng. Head là nội dung PR của người khác nên mọi chữ lấy từ repo đều được làm sạch trước khi in.
// Mã thoát: 0 = đạt (có thể có cảnh báo); 1 = không đạt; 2 = tham số sai; 4 = không kiểm được (thiếu commit hay object, git lỗi).
import { redactSecrets } from '@aidev/contracts';
import { type MemoryVerify, MemoryLintError, verifyMemoryAt } from '@aidev/engine-host';
import { ArgsError, USAGE } from './args.ts';
import { plain } from './memory-lint.ts';

const EXIT = { ok: 0, failed: 1, input: 2 } as const;
/** Chưa có kết luận: CI không được coi là đạt, cũng không phải lỗi của PR. Không dùng 3 (`EXIT_WAITING_APPROVAL`). */
export const EXIT_UNVERIFIED = 4;
/** Số dòng mỗi danh sách trong `md` (comment GitHub tối đa 65 536 ký tự); `json` luôn đủ. */
const MD_ROWS = 50;
const NOT_CHECKED = {
  policy: 'policy trên diff', config_change: 'thay đổi cấu hình khác trong .aidev/ (policy, guards, checks, project, roles, workflows)', provenance: 'nguồn gốc commit và PR',
} as const;
const STATUS = { A: 'thêm', M: 'sửa', D: 'xoá', T: 'đổi loại' } as const;
const KIND: Readonly<Record<string, string>> = { '120000': ' (symlink)', '160000': ' (submodule)' };

export interface VerifyArgs {
  base: string;
  head: string;
  project: string;
  format: 'md' | 'json';
  strictMemory: boolean;
}

/** `argv` gồm cả `verify`. */
export function parseVerifyArgs(argv: readonly string[]): VerifyArgs {
  const out: Partial<VerifyArgs> & Pick<VerifyArgs, 'project' | 'format' | 'strictMemory'> = { project: '.', format: 'md', strictMemory: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--strict-memory') {
      out.strictMemory = true;
      continue;
    }
    if (a !== '--base' && a !== '--head' && a !== '--project' && a !== '--format') throw new ArgsError(`${a.startsWith('--') ? 'tham số lạ' : 'thừa tham số'}: ${a}\n${USAGE}`);
    // Biến CI chưa đặt thành chuỗi rỗng: báo lỗi, không so với commit khác.
    const v = argv[++i];
    if (v === undefined || v === '') throw new ArgsError(`${a} thiếu giá trị`);
    if (a !== '--format') out[a.slice(2) as 'base' | 'head' | 'project'] = v;
    else if (v === 'md' || v === 'json') out.format = v;
    else throw new ArgsError(`--format phải là md hoặc json: ${v}`);
  }
  const { base, head } = out;
  if (base === undefined || head === undefined) throw new ArgsError(`thiếu ${base === undefined ? '--base' : '--head'}\n${USAGE}`);
  return { ...out, base, head };
}

export interface VerifyResult extends MemoryVerify {
  passed: boolean;
  errors: number;
}

function judge(v: MemoryVerify, strictMemory: boolean): VerifyResult {
  const errors = v.lint.issues.filter((i) => i.severity === 'error').length;
  return { ...v, errors, passed: errors === 0 && !(strictMemory && v.changes.length > 0) };
}

/**
 * Chữ của repo thành inline code của markdown: trong đó HTML, link, mention và `#123` đều không có tác dụng. Dấu mở / đóng dài hơn mọi
 * chuỗi backtick bên trong nên nội dung không đóng sớm được; chữ chỉ có một dòng vì `plain` bỏ xuống dòng.
 */
function code(s: string): string {
  const text = plain(s);
  const fence = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  return `${fence} ${text} ${fence}`;
}

function rows<T>(items: readonly T[], one: (item: T) => string): string[] {
  const more = items.length - MD_ROWS;
  return [...items.slice(0, MD_ROWS).map((i) => `- ${one(i)}`), ...(more > 0 ? [`- … và ${more} dòng nữa (xem đủ bằng \`--format json\`)`] : [])];
}

export function renderVerifyMd(r: VerifyResult): string[] {
  const { base, changes, lint } = r;
  const review = changes.length === 0
    ? ['Không có thay đổi trong `.aidev/memory` giữa base và head.']
    : [`**Cần người review memory**: ${changes.length} đường dẫn trong \`.aidev/memory\` khác giữa base và head.`, '', ...rows(changes, (c) => `${STATUS[c.status]}${KIND[c.newMode] ?? ''} ${code(c.path)}`)];
  const found = lint.treeHash === null
    ? ['Lint: head không có `.aidev/memory`, không có gì để kiểm.']
    : [
      `Lint ở head: ${lint.units} mục hợp lệ, ${r.errors} lỗi, ${lint.issues.length - r.errors} cảnh báo.`,
      ...(lint.issues.length === 0 ? [] : ['', ...rows(lint.issues, (i) => `${i.severity === 'error' ? '**lỗi**' : 'cảnh báo'} \`${i.code}\` ${code(i.file ?? '-')}: ${code(i.field === null ? i.message : `${i.field}: ${i.message}`)}`)]),
    ];
  return [
    `## aidev verify (chỉ phần memory): ${r.passed ? 'đạt' : 'không đạt'}`, '',
    `Base \`${base}\`, head \`${lint.sha}\`.`, '',
    `**Chưa kiểm**: ${Object.values(NOT_CHECKED).join('; ')}.`, '',
    '### Memory', '', ...review, '', ...found,
  ];
}

/** Một object JSON. Chữ của repo chỉ bị che secret; ký tự điều khiển, ẩn, đảo chiều và `##[` viết dạng `\uXXXX` nên giữ đúng giá trị mà in ra terminal vẫn an toàn. */
export function renderVerifyJson(r: VerifyResult): string {
  const { base, changes, lint } = r;
  const body = {
    result: r.passed ? 'passed' : 'failed', base, head: lint.sha, checked: ['memory'], notChecked: Object.keys(NOT_CHECKED),
    memory: {
      needsReview: changes.length > 0,
      changes: changes.map((c) => ({ ...c, path: redactSecrets(c.path) })),
      treeHash: lint.treeHash, units: lint.units, errors: r.errors, warnings: lint.issues.length - r.errors, issues: lint.issues,
    },
  };
  const escape = (s: string): string => [...Array(s.length).keys()].map((i) => `\\u${s.charCodeAt(i).toString(16).padStart(4, '0')}`).join('');
  // Xuống dòng của chính JSON là ký tự điều khiển duy nhất nằm ngoài chuỗi.
  return JSON.stringify(body, null, 2).replace(/(?!\n)[\p{Cc}\p{Cf}\u2028\u2029]/gu, escape).replace(/(##\w*)\[/g, (_m, head: string) => `${head}\\u005b`);
}

export async function runVerify(argv: readonly string[], io: { out(line: string): void; err(line: string): void }): Promise<number> {
  const fail = (error: string, message: string, exit: number): number => {
    io.err(JSON.stringify({ error, message: plain(message) }));
    return exit;
  };
  try {
    const args = parseVerifyArgs(argv);
    const r = judge(await verifyMemoryAt(args.project, args), args.strictMemory);
    io.out(args.format === 'json' ? renderVerifyJson(r) : renderVerifyMd(r).join('\n'));
    return r.passed ? EXIT.ok : EXIT.failed;
  } catch (err) {
    if (err instanceof ArgsError) return fail('invalid_args', err.message, EXIT.input);
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof MemoryLintError) return fail(err.code, `${message}; CI clone nông thì cần lấy cả base và head (GitHub Actions: fetch-depth: 0)`, EXIT_UNVERIFIED);
    return fail('memory_unreadable', message, EXIT_UNVERIFIED);
  }
}
