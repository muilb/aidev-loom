// Danh sách của màn Workflows (F05 R1): `workflow.list({projectId, includeShadowed: true})`, cả dòng bị che để có nhãn
// "ghi đè" ở hai dòng (AC-05-08). Đọc theo project lỗi → đọc lại không kèm project để nhóm built-in vẫn hiện, lỗi chỉ báo
// ở nhóm project (T-05-04; plan F05 §9).
import type { WorkflowSkipped, WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

export const catalogKey = (projectId: string | null) => ['workflow.list', 'shadowed', projectId] as const;

export interface WorkflowCatalog {
  /** `undefined` = đang đọc hoặc lỗi toàn bộ. */
  items: readonly WorkflowSummary[] | undefined;
  /** Lỗi đọc cả danh sách (không có nhóm nào để hiện). */
  error: unknown;
  /** Lỗi đọc workflow của project: nhóm project báo lỗi, nhóm khác vẫn hiện. */
  projectError: unknown;
  /** File workflow của người dùng và của project bị bỏ qua (02 §3.9b); đọc project lỗi thì chỉ còn của người dùng. */
  skipped: readonly WorkflowSkipped[];
  retry(): void;
}

const NONE: readonly WorkflowSkipped[] = [];

/** `fresh`: đọc lại mỗi lần gắn (tab Workflows của project: `.aidev/` và bản fetch đổi ngoài app), như `useProjectConfig`. */
export function useWorkflowCatalog(projectId: string | null, { fresh = false }: { fresh?: boolean } = {}): WorkflowCatalog {
  const engine = useEngine();
  const read = (id: string | null) => () => engine.call('workflow.list', { includeShadowed: true, ...(id === null ? {} : { projectId: id }) });
  const main = useQuery({ queryKey: catalogKey(projectId), queryFn: read(projectId), ...(fresh ? { staleTime: 0 } : {}) });
  const fallback = useQuery({ queryKey: catalogKey(null), queryFn: read(null), enabled: projectId !== null && main.isError });
  if (projectId === null || !main.isError) {
    return { items: main.data?.items, error: main.error, projectError: null, skipped: main.data?.skipped ?? NONE, retry: () => void main.refetch() };
  }
  return {
    items: fallback.data?.items,
    error: fallback.error,
    projectError: main.error,
    skipped: fallback.data?.skipped ?? NONE,
    retry: () => {
      void main.refetch();
      if (fallback.isError) void fallback.refetch();
    },
  };
}
