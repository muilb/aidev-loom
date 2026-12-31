// Bảng "bước cũ → bước mới" của bản nháp (F05 R13, AC-05-24; T-05-50): app tự kiểm bằng mục lục đọc ở commit cấu hình, không dựa vào lời AI.
import { knownName, mappingProblems, type PreviewStep, unusedParts, type UnusedPart, type WorkflowDraftBlock, type WorkflowMapProblem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { useNamedFiles } from './useNamedFiles.ts';

export interface MappingState {
  /** Các dòng của bảng, tên file là tên thật khi tìm thấy. */
  map: WorkflowDraftBlock['map'];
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
  const { files, error, retry } = useNamedFiles(projectId, mapping.map.flatMap((r) => r.source?.path ?? []));
  const known = new Set(files?.map((f) => f.path));
  const map = mapping.map.map((r) => (r.source ? { ...r, source: { ...r.source, path: knownName(r.source.path, known) } } : r));
  const say = (p: WorkflowMapProblem): string => {
    if (p.reason === 'step_missing' || p.reason === 'step_unknown') return t(`aiMap.problem.${p.reason}`, { step: visibleName(p.step) });
    if (p.reason === 'fit_overstated') return t('aiMap.problem.fit_overstated', { row: p.row });
    if (p.reason !== 'source_unknown') return t(`aiMap.problem.${p.reason}`);
    const path = visibleCode(p.path);
    return p.heading === undefined ? t('aiMap.problem.file', { row: p.row, path }) : t('aiMap.problem.heading', { row: p.row, path, heading: visibleCode(p.heading) });
  };
  return {
    map,
    errors: steps === null || files === undefined ? [] : mappingProblems({ ...mapping, map }, steps.map((s) => s.id), files).map(say),
    unused: files === undefined ? [] : unusedParts(map, files),
    error,
    retry,
  };
}
