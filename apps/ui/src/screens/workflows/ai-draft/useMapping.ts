// Bảng "bước cũ → bước mới" của bản nháp (F05 R13, AC-05-24; T-05-50): app tự kiểm bằng mục lục đọc ở commit cấu hình, không dựa vào lời AI.
import { mappingProblems, type PreviewStep, REPO_OUTLINE_LIMITS, unusedParts, type UnusedPart, type WorkflowDraftBlock, type WorkflowMapProblem } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';

export interface MappingState {
  /** Mỗi chỗ sai một câu; rỗng khi chưa đọc xong mục lục. */
  errors: readonly string[];
  /** Phần của quy trình cũ không dòng nào nhắc tới. */
  unused: readonly UnusedPart[];
  /** Không đọc được mục lục nên chưa kiểm được. */
  error: unknown;
  retry(): void;
}

export function useMapping(projectId: string, { mapping }: { mapping: Pick<WorkflowDraftBlock, 'map' | 'added' | 'fit'> }, steps: readonly PreviewStep[] | null): MappingState {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const paths = [...new Set(mapping.map.flatMap((r) => r.source?.path ?? []))].slice(0, REPO_OUTLINE_LIMITS.pick);
  const q = useQuery({ ...engineQuery(engine, 'workflow.repoOutline', { projectId, paths }), enabled: paths.length > 0, staleTime: 0 });
  const files = paths.length === 0 ? [] : q.data?.files;
  const say = (p: WorkflowMapProblem): string => {
    if (p.reason === 'step_missing' || p.reason === 'step_unknown') return t(`aiMap.problem.${p.reason}`, { step: visibleName(p.step) });
    if (p.reason === 'fit_overstated') return t('aiMap.problem.fit_overstated', { row: p.row });
    if (p.reason !== 'source_unknown') return t(`aiMap.problem.${p.reason}`);
    const path = visibleCode(p.path);
    return p.heading === undefined ? t('aiMap.problem.file', { row: p.row, path }) : t('aiMap.problem.heading', { row: p.row, path, heading: visibleCode(p.heading) });
  };
  return {
    errors: steps === null || files === undefined ? [] : mappingProblems(mapping, steps.map((s) => s.id), files).map(say),
    unused: files === undefined ? [] : unusedParts(mapping.map, files),
    error: q.isError && !q.isFetching ? q.error : null,
    retry: () => void q.refetch(),
  };
}
