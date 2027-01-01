// Đường dẫn AI ghi trong ghi nhớ (F15 R36, AC-15-41): chỉ để so tên, app không mở file theo đường dẫn này.
import { MEMORY_ENTRY_LIMITS } from '@aidev/contracts';
import { fileIndex, usablePath, Work } from '@aidev/service-memory-retrieval';

/** Trần số bước so glob cho một ghi nhớ; quá trần thì bỏ các đường dẫn còn lại. */
const PATH_WORK = 5_000_000;

/** Đường dẫn trong repo, hoặc null: tuyệt đối, địa chỉ web, có `..`, thuộc `.aidev/`, có ký tự ẩn hay trông như khoá. */
export function repoPath(raw: string): string | null {
  const p = raw.trim().replaceAll('\\', '/').replace(/^(?:\.\/+)+/, '');
  if (!usablePath(p, 500) || p.startsWith('/') || p.startsWith('~') || /^[a-z][\w+.-]*:/i.test(p)) return null;
  const parts = p.split('/');
  return parts.some((s) => s === '..' || s === '.') || parts[0]?.toLowerCase() === '.aidev' ? null : p;
}

/** Giữ đường dẫn dùng được và khớp ít nhất một file trong `files` (mọi đường dẫn ở commit của session), tối đa 20. */
export async function usableNotePaths(paths: readonly string[], files: readonly string[]): Promise<string[]> {
  const index = fileIndex(files);
  const work = new Work(PATH_WORK);
  const out: string[] = [];
  for (const p of new Set(paths.flatMap((x) => repoPath(x) ?? []))) {
    if (out.length === MEMORY_ENTRY_LIMITS.paths) break;
    try {
      if (await index.matches(p, work)) out.push(p);
    } catch {
      break;
    }
  }
  return out;
}
