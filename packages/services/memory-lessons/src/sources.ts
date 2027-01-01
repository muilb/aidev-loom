// Nguồn của một bài học (F15 R15, R39, AC-15-42). Engine đã điền thì dùng; không thì lấy đường dẫn của ghi nhớ; người chốt thêm được một nguồn.
// Link gõ vào chỉ được đọc như chữ: không mở, không tải.
import { type MemoryLessonEdit, PrUrlInputSchema, repoKey, type SourceRef } from '@aidev/contracts';
import { repoPath } from './paths.ts';
import type { LessonChoice, LessonStamp } from './types.ts';

const PR_LINK = /^(https:\/\/.+?)\/(?:-\/)?(?:pull|pulls|pull-requests|pullrequest|merge_requests)\/(\d{1,9})(?:[/?#]|$)/i;

/** Đường dẫn có trong repo ở commit base. `/` ở cuối hay mẫu như `src/**\/*.ts` thì lấy thư mục đứng trước phần mẫu; mẫu ở ngay gốc repo thì không có. */
function docSource(text: string, files: readonly string[] | undefined): SourceRef | null {
  const doc = repoPath(text)?.replace(/(?:^|\/)[^/]*\*.*$/, '').replace(/\/+$/, '');
  return doc && (files === undefined || files.some((f) => f === doc || f.startsWith(`${doc}/`))) ? { doc } : null;
}

/** Link PR của chính repo này → số PR; đường dẫn có trong repo → `doc`. null = không phải cả hai. */
export function typedSource(text: string, { remote = null, files }: NonNullable<LessonStamp['repo']> = {}): SourceRef | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text.trim())) {
    const m = PR_LINK.exec(text.trim());
    const pr = Number(m?.[2] ?? 0);
    if (!PrUrlInputSchema.safeParse(text.trim()).success || pr === 0) return null;
    return remote !== null && repoKey(remote) !== repoKey(m?.[1] ?? null) ? null : { pr };
  }
  return docSource(text, files);
}

export function lessonSources({ note, source }: Pick<LessonChoice, 'note' | 'source'>, repo: LessonStamp['repo']): SourceRef[] {
  const own = note.sources.length > 0 ? note.sources : note.paths.flatMap((p) => docSource(p, repo?.files) ?? []);
  const typed = source === undefined ? null : typedSource(source, repo);
  return typed === null ? [...own] : [...own, typed];
}

/** Phần sửa ở màn xem trước, lưu cùng ghi nhớ, thành phần tương ứng của `LessonChoice`. */
export function fromEdit(edit: MemoryLessonEdit | null | undefined): Omit<LessonChoice, 'key' | 'note' | 'conflicts'> {
  const { target, ...rest } = edit ?? {};
  return target === undefined ? rest : { ...rest, action: { kind: target.action, id: target.id } };
}
