// Những file của repo mà AI nhắc tới, đọc ở commit cấu hình (F05 R13, R14). AI hay chép tên file đúng như app đã viết trong tin (`a&amp;b.md`),
// nên tên nào không có thật mới tìm thêm bằng tên đã đổi ngược.
import { type RepoOutlineFile, REPO_OUTLINE_LIMITS, unescapedNames } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';

/** Mọi lần đọc ở đây, để đọc lại khi biết repo đã đổi. */
export const NAMED_FILES_KEY = ['workflow.repoOutline'] as const;

export interface NamedFiles {
  /** `undefined` = chưa đọc xong. */
  files: readonly RepoOutlineFile[] | undefined;
  /** Không đọc được. */
  error: unknown;
  retry(): void;
}

export function useNamedFiles(projectId: string, names: readonly string[]): NamedFiles {
  const engine = useEngine();
  const outline = (paths: readonly string[]) => ({ ...engineQuery(engine, 'workflow.repoOutline', { projectId, paths: [...paths] }), enabled: paths.length > 0, staleTime: 0 });
  // Không lần nhờ nào đưa quá số file này, nên tên thứ 61 trở đi chắc chắn có chỗ sai.
  const asked = [...new Set(names)].slice(0, REPO_OUTLINE_LIMITS.pick);
  const first = useQuery(outline(asked));
  const again = [...new Set(unescapedNames(first.data?.missing ?? []))].filter((p) => !asked.includes(p));
  const second = useQuery(outline(again));
  const failed = [first, second].find((q) => q.isError && !q.isFetching);
  const done = (asked.length === 0 || first.data !== undefined) && (again.length === 0 || second.data !== undefined);
  return {
    files: done ? [...(first.data?.files ?? []), ...(again.length === 0 ? [] : (second.data?.files ?? []))] : undefined,
    error: failed?.error ?? null,
    retry: () => void (first.isError ? first : second).refetch(),
  };
}
