// App tự kiểm danh sách workflow do AI đề xuất (F05 R14, AC-05-30; T-05-54): file nguồn phải có thật ở commit cấu hình của repo, hoặc là file đã
// đính kèm trong chat.
import { attachedNames, kitListProblems, knownName, type WorkflowKitList } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import type { KitChat } from '../ai-draft/draft-context.ts';
import { useNamedFiles } from '../ai-draft/useNamedFiles.ts';

export interface KitListState {
  /** Danh sách với tên file thật, khi tìm thấy. */
  list: WorkflowKitList;
  /** Mỗi chỗ sai một câu, kèm vị trí của mục; null = chưa kiểm xong. */
  errors: readonly { item: number; text: string }[] | null;
  /** File của mục có trong repo; còn lại là file đính kèm. */
  inRepo: ReadonlySet<string>;
  error: unknown;
  retry(): void;
}

export function useKitList(written: WorkflowKitList, { projectId, attached }: KitChat): KitListState {
  const { t } = useTranslation('f05');
  const { files, error, retry } = useNamedFiles(projectId, written.workflows.flatMap((w) => w.files));
  const inRepo = new Set(files?.map((f) => f.path));
  const known = new Set([...inRepo, ...attachedNames(attached)]);
  const list = { workflows: written.workflows.map((w) => ({ ...w, files: w.files.map((f) => knownName(f, known)) })) };
  const problems = files ? kitListProblems(list, known) : null;
  return {
    list,
    errors: problems && problems.map(({ item, reason, name }) => ({ item, text: t(`aiKit.problem.${reason}`, { row: item + 1, name: reason === 'unknown_file' ? visibleCode(name) : visibleName(name) }) })),
    inRepo,
    error,
    retry,
  };
}
