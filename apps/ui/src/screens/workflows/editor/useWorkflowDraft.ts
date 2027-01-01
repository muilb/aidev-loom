// Trạng thái của một workflow đang soạn (F05 R2, R8; T-05-28), tách khỏi phần hiện. Kiểm lỗi khi gõ, tab file prompt, hộp hỏi khi file đổi
// và chạy thử (T-05-29 đến T-05-32) đọc `text` và gọi `edit` / `reload` ở đây, không giữ bản riêng.
import { workflowDraftHashInput } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { myDraftKey, type MyDraft } from './my-drafts.ts';
import { pruned } from './opened-prompts.ts';
import { isConfirmed, sourceInput, sourceKey } from './queries.ts';
import { readField, type WorkflowText } from './yaml-text.ts';

/** Không kể thứ tự prompt: tạo file mới thì nó đứng cuối, còn engine trả theo thứ tự trong YAML. */
const same = (a: WorkflowText, b: WorkflowText) => workflowDraftHashInput(a) === workflowDraftHashInput(b);

type DraftPatch = Partial<Omit<MyDraft, 'hash'>>;

export interface WorkflowDraftState {
  id: string;
  /** Bản đang hiện: bản nháp, không có thì bản trên đĩa. null = chưa đọc xong. */
  text: MyDraft | null;
  /** Bản trên đĩa đọc gần nhất; null = chưa đọc được hoặc chưa có file. */
  disk: MyDraft | null;
  dirty: boolean;
  /** Danh sách có file của workflow này. */
  onDisk: boolean;
  /** Bỏ bản nháp là mất hẳn: chưa lưu lần nào, hoặc file không còn. */
  neverSaved: boolean;
  /** Có bản nháp mà file trên đĩa đã khác bản nó sửa từ đó (T-05-31). */
  diskChanged: boolean;
  /** `id` trong YAML khác `id` của bản đã lưu: engine sẽ từ chối. */
  idChanged: boolean;
  error: unknown;
  retry(): void;
  /** Hàm thì nhận bản mới nhất, dùng khi vừa chờ engine; trả null = không đổi gì. */
  edit(patch: DraftPatch | ((now: MyDraft) => DraftPatch | null)): void;
  /** Bỏ bản nháp, về bản trên đĩa. */
  reset(): void;
}

export function useWorkflowDraft(id: string, onDisk: boolean): WorkflowDraftState {
  const engine = useEngine();
  const store = useDraftStore();
  const key = myDraftKey(id);
  const source = useQuery({ queryKey: sourceKey(id), queryFn: () => engine.call('workflow.source', sourceInput(id)), enabled: onDisk, staleTime: 0 });
  const disk: MyDraft | null = onDisk ? (source.data ?? null) : null;
  const draft = useSyncExternalStore(store.subscribe, () => store.get(key) as MyDraft | undefined);
  // Cửa sổ khác vừa lưu đúng chữ này → hết bản nháp.
  const stale = draft !== undefined && disk !== null && same(draft, disk);
  useEffect(() => {
    if (stale) store.clear(key);
  }, [store, key, stale]);
  const dirty = draft !== undefined && !stale;
  // Hỏi từ lúc mở: sau đó file có đổi hay mất thì vẫn biết bản đang sửa bắt đầu từ bản đã xác nhận.
  const base = (dirty ? draft : disk)?.hash ?? null;
  const confirmed = useQuery({ queryKey: ['workflow.trustInfo', 'base', id, base], queryFn: () => isConfirmed(engine, id, base ?? undefined), enabled: base !== null, gcTime: 0 }).data;
  useEffect(() => {
    if (dirty && confirmed === true && draft.base === undefined) store.set(key, { ...draft, base: 'confirmed' });
  }, [store, key, confirmed, dirty, draft]);
  const text = dirty ? draft : disk;
  const typed = text === null ? null : readField(text.yaml, 'id');
  return {
    id, text, disk, dirty, onDisk,
    neverSaved: dirty && (draft.hash === null || !onDisk),
    diskChanged: dirty && disk !== null && draft.hash !== disk.hash,
    idChanged: onDisk && text !== null && text.hash !== null && typed !== null && typed !== id,
    error: disk === null && source.isError ? source.error : null,
    retry: () => void source.refetch(),
    edit(patch) {
      const now = (store.get(key) as MyDraft | undefined) ?? disk;
      if (now === null) return;
      const change = typeof patch === 'function' ? patch(now) : patch;
      if (change === null) return;
      const next = pruned({ ...now, ...change }, disk);
      if (disk !== null && same(next, disk)) store.clear(key);
      else store.set(key, next);
    },
    reset: () => store.clear(key),
  };
}
