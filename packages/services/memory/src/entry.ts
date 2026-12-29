// Một file trong `.aidev/memory/` → mục đã kiểm (F15 R15, R18, R20; T-15-03). Nội dung file là dữ liệu của repo, bán tin
// cậy: lỗi chỉ nêu trường và lý do (tối đa một số dòng), không trích nội dung; message của `yaml` / zod không được dùng lại.
import { memoryBodyIssue, MemoryFrontmatterSchema, memoryWikiLinks, redactSecrets, type MemoryFrontmatter, type MemoryLintIssue } from '@aidev/contracts';
import { Lexer, parse, Parser, YAMLParseError } from 'yaml';

/** Kho memory nhóm trong repo (R2). */
export const MEMORY_DIR = '.aidev/memory';

/**
 * Trần của frontmatter (spec không nêu): mục đúng schema sâu nhất 5 và dưới 3 000 từ tố. Đếm trước khi `yaml` dựng cây, vì
 * phần dựng cây đệ quy theo độ sâu (vài KB `- - - …` mất cả giây rồi tràn stack) và so khoá trùng theo bình phương.
 */
export const FRONTMATTER_LIMITS = { depth: 12, tokens: 5000 } as const;
/** Số lỗi giữ lại cho mỗi file. */
const ISSUES_PER_FILE = 10;

export interface TeamEntry {
  path: string;
  frontmatter: MemoryFrontmatter;
  /** Thân đã bỏ khoảng trắng hai đầu, xuống dòng `\n`. */
  body: string;
  /** `related` rồi `[[id]]` trong thân, không trùng, không gồm chính nó; **chưa** kiểm có tồn tại (lint R21 cần cả link hỏng). */
  links: string[];
}

/** Chữ của repo (tên file) trong thông báo: bỏ ký tự điều khiển, ký tự ẩn và ký tự đảo chiều, cắt ngắn. */
export const cleanText = (s: string, max: number): string => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').slice(0, max);

/** Lỗi định dạng của một file, đúng dạng `issues` của `memory.lint`. Tên file đã che secret; `id` trông như khoá thì bỏ trống. */
export const formatIssue = (file: string, message: string, o: { field?: string; unitId?: string; code?: MemoryLintIssue['code'] } = {}): MemoryLintIssue => ({
  severity: 'error', code: o.code ?? 'invalid_format', file: cleanText(redactSecrets(file), 500), unitId: o.unitId === undefined || redactSecrets(o.unitId) !== o.unitId ? null : o.unitId, field: o.field ? o.field.slice(0, 200) : null, message: message.slice(0, 500),
});

function tooComplex(yaml: string): boolean {
  const cst = new Parser();
  let tokens = 0;
  for (const lexeme of new Lexer().lex(yaml)) {
    for (const _ of cst.next(lexeme));
    if (++tokens > FRONTMATTER_LIMITS.tokens || cst.stack.length > FRONTMATTER_LIMITS.depth) return true;
  }
  return false;
}

/**
 * Schema `failsafe`: mọi giá trị là chữ đúng như người viết, nên `sha: 1234567`, `sha: 12e4567` hay `title: 2024` không bị đổi
 * thành số; chỉ `pr` là số. Không nhận alias (`maxAliasCount: 0`): mục memory không cần, và alias lồng nhau nở theo cấp số nhân.
 */
function parseFrontmatter(yaml: string): { data: unknown } | { error: string } {
  if (tooComplex(yaml)) return { error: 'Frontmatter lồng quá sâu hoặc quá nhiều phần tử' };
  const number = (key: unknown, v: unknown) => (key === 'pr' && typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v);
  try {
    return { data: parse(yaml, number, { schema: 'failsafe', maxAliasCount: 0, logLevel: 'error' }) as unknown };
  } catch (err) {
    if (err instanceof ReferenceError) return { error: 'Frontmatter không được dùng alias YAML (*tên)' };
    const line = err instanceof YAMLParseError ? err.linePos?.[0].line : undefined;
    // Cộng dòng `---` mở đầu.
    return { error: line === undefined ? 'Frontmatter YAML không đọc được' : `Frontmatter YAML không đọc được (dòng ${line + 1})` };
  }
}

