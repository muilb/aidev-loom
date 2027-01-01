// Làm sạch chữ của ghi nhớ trước khi lưu (F15 R36): bỏ khối code, che khoá, rồi mới cắt. Che trước khi cắt, vì nửa cái khoá thì bộ che không nhận ra.
import { ApiFailure, apiError, MEMORY_ENTRY_LIMITS, MEMORY_NOTE_LIMITS as MAX, MemoryAgentNoteSchema, type MemoryLessonEdit, redactSecrets, type MemoryNoteContent } from '@aidev/contracts';
import { repoPath, typedSource } from '@aidev/service-memory-lessons';

/** Mở ở đâu cũng tính, kể cả giữa dòng; không có dấu đóng thì bỏ tới hết chữ. */
const CODE_BLOCK = /(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g;

/** Khối code viết bằng thụt lề: các dòng lùi từ 4 dấu cách hay một tab, đứng đầu hoặc sau một dòng trống. */
const INDENTED = /(^|\n[ \t]*\n)(?:(?: {4}|\t)[^\n]*(?:\n|$)| {0,3}\n(?= {4}|\t))+/g;

/** Cắt kèm "…", không cắt đôi một ký tự. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}

const clean = (s: string): string => redactSecrets(s.replace(/\r\n?/g, '\n').replace(CODE_BLOCK, '\n').replace(INDENTED, '$1')).replace(/\n{3,}/g, '\n\n').trim();
const line = (s: string): string => clean(s).replace(/\s+/g, ' ');

/** Tag bắt đầu bằng `outcome` là của app (R39). */
const tagsOf = (tags: readonly string[]): string[] =>
  [...new Set(tags.map((t) => clip(line(t), MAX.tag)).filter((t) => t !== '' && !/^outcome/i.test(t)))].slice(0, MAX.tags);

const pathsOf = (paths: readonly string[]): string[] => [...new Set(paths.map(repoPath).filter((p) => p !== null))].slice(0, MAX.paths);

/** `title` có thể thành rỗng sau khi bỏ khối code: bên gọi tự quyết. */
export function cleanContent(c: MemoryNoteContent): MemoryNoteContent {
  const text = (s: string) => clip(clean(s), MAX.text);
  return { outcome: c.outcome, title: clip(line(c.title), MAX.title), what: text(c.what), why: text(c.why), next: text(c.next), paths: pathsOf(c.paths), tags: tagsOf(c.tags) };
}

const invalid = (field: string, code: string): never => {
  throw new ApiFailure(apiError('validation_failed', 'Ghi nhớ không hợp lệ (F15 R36)', { fieldErrors: { [field]: code } }));
};

/** Chữ người gõ, ở máy này hay của sprint: cũng bỏ khối code và che khoá, nhưng đường dẫn sai hay tiêu đề thành rỗng thì báo, không lặng lẽ bỏ. */
export function userContent(c: MemoryNoteContent): MemoryNoteContent {
  if (c.paths.some((p) => repoPath(p) === null)) invalid('paths', 'not_in_repo');
  const content = cleanContent(c);
  return content.title === '' ? invalid('title', 'required') : content;
}

/** Phần sửa lưu cùng ghi nhớ. Tóm tắt được làm sạch như các ô chữ khác. Nguồn theo cùng luật với đường dẫn, hoặc là link PR; link của repo khác hay file không còn thì bản xem trước mới biết. */
export function userLesson(lesson: MemoryLessonEdit): MemoryLessonEdit {
  const { source } = lesson;
  if (source !== undefined && (typedSource(source) === null || redactSecrets(source) !== source)) invalid('source', 'bad_source');
  if (lesson.summary === undefined) return lesson;
  const summary = clip(line(lesson.summary), MEMORY_ENTRY_LIMITS.summaryChars);
  return summary === '' ? invalid('summary', 'required') : { ...lesson, summary };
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
