// Plugin snapshot (F06 R2b, ADR-004 B2; T-06-26): chép `.claude/commands|skills/**` + CLAUDE.md ở commit cấu hình, làm sạch
// mọi `.md` (lớp 1, luôn bật). `engine-host` đọc git, lọc tên file, ghi thư mục và điền khe `plugin` của lõi.
import { createHash } from 'node:crypto';
export const SHELL_DISABLED = '[aidev: shell nhúng đã bị tắt]';
const KEEP_KEYS = new Set(['name', 'description', 'argument-hint']);
const SOURCES = ['.claude/commands/', '.claude/skills/'];
const FORBIDDEN = /(^|\/)(settings[^/]*\.json|\.mcp\.json|hooks\/|agents\/)/i;
const EOF = '(?![\\s\\S])';
// Fence mở bằng ```! / ~~~! → cả khối; `!` + n backtick … n backtick (lồng được). Thiếu đóng → tới hết file (fail-closed). `!$ARGUMENTS`, `!$1`: tham số thay vào có thể mang backtick.
const SHELL = new RegExp(`(?<=^|\\n)[ \\t]*(\`{3,}|~{3,})!.*(?:(?:\\n[\\s\\S]*?)?\\n[ \\t]*\\1[ \\t]*(?=\\r?\\n|${EOF})|[\\s\\S]*)|!(\`+)[\\s\\S]*?(?:\\2|${EOF})|!(?=\\$(?:ARGUMENTS|\\d))`, 'g');
export type PluginChangeKind = 'shell_disabled' | 'frontmatter_key_removed' | 'file_dropped';
/** Một thay đổi của lớp làm sạch, ghi vào manifest (ADR-004 §2); `line` theo file gốc, bắt đầu 1. */
export interface PluginChange { file: string; line: number; kind: PluginChangeKind; detail?: string }
export interface PluginEntry { path: string; data: Uint8Array }
/** `files`: đường dẫn trong thư mục plugin (`commands/…`, `skills/…`); `hash`: SHA-256 cho khe hash plugin của snapshot. */
export interface PluginSnapshot { configSha: string; files: PluginEntry[]; projectInstructions: string | null; changes: PluginChange[]; hash: string }
/** Đọc blob dưới các đường dẫn / tiền tố ở một commit (engine-host nối `adapters/git`); `sha` không có → null. */
export interface PluginTreeReader { readFiles(root: string, sha: string, prefixes: readonly string[]): Promise<PluginEntry[] | null> }
const drop = (file: string, changes: PluginChange[], detail: string): null => (changes.push({ file, line: 0, kind: 'file_dropped', detail }), null);
/** Làm sạch một `.md`: frontmatter chỉ giữ `name`, `description`, `argument-hint`; mọi shell nhúng → placeholder; hỏng → null. */
export function sanitizeMarkdown(file: string, text: string, changes: PluginChange[]): string | null {
  const lines = text.replace(/^\uFEFF+/, '').split('\n');
  const removed = new Set<number>();
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
    if (end < 0) return drop(file, changes, 'frontmatter không đóng');
    removed.add(0).add(end);
    let key = '';
    for (let i = 1; i < end; i++) {
      const l = lines[i] ?? '';
      if (/\r(?!$)/.test(l)) return drop(file, changes, 'frontmatter hỏng'); // YAML coi `\r` đơn là xuống dòng
      const m = /^([A-Za-z0-9_-]+)[ \t]*:(?:[ \t]|\r?$)/.exec(l);
      if (m) key = m[1] ?? '';
      else if (!/^([ \t]|#|- |\r?$)/.test(l)) return drop(file, changes, 'frontmatter hỏng');
      if (m && !KEEP_KEYS.has(key)) changes.push({ file, line: i + 1, kind: 'frontmatter_key_removed', detail: key });
      if (!KEEP_KEYS.has(key)) removed.add(i);
    }
    // Giữ hai dòng rào khi còn khoá, hay khi thân bắt đầu bằng `---` (nếu bỏ thì đoạn đó thành frontmatter).
    if (removed.size < end + 1 || /^\uFEFF*---/.test(lines[end + 1] ?? '')) { removed.delete(0); removed.delete(end); }
  }
  const kept = lines.map((_, i) => i).filter((i) => !removed.has(i));
  const body = kept.map((i) => lines[i]).join('\n');
  let at = 0, line = 0; // đếm dòng một lượt: file nhiều shell nhúng không thành O(n²)
  return body.replace(SHELL, (_m, ...a: unknown[]) => {
    for (const off = a.at(-2) as number; at < off; at++) if (body.charCodeAt(at) === 10) line++;
    changes.push({ file, line: (kept[line] ?? -1) + 1, kind: 'shell_disabled' });
    return SHELL_DISABLED;
  });
}
export const pluginHash = (files: readonly PluginEntry[], instructions: string | null): string => files.reduce(
  (h, f) => h.update(`\0${f.path}\0${f.data.length}\0`).update(f.data), createHash('sha256').update(JSON.stringify(instructions))).digest('hex');
/** Chọn file (ADR-004 §1), làm sạch `.md`, tính hash; tất định theo nội dung, không theo thứ tự đầu vào. */
export function buildPluginSnapshot(configSha: string, entries: readonly PluginEntry[]): PluginSnapshot {
  const changes: PluginChange[] = [];
  const files: PluginEntry[] = [];
  let projectInstructions: string | null = null;
  for (const e of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const root = e.path === 'CLAUDE.md';
    if (!root && !SOURCES.some((s) => e.path.startsWith(s))) continue;
    if (FORBIDDEN.test(e.path) || e.path.split('/').some((s) => s === '' || s === '.' || s === '..')) { drop(e.path, changes, 'không chép'); continue; }
    if (!e.path.toLowerCase().endsWith('.md')) { files.push({ path: e.path.slice(8), data: e.data }); continue; }
    let text: string | null;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(e.data); } catch { text = drop(e.path, changes, 'không phải UTF-8'); }
    if (text !== null) text = sanitizeMarkdown(e.path, text, changes);
    if (text === null) continue;
    if (root) projectInstructions = text;
    else files.push({ path: e.path.slice(8), data: new TextEncoder().encode(text) });
  }
  return { configSha, files, projectInstructions, changes, hash: pluginHash(files, projectInstructions) };
}
export const createPluginSnapshot = (git: PluginTreeReader) => ({
  snapshot: async (root: string, sha: string): Promise<PluginSnapshot | null> => { const e = await git.readFiles(root, sha, [...SOURCES, 'CLAUDE.md']); return e && buildPluginSnapshot(sha, e); },
});