const RULES: Readonly<Record<string, string>> = {
  summary_one_line: 'Phải nằm trên một dòng',
  sources_required: 'Bắt buộc có ít nhất một nguồn (trừ type: moc)',
  source_empty: 'Cần ít nhất một trong session, pr, sha, doc, wiki',
};

type ZodIssue = NonNullable<ReturnType<typeof MemoryFrontmatterSchema.safeParse>['error']>['issues'][number];

function reason(i: ZodIssue): string {
  switch (i.code) {
    case 'invalid_type': return `Thiếu hoặc sai kiểu (cần ${i.expected})`;
    case 'too_big': return `Vượt giới hạn ${String(i.maximum)}`;
    case 'too_small': return 'Không được để trống';
    case 'unrecognized_keys': return `Có ${i.keys.length} trường lạ`;
    case 'invalid_value': return `Chỉ nhận: ${i.values.join(', ')}`;
    case 'custom': return RULES[i.message] ?? 'Không hợp lệ';
    default: return 'Sai định dạng';
  }
}

/** `[[id]]` trong thân (R20), bỏ phần nằm trong code (Obsidian không coi là link; `[[ -f x ]]` của shell). */
export function bodyLinks(body: string): string[] {
  const text = body.replace(/^ {0,3}(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^ {0,3}\1|$(?![\s\S]))/gm, '').replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, ' ');
  // Cắt theo `]]` rồi chỉ đưa phần từ `[[` cuối cho biểu thức của contracts: thời gian tuyến tính với `[[[[[…`.
  const links = text.split(']]').slice(0, -1).flatMap((s) => {
    const at = s.lastIndexOf('[[');
    // `\|` là cách viết bí danh trong bảng markdown.
    return at < 0 ? [] : memoryWikiLinks(`${s.slice(at)}]]`).map((id) => id.replace(/\\$/, ''));
  });
  return [...new Set(links)];
}

/** Đường dẫn dùng được: `.aidev/memory/**\/<tên>.md`, không ký tự điều khiển / ẩn, `\`, byte không phải UTF-8 hay đoạn `.` / `..`. */
const ENTRY_PATH = /^\.aidev\/memory\/(?:[^/]+\/)*([^/]+)\.md$/;
const BAD_PATH = /[\p{Cc}\p{Cf}\u2028\u2029\\\ufffd]|\/\.{1,2}\//u;

/** Kiểm một file. Sai → chỉ có lỗi, không có mục (R18). `id` trùng giữa các file kiểm ở `team-source.ts`. */
export function parseEntry(path: string, text: string): { entry: TeamEntry } | { issues: MemoryLintIssue[] } {
  const fail = (message: string, field?: string) => ({ issues: [formatIssue(path, message, field === undefined ? {} : { field })] });
  const name = path.length <= 500 && !BAD_PATH.test(path) ? ENTRY_PATH.exec(path)?.[1] : undefined;
  if (name === undefined) return fail('Đường dẫn không dùng được cho mục memory');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/.exec(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'));
  if (!m) return fail('Thiếu frontmatter (khối YAML giữa hai dòng ---)');
  const yaml = parseFrontmatter(m[1] ?? '');
  if ('error' in yaml) return fail(yaml.error);
  const parsed = MemoryFrontmatterSchema.safeParse(yaml.data);
  if (!parsed.success) return { issues: parsed.error.issues.slice(0, ISSUES_PER_FILE).map((i) => formatIssue(path, reason(i), { field: i.path.join('.') })) };
  const frontmatter = parsed.data;
  if (frontmatter.id !== name) return fail('Phải trùng tên file', 'id');
  const body = (m[2] ?? '').trim();
  if (memoryBodyIssue(frontmatter.type, body) !== null) return fail(`Thân vượt ${frontmatter.type === 'moc' ? '8 KB' : '2 KB'}`, 'body');
  const links = [...new Set([...frontmatter.related, ...bodyLinks(body)])].filter((id) => id !== frontmatter.id);
  return { entry: { path, frontmatter, body, links } };
}
