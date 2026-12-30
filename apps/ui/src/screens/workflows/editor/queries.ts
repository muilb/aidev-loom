// Dữ liệu engine của màn soạn (F05 §6; T-05-28).
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export const sourceInput = (id: string) => ({ id, source: 'user' as const });
export const sourceKey = (id: string) => ['workflow.source', sourceInput(id)] as const;

/** Workflow của người dùng vừa đổi: đọc lại mọi chỗ hiện nó, kể cả hộp Session mới. Xong khi danh sách đã mới. */
export function refreshWorkflows(qc: QueryClient): Promise<void> {
  for (const name of ['workflow.source', 'workflow.preview', 'workflow.trustInfo']) void qc.invalidateQueries({ queryKey: [name] });
  return qc.invalidateQueries({ queryKey: ['workflow.list'] });
}

/** Thư mục của người dùng đổi, từ ngoài app hay từ cửa sổ khác (F05 R10). Bản nháp không bị đụng tới. */
export function useWorkflowsTopic(): void {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(() => engine.subscribe('workflows', () => void refreshWorkflows(qc)), [engine, qc]);
}
