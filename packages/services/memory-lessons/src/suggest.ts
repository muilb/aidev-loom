// Gợi ý `id`, `type`, `summary` và tag của một bài học (F15 R39). Người dùng sửa được ở màn xem trước, trừ tag `outcome/…`.
import { isWindowsReservedName, MEMORY_ENTRY_LIMITS, MemoryEntryIdSchema, slugify } from '@aidev/contracts';
import { clip } from '@aidev/service-memory-retrieval';
import { mergeTexts } from './entry-text.ts';
import type { LessonNote } from './types.ts';

/** Chừa chỗ cho số chống trùng trong 61 ký tự của `id`. */
const ID_BASE_MAX = 55;

/** Một dòng; ký tự ẩn giữ nguyên để màn xem trước còn hiện ra. */
export const oneLine = (s: string): string => s.replace(/[\t\r\n\u2028\u2029 ]+/g, ' ').trim();

/** Đúng R15 và tạo được file trên Windows (`con.md` thì không). */
export const validId = (id: string): boolean => MemoryEntryIdSchema.safeParse(id).success && !isWindowsReservedName(id);

/** Từ tiêu đề bỏ dấu; không còn chữ Latin thì `lesson-<ngày>-<số>`. `taken` là `id` đã có ở kho và ở lần chốt này. */
export function suggestId(title: string, date: string, taken: ReadonlySet<string>): string {
  const slug = slugify(title, ID_BASE_MAX);
  const named = validId(slug);
  const base = named ? slug : `lesson-${date}`;
  if (named && !taken.has(base)) return base;
  let n = named ? 2 : 1;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export const suggestType = (note: Pick<LessonNote, 'outcome'>): 'pitfall' | 'howto' => (note.outcome === 'failure' ? 'pitfall' : 'howto');

export const suggestSummary = (note: Pick<LessonNote, 'next'>): string => clip(oneLine(note.next), MEMORY_ENTRY_LIMITS.summaryChars);

/** Tag bắt đầu bằng `outcome` là của app: AI hay người gõ vào thì bỏ. */
export function lessonTags(tags: readonly string[], outcome: LessonNote['outcome']): { kept: string[]; cut: number } {
  const own = tags.map(oneLine).filter((t) => t !== '' && !/^outcome/i.test(t.normalize('NFKC')));
  const { kept, cut } = mergeTexts(MEMORY_ENTRY_LIMITS.tags - 1, own);
  return { kept: [...kept, `outcome/${outcome}`], cut };
}
