// Kit đi qua AI đã làm tới đâu (F05 R14, AC-05-32; T-05-56): engine nhớ, màn này chỉ đọc và báo việc vừa làm. Chưa soạn mục nào thì chưa nhớ gì.
import type { WorkflowKitRef, WorkflowKitState } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { kitStatesKey } from './kit-saved.ts';

export type ItemState = { state: 'todo' | 'draft' | 'skipped' } | { state: 'saved'; savedAs: string };

export interface KitProgress {
  /** Đã đọc xong lần đầu, nên biết chắc mục nào đã làm. */
  ready: boolean;
  error: unknown;
  retry(): void;
  of(id: string): ItemState;
  /** File của kit đã đổi hay mất từ lúc bắt đầu danh sách này. */
  changed: NonNullable<WorkflowKitState['changed']>;
  /** Nhớ danh sách nếu chưa nhớ; ném lỗi engine. */
  start(files: readonly string[], items: readonly string[]): Promise<void>;
  /** Tin soạn mục này đã gửi đi. */
  drafting(id: string): Promise<void>;
  /** Bỏ qua một mục hay đưa lại; ném lỗi engine. */
  skip(id: string, on: boolean): Promise<void>;
  keepGoing: { run(): void; pending: boolean; error: unknown };
}

export function useKitProgress(ref: WorkflowKitRef): KitProgress {
  const engine = useEngine();
  const qc = useQueryClient();
  const { sessionId } = ref;
  const key = kitStatesKey(sessionId);
  // File của kit chỉ đổi khi repo có commit mới, thường ở ngoài app: quay lại cửa sổ thì so lại.
  const q = useQuery({ ...engineQuery(engine, 'workflow.kitStates', { sessionId }), staleTime: 0, refetchOnWindowFocus: true });
  // Workflow có thể được lưu ở cửa sổ khác.
  useEffect(() => engine.subscribe('workflows', () => void reread(qc, kitStatesKey(sessionId))), [engine, qc, sessionId]);
  const kits = q.data?.kits ?? [];
  const mine = kits.find((k) => k.ref.stepRunId === ref.stepRunId && k.ref.turn === ref.turn);
  const refresh = () => reread(qc, key);
  const go = useMutation({ mutationFn: () => engine.call('workflow.kitContinue', ref), onSuccess: refresh });
  return {
    ready: q.data !== undefined,
    error: q.isError && !q.isFetching ? q.error : null,
    retry: () => void q.refetch(),
    of(id) {
      // Nhờ AI sửa hay đọc lại kit thì ra danh sách mới: mục đã lưu từ danh sách trước vẫn là đã lưu.
      const saved = kits.flatMap((k) => k.items).find((i) => i.id === id && i.savedAs !== undefined);
      if (saved?.savedAs !== undefined) return { state: 'saved', savedAs: saved.savedAs };
      const state = mine?.items.find((i) => i.id === id)?.state;
      return { state: state === 'draft' || state === 'skipped' ? state : 'todo' };
    },
    changed: mine?.changed ?? [],
    async start(files, items) {
      if (mine === undefined) await engine.call('workflow.kitStart', { ...ref, files: [...files], items: [...new Set(items)] });
    },
    async drafting(id) {
      // Tin đã gửi rồi: không nhớ được thì mục vẫn hiện "Chưa soạn", không báo là gửi lỗi để người dùng khỏi gửi lại.
      await engine.call('workflow.kitMark', { ...ref, item: { id, state: 'draft' } }).catch(() => undefined);
      await refresh();
    },
    async skip(id, on) {
      await engine.call('workflow.kitMark', { ...ref, item: { id, state: on ? 'skipped' : 'todo' } });
      await refresh();
    },
    keepGoing: { run: () => go.mutate(), pending: go.isPending, error: go.error },
  };
}
