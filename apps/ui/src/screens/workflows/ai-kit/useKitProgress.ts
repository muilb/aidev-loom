// Kit đi qua AI đã làm tới đâu (F05 R14, AC-05-32; T-05-56): engine nhớ, màn này chỉ đọc và báo việc vừa làm. Chưa soạn mục nào thì chưa nhớ gì.
import type { ApiOutput, WorkflowKitRef, WorkflowKitState } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../../engine/transport.ts';
import { reread } from '../../../engine/reread.ts';
import { NAMED_FILES_KEY } from '../ai-draft/useNamedFiles.ts';
import { wasKitItemAsked } from './kit-asked.ts';
import { kitStatesKey } from './kit-saved.ts';

/** `gone`: đã lưu, nhưng workflow đó đã bị xoá nên soạn lại được. */
export type ItemState = { state: 'todo' | 'skipped' } | { state: 'draft'; gone?: true } | { state: 'saved'; savedAs: string };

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
  /** Đọc lại ngay tiến độ và các file có thật: engine vừa báo file của kit không còn. */
  recheck(): Promise<unknown>;
  /** `then`: chạy khi câu báo kit đã đổi vừa hết. */
  keepGoing: { run(then: () => void): void; pending: boolean; error: unknown };
}

/** Đọc tiến độ cùng lúc với danh sách workflow, để không có lúc nào một bên mới một bên cũ. `list` null = chưa cần, hoặc không đọc được. */
async function readKits(engine: EngineTransport, sessionId: string): Promise<{ kits: WorkflowKitState[]; list: ApiOutput<'workflow.list'> | null }> {
  const { kits } = await engine.call('workflow.kitStates', { sessionId });
  const anySaved = kits.some((k) => k.items.some((i) => i.savedAs !== undefined));
  return { kits, list: anySaved ? await engine.call('workflow.list', { includeShadowed: true }).catch(() => null) : null };
}

/** Workflow của người dùng còn đó. Không đọc được danh sách, hay file còn mà hỏng, thì coi là còn: không mời soạn lại việc đã xong. */
function exists(list: ApiOutput<'workflow.list'> | null, id: string): boolean {
  const broken = list?.skipped?.some((s) => [`${id}.yaml`, `${id}.yml`].includes(s.file.split(/[\\/]/).at(-1) ?? ''));
  return list === null || broken === true || list.items.some((w) => w.id === id && w.source === 'user');
}

export function useKitProgress(ref: WorkflowKitRef): KitProgress {
  const engine = useEngine();
  const qc = useQueryClient();
  const { sessionId } = ref;
  const key = kitStatesKey(sessionId);
  // File của kit chỉ đổi khi repo có commit mới, thường ở ngoài app: quay lại cửa sổ thì so lại.
  const q = useQuery({ queryKey: key, queryFn: () => readKits(engine, sessionId), staleTime: 0, refetchOnWindowFocus: true });
  // Workflow có thể được lưu ở cửa sổ khác.
  useEffect(() => engine.subscribe('workflows', () => void reread(qc, kitStatesKey(sessionId))), [engine, qc, sessionId]);
  const kits = q.data?.kits ?? [];
  const mine = kits.find((k) => k.ref.stepRunId === ref.stepRunId && k.ref.turn === ref.turn);
  const refresh = () => reread(qc, key);
  // File đã mất thì mục dựa vào nó phải bị khoá, nên đọc lại cả danh sách file có thật.
  const recheck = () => Promise.all([refresh(), reread(qc, NAMED_FILES_KEY)]);
  const go = useMutation({ mutationFn: () => engine.call('workflow.kitContinue', ref), onSuccess: recheck });
  /** Nhờ AI sửa hay đọc lại kit thì ra danh sách mới: mục cũ giữ dấu "đang soạn", "đã bỏ qua" của danh sách gần nhất có nó. */
  const marked = (id: string) => (mine ?? kits.findLast((k) => k.items.some((i) => i.id === id)))?.items.find((i) => i.id === id)?.state;
  return {
    ready: q.data !== undefined,
    error: q.isError && !q.isFetching ? q.error : null,
    retry: () => void q.refetch(),
    of(id) {
      // Nhờ AI sửa hay đọc lại kit thì ra danh sách mới: mục đã lưu từ danh sách trước vẫn là đã lưu.
      const saved = kits.flatMap((k) => k.items).flatMap((i) => (i.id === id && i.savedAs !== undefined ? [i.savedAs] : []));
      const savedAs = saved.findLast((w) => exists(q.data?.list ?? null, w));
      if (savedAs !== undefined) return { state: 'saved', savedAs };
      if (saved.length > 0) return { state: 'draft', gone: true };
      const state = marked(id);
      return { state: state === 'draft' || state === 'skipped' ? state : 'todo' };
    },
    changed: mine?.changed ?? [],
    async start(files, items) {
      if (mine !== undefined) return;
      await engine.call('workflow.kitStart', { ...ref, files: [...files], items: [...new Set(items)] });
      for (const id of new Set(items)) {
        const state = marked(id);
        // Chỉ là dấu cho dễ theo dõi: không chép sang được thì mục hiện "Chưa soạn", không chặn việc đang làm.
        if (state === 'draft' || state === 'skipped') await engine.call('workflow.kitMark', { ...ref, item: { id, state } }).catch(() => undefined);
      }
    },
    async drafting(id) {
      // Tin đã gửi rồi: không nhớ được thì mục vẫn hiện "Chưa soạn", không báo là gửi lỗi để người dùng khỏi gửi lại.
      await engine.call('workflow.kitMark', { ...ref, item: { id, state: 'draft' } }).catch(() => undefined);
      await refresh();
    },
    async skip(id, on) {
      await engine.call('workflow.kitMark', { ...ref, item: { id, state: on ? 'skipped' : (await wasKitItemAsked(engine, sessionId, id)) ? 'draft' : 'todo' } });
      await refresh();
    },
    recheck,
    keepGoing: { run: (then) => go.mutate(undefined, { onSuccess: then }), pending: go.isPending, error: go.error },
  };
}
