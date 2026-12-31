// Bản nháp của AI có phải là bản sửa của một workflow đang lưu không (F05 R12, AC-05-34; T-05-60): có, khi nó mang `id` của workflow đó.
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { sourceInput, sourceKey } from '../editor/queries.ts';
import type { MyDraft } from '../editor/my-drafts.ts';

export interface SavedVersion {
  /** Chưa biết có hay không. */
  pending: boolean;
  /** null = không có workflow nào mang `id` này, hoặc không đọc được. */
  saved: MyDraft | null;
  /** Lúc đọc được `saved`. */
  readAt: number;
  /** Đọc lại file, trả về `readAt` mới; đọc lỗi thì vẫn là lần trước. */
  refresh(): Promise<number>;
}

export function useSavedVersion(id: string): SavedVersion {
  const engine = useEngine();
  const q = useQuery({
    // Cùng đầu khoá với chữ gốc: file đổi thì đọc lại cả hai.
    queryKey: [...sourceKey(id), 'edit'],
    queryFn: async (): Promise<MyDraft | null> => {
      const { items } = await engine.call('workflow.list', { includeShadowed: true });
      return items.some((w) => w.source === 'user' && w.id === id) ? engine.call('workflow.source', sourceInput(id)) : null;
    },
    enabled: id !== '',
    staleTime: 0,
  });
  return { pending: id !== '' && q.isPending, saved: q.data ?? null, readAt: q.dataUpdatedAt, refresh: () => q.refetch().then((r) => r.dataUpdatedAt) };
}
