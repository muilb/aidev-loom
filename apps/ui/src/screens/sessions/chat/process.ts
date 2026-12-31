// Quy trình có sẵn mà câu đang gõ nhắc tới, để "Soạn workflow" chuyển thành workflow (F05 R13; T-05-50): gõ `@` rồi chọn, hoặc dán đường dẫn.
import { REPO_OUTLINE_LIMITS, type RepoSource } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';

const NONE: readonly RepoSource[] = [];

export function useProcessSources(projectId: string | null): readonly RepoSource[] {
  const engine = useEngine();
  const q = useQuery({ ...engineQuery(engine, 'workflow.repoSources', { projectId: projectId ?? '' }), enabled: projectId !== null });
  return q.data?.files ?? NONE;
}

/** File có đường dẫn đứng riêng thành một từ trong câu. */
export function namedIn(text: string, sources: readonly RepoSource[]): readonly string[] {
  const words = new Set(text.split(/[\s"'`(),;]+/));
  return sources.map((f) => f.path).filter((p) => words.has(p)).slice(0, REPO_OUTLINE_LIMITS.pick);
}

/** Lệnh, skill khớp phần gõ sau `@`, theo tên hoặc đường dẫn; tài liệu đã nằm trong gợi ý file thường. */
export const matching = (prefix: string, sources: readonly RepoSource[]): RepoSource[] => {
  const p = prefix.toLowerCase();
  return sources.filter((f) => f.kind !== 'doc' && (f.name?.toLowerCase().startsWith(p) || f.path.toLowerCase().startsWith(p))).slice(0, 8);
};
