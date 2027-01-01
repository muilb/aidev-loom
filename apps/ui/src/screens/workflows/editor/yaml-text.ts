// Sửa đúng một dòng của YAML mà không parse rồi ghi lại (F05 R2; T-05-28): chú thích, thứ tự và cách viết của người dùng giữ nguyên.
// Chỉ đọc vài trường ở cấp ngoài cùng để hiện tên và đặt lại `id`; đúng sai của file là việc của engine (`workflow.validate`).
import type { WorkflowPromptDraft } from '@aidev/contracts';

export interface WorkflowText {
  yaml: string;
  prompts: readonly WorkflowPromptDraft[];
}

export type TopField = 'id' | 'title' | 'description';

interface Found {
  from: number;
  to: number;
  /** null = viết theo cách không đọc nhanh được (khối `|`, nhiều đoạn, trỏ tới neo). */
  value: string | null;
}

const QUOTED = /^(?:"(?:[^"\\]|\\[^])*"|'(?:[^']|'')*')/;
const LINE = /^[^\r\n]*/;
/** Các dòng thụt vào ở dưới là phần còn lại của giá trị; với chữ thường, dòng chú thích thì không. */
const MORE = { block: /^(?:(?:\r?\n[ \t]*)*\r?\n[ \t]+[^\s][^\r\n]*)*/, plain: /^(?:(?:\r?\n[ \t]*)*\r?\n[ \t]+[^\s#][^\r\n]*)*/ };

const sizeOf = (re: RegExp, text: string) => re.exec(text)?.[0].length ?? 0;
/** Neo (`&ten`) và thẻ kiểu (`!!str`) đứng trước giá trị: không phải giá trị, thay giá trị thì giữ lại. */
const PROPS = /^(?:[&!][^\s]*(?:[ \t]+|(?=\r?\n|$)))+/;
/** Từ chỗ đang đứng xuống tới giá trị trong ngoặc viết ở dòng dưới (T-05-63). */
const DOWN = /^(?:\r?\n[ \t]*)*\r?\n[ \t]+(?:[&!][^\s]*[ \t]+)*(?=["'])/;

/** Các dòng của một đoạn nối bằng một dấu cách, như YAML; có dòng trống hay chú thích thì không đọc. */
function folded(lines: string): string | null {
  const parts = lines.split(/\r?\n/).map((l) => l.trim());
  if (parts[0] === '') parts.shift();
  return parts.some((p) => p === '' || p.startsWith('#')) ? null : parts.join(' ') || null;
}

function unquote(raw: string): string | null {
  if (raw.startsWith("'")) return raw.slice(1, -1).replaceAll("''", "'");
  try {
    return JSON.parse(raw) as string;
  } catch {
    return null;
  }
}

function find(yaml: string, key: TopField): Found | null {
  const m = new RegExp(`^(?:\\uFEFF)?(?:"${key}"|'${key}'|${key})[ \\t]*:(?:[ \\t]+|(?=\\r?$))`, 'm').exec(yaml);
  if (!m) return null;
  const start = m.index + m[0].length;
  const after = start + sizeOf(PROPS, yaml.slice(start));
  const from = after + sizeOf(DOWN, yaml.slice(after));
  const rest = yaml.slice(from);
  const quoted = QUOTED.exec(rest)?.[0];
  if (quoted !== undefined) return { from, to: from + quoted.length, value: unquote(quoted) };
  const line = LINE.exec(rest)?.[0] ?? '';
  if (/^[|>]/.test(line)) {
    const block = MORE.block.exec(rest.slice(line.length))?.[0] ?? '';
    return { from, to: from + line.length + block.length, value: /^[|>]-[ \t]*$/.test(line) && (line.startsWith('>') || !/\n.*\n/.test(block)) ? folded(block) : null };
  }
  const comment = line.search(/(?:^|[ \t])#/);
  const text = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
  const more = comment < 0 ? sizeOf(MORE.plain, rest.slice(line.length)) : 0;
  const to = from + (more > 0 ? line.length + more : text.length);
  return { from, to, value: text.startsWith('*') ? null : folded(yaml.slice(from, to)) };
}

/** Giá trị đang viết ở cấp ngoài cùng; không có, hay viết theo cách không đọc nhanh được → null. */
export const readField = (yaml: string, key: TopField): string | null => find(yaml, key)?.value ?? null;

/** Chữ thường khi chắc chắn YAML đọc lại thành đúng chuỗi đó, không thì để trong ngoặc kép (JSON là YAML hợp lệ). */
function scalar(value: string): string {
  const safe = /^\p{L}[\p{L}\p{M}\p{N} ()._-]*$/u.test(value) && !value.endsWith(' ') && !/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(value);
  return safe ? value : JSON.stringify(value);
}

/** Thay giá trị của một trường; file không có trường đó ở cấp ngoài cùng → null. */
export function withField(yaml: string, key: TopField, value: string): string | null {
  const at = find(yaml, key);
  if (!at) return null;
  const gap = /[ \t]/.test(yaml.charAt(at.from - 1)) ? '' : ' ';
  return yaml.slice(0, at.from) + gap + scalar(value) + yaml.slice(at.to);
}

/** `prompt_file: <đường dẫn>` (bước agent) hay `criteria_file` (bước review), viết thành khối hay trong `{ }`. */
const PROMPT_FILE = /((?:^|[\s{,])["']?(?:prompt|criteria)_file["']?[ \t]*:[ \t]*)("(?:[^"\\\r\n]|\\.)*"|'(?:[^'\r\n]|'')*'|[^\s"'#][^\r\n,}\]]*?(?=[ \t]*(?:[,}\]]|[ \t]#|\r?$)))/gm;
/** Windows không phân biệt hoa thường, `\\` với `/` là một. */
export const fileKey = (path: string): string => path.replaceAll('\\', '/').toLowerCase();

const inComment = (yaml: string, at: number) => /(?:^|[ \t])#/.test(yaml.slice(yaml.lastIndexOf('\n', at) + 1, at + 1));

/** Các file prompt mà chữ này trỏ tới, theo thứ tự gặp. */
export function promptRefs(yaml: string): string[] {
  return [...yaml.matchAll(PROMPT_FILE)].flatMap((m) => {
    const raw = m[2] ?? '';
    const path = /^["']/.test(raw) ? unquote(raw) : raw;
    return path === null || inComment(yaml, m.index) ? [] : [path];
  });
}

/** Phần thư mục chung của mọi đường dẫn, gồm cả dấu `/` cuối. */
function sharedDir(paths: readonly string[]): string {
  const dirs = paths.map((p) => p.split('/').slice(0, -1));
  const first = dirs[0] ?? [];
  let n = 0;
  while (n < first.length && dirs.every((d) => d[n] === first[n])) n++;
  return first.slice(0, n).map((part) => `${part}/`).join('');
}

/** Sửa các dòng `prompt_file`, `criteria_file` có tên trong `next` (`fileKey` → đường dẫn mới); giữ kiểu ngoặc đang viết. */
function rewriteRefs(yaml: string, next: ReadonlyMap<string, string>): { yaml: string; moved: ReadonlySet<string> } {
  const moved = new Set<string>();
  const text = yaml.replace(PROMPT_FILE, (whole: string, head: string, raw: string, at: number) => {
    const quote = /^["']/.exec(raw)?.[0];
    const key = fileKey((quote ? unquote(raw) : raw) ?? '');
    const to = next.get(key);
    if (to === undefined || inComment(yaml, at)) return whole;
    moved.add(key);
    // Viết trần thì chỉ tên file có toàn ký tự YAML chắc chắn đọc lại thành đúng chuỗi đó.
    const plain = /^\p{L}[\p{L}\p{M}\p{N} _-]*[./][\p{L}\p{M}\p{N} ._/-]*$/u.test(to) ? to : JSON.stringify(to);
    return head + (quote === '"' ? JSON.stringify(to) : quote === "'" ? `'${to.replaceAll("'", "''")}'` : plain);
  });
  return { yaml: text, moved };
}

export const withPromptPath = (yaml: string, key: string, to: string): string => rewriteRefs(yaml, new Map([[key, to]])).yaml;

/** Dời mọi prompt sang `dir`, sửa các dòng trỏ tới theo. Prompt mà không thấy dòng trỏ tới thì để yên cả hai bên. */
export function movePrompts({ yaml, prompts }: WorkflowText, dir: string): WorkflowText {
  const shared = sharedDir(prompts.map((p) => p.path));
  const next = new Map(prompts.map((p) => [fileKey(p.path), `${dir}/${p.path.slice(shared.length)}`]));
  const { yaml: text, moved } = rewriteRefs(yaml, next);
  return { yaml: text, prompts: prompts.map((p) => (moved.has(fileKey(p.path)) ? { ...p, path: next.get(fileKey(p.path)) ?? p.path } : p)) };
}
