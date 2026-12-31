// Dữ liệu engine của màn soạn (F05 §6; T-05-28).
import { useQueryClient, type InvalidateOptions, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../../engine/transport.ts';

export const sourceInput = (id: string) => ({ id, source: 'user' as const });
export const sourceKey = (id: string) => ['workflow.source', sourceInput(id)] as const;

/** Bản đang trên đĩa đã được xác nhận chưa; `hash` = chỉ tính khi đĩa còn đúng bản đó. Không đọc được thì coi như chưa. */
export async function isConfirmed(engine: EngineTransport, id: string, hash?: string): Promise<boolean> {
  try {
    if ((await engine.call('workflow.trustInfo', sourceInput(id))).state !== 'trusted') return false;
    return hash === undefined || (await engine.call('workflow.source', sourceInput(id))).hash === hash;
  } catch {
    return false;
  }
}

/** Workflow của người dùng vừa đổi: đọc lại mọi chỗ hiện nó, kể cả hộp Session mới. Xong khi danh sách đã mới. */
export function refreshWorkflows(qc: QueryClient, options?: InvalidateOptions): Promise<void> {
  for (const name of ['workflow.source', 'workflow.preview', 'workflow.trustInfo']) void qc.invalidateQueries({ queryKey: [name] }, options);
  return qc.invalidateQueries({ queryKey: ['workflow.list'] }, options);
}

/** Thư mục của người dùng đổi, từ ngoài app hay từ cửa sổ khác (F05 R10). Bản nháp không bị đụng tới. */
export function useWorkflowsTopic(): void {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(() => engine.subscribe('workflows', () => void refreshWorkflows(qc)), [engine, qc]);
}
