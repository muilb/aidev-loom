// App tự kiểm danh sách workflow do AI đề xuất (F05 R14, AC-05-30; T-05-54): file nguồn phải có thật ở commit cấu hình của repo, hoặc là file đã
// đính kèm trong chat.
import { attachedNames, kitListProblems, REPO_OUTLINE_LIMITS, type WorkflowKitList } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import type { KitChat } from '../ai-draft/draft-context.ts';

export interface KitListState {
  /** Mỗi chỗ sai một câu, kèm vị trí của mục; null = chưa kiểm xong. */
  errors: readonly { item: number; text: string }[] | null;
  /** File của mục có trong repo; còn lại là file đính kèm. */
  inRepo: ReadonlySet<string>;
  error: unknown;
  retry(): void;
}

export function useKitList(list: WorkflowKitList, { projectId, attached }: KitChat): KitListState {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  // Một kit không quá số file này, nên file thứ 61 trở đi chắc chắn có chỗ sai.
  const paths = [...new Set(list.workflows.flatMap((w) => w.files))].slice(0, REPO_OUTLINE_LIMITS.pick);
  const q = useQuery({ ...engineQuery(engine, 'workflow.repoOutline', { projectId, paths }), staleTime: 0 });
  const inRepo = new Set(q.data?.files.map((f) => f.path));
  const problems = q.data ? kitListProblems(list, new Set([...inRepo, ...attachedNames(attached)])) : null;
  return {
    errors: problems && problems.map(({ item, reason, name }) => ({ item, text: t(`aiKit.problem.${reason}`, { row: item + 1, name: reason === 'unknown_file' ? visibleCode(name) : visibleName(name) }) })),
    inRepo,
    error: q.isError && !q.isFetching ? q.error : null,
    retry: () => void q.refetch(),
  };
}
