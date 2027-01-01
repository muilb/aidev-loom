// Làm sạch chữ của ghi nhớ trước khi lưu (F15 R36): bỏ khối code, che khoá, rồi mới cắt. Che trước khi cắt, vì nửa cái khoá thì bộ che không nhận ra.
import { MEMORY_NOTE_LIMITS as MAX, MemoryAgentNoteSchema, redactSecrets, type MemoryNoteContent } from '@aidev/contracts';

/** Mở ở đâu cũng tính, kể cả giữa dòng; không có dấu đóng thì bỏ tới hết chữ. */
const CODE_BLOCK = /(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g;

/** Cắt kèm "…", không cắt đôi một ký tự. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}

const clean = (s: string): string => redactSecrets(s.replace(CODE_BLOCK, '\n')).replace(/\n{3,}/g, '\n\n').trim();
const line = (s: string): string => clean(s).replace(/\s+/g, ' ');

/** Đường dẫn trong repo, hoặc null: tuyệt đối, có `..`, thuộc `.aidev/`, hay có khoá thì bỏ. Không kiểm có file hay không. */
export function repoPath(raw: string): string | null {
  const p = raw.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
  if (p === '' || p.length > MAX.path || /^(?:\/|~|[a-z][a-z0-9+.-]*:)|\p{Cc}/iu.test(p)) return null;
  const parts = p.split('/');
  return parts.includes('..') || parts[0]?.toLowerCase() === '.aidev' || redactSecrets(p) !== p ? null : p;
}

/** Tag bắt đầu bằng `outcome` là của app (R39). */
const tagsOf = (tags: readonly string[]): string[] =>
  [...new Set(tags.map((t) => clip(line(t), MAX.tag)).filter((t) => t !== '' && !/^outcome/i.test(t)))].slice(0, MAX.tags);

const pathsOf = (paths: readonly string[]): string[] => [...new Set(paths.map(repoPath).filter((p) => p !== null))].slice(0, MAX.paths);

/** `title` có thể thành rỗng sau khi bỏ khối code: bên gọi tự quyết. */
export function cleanContent(c: MemoryNoteContent): MemoryNoteContent {
  const text = (s: string) => clip(clean(s), MAX.text);
  return { outcome: c.outcome, title: clip(line(c.title), MAX.title), what: text(c.what), why: text(c.why), next: text(c.next), paths: pathsOf(c.paths), tags: tagsOf(c.tags) };
}

/** Ghi nhớ trong output của bước, đã làm sạch. null = output không có `notes`; mục sai khuôn hay không còn tiêu đề thì bỏ. */
export function agentNotes(output: unknown): MemoryNoteContent[] | null {
  const list = (output as { structured?: { notes?: unknown } | null } | null | undefined)?.structured?.notes;
  if (!Array.isArray(list)) return null;
  return list.flatMap((item) => {
    const r = MemoryAgentNoteSchema.safeParse(item);
    const note = r.success ? cleanContent(r.data) : null;
    return note && note.title !== '' ? [note] : [];
  });
}
