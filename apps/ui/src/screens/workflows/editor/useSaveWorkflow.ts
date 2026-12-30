// Lưu workflow của người dùng (F05 R8; T-05-28). Lỗi thì bản nháp ở nguyên trong kho. Mọi việc sau khi lưu nằm trong `mutationFn` nên vẫn
// chạy khi người dùng đã sang workflow khác.
import { WORKFLOW_CHANGED, type ApiOutput } from '@aidev/contracts';
import { useIsMutating, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import { useDraftStore, type DraftStore } from '../../../shell/drafts.ts';
import { myDraftKey, type MyDraft } from './my-drafts.ts';
import { refreshWorkflows, sourceKey } from './queries.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';
import { fileKey } from './yaml-text.ts';

/** Tên file trong `details` của `prompts_mismatch`: mỗi tên một dòng. */
export const fileLines = (names: unknown): string[] => (typeof names === 'string' ? names.split('\n').filter((n) => n !== '') : []);

/**
 * Gửi mọi prompt đang giữ. Bước dùng một prompt đã bị xoá khỏi YAML thì engine nêu đúng file thừa (`extra`): gửi lại không có file đó.
 * Giao diện không parse YAML nên không tự đoán file nào còn dùng.
 */
async function send(engine: EngineTransport, draft: MyDraft): Promise<{ out: ApiOutput<'workflow.save'>; sent: MyDraft }> {
  const save = (d: MyDraft) => engine.call('workflow.save', { yaml: d.yaml, prompts: [...d.prompts], expectedHash: d.hash });
  try {
    return { out: await save(draft), sent: draft };
  } catch (err) {
    const { reason, details } = toApiError(err);
    const extra = new Set(fileLines(details?.['extra']).map(fileKey));
    if (reason !== 'prompts_mismatch' || extra.size === 0 || fileLines(details?.['missing']).length > 0) throw err;
    const sent = { ...draft, prompts: draft.prompts.filter((p) => !extra.has(fileKey(p.path))) };
    return { out: await save(sent), sent };
  }
}

/** Bỏ bản nháp vừa lưu. Đã gõ thêm trong lúc chờ → giữ chữ mới, tính là sửa từ bản vừa lưu. */
function settle(store: DraftStore, id: string, saved: { id: string; hash: string }, before: MyDraft): void {
  const now = store.get(myDraftKey(id)) as MyDraft | undefined;
  if (now === undefined) return;
  if (now === before) return store.clear(myDraftKey(id));
  // Workflow kia đang có bản nháp riêng: không đè.
  if (saved.id !== id && store.get(myDraftKey(saved.id)) !== undefined) return;
  store.clear(myDraftKey(id));
  store.set(myDraftKey(saved.id), { ...now, hash: saved.hash });
}

interface SaveDeps {
  engine: EngineTransport;
  qc: QueryClient;
  store: DraftStore;
  onSaved(id: string): void;
}

async function saveDraft({ engine, qc, store, onSaved }: SaveDeps, id: string, draft: MyDraft, onDisk: boolean): Promise<void> {
  const { out, sent } = await send(engine, onDisk ? draft : { ...draft, hash: null });
  qc.setQueryData(sourceKey(out.id), { yaml: sent.yaml, prompts: [...sent.prompts], hash: out.hash });
  // Chờ danh sách mới rồi mới bỏ bản nháp: bỏ trước thì có lúc workflow không nằm ở đâu và màn mất chỗ đang mở.
  await refreshWorkflows(qc);
  // Mở `id` mới trước khi bỏ bản nháp của `id` cũ: dòng cũ mất theo bản nháp.
  onSaved(out.id);
  settle(store, id, out, draft);
}

export interface SaveWorkflow {
  saving: boolean;
  /** Lần lưu gần nhất ở màn này đã xong và chưa sửa gì thêm. */
  saved: boolean;
  error: unknown;
  save(): void;
  clear(): void;
}

/** `onSaved` nhận `id` vừa lưu; không gọi khi người dùng đã sang chỗ khác. */
export function useSaveWorkflow({ id, onDisk, text, dirty, idChanged }: WorkflowDraftState, onSaved: (id: string) => void): SaveWorkflow {
  const engine = useEngine();
  const qc = useQueryClient();
  const store = useDraftStore();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const key = ['workflow.save', id] as const;
  const mutation = useMutation({ mutationKey: key, mutationFn: (draft: MyDraft) => saveDraft({ engine, qc, store, onSaved: (to) => alive.current && onSaved(to) }, id, draft, onDisk) });
  // Đếm theo khoá: rời workflow rồi quay lại giữa lúc đang lưu thì nút vẫn tắt.
  const saving = useIsMutating({ mutationKey: key }) > 0;
  return {
    saving,
    saved: mutation.isSuccess && !dirty,
    error: mutation.isError ? mutation.error : null,
    save() {
      if (saving || text === null || !dirty || idChanged) return;
      // File trên đĩa mới hơn: đọc lại để "Hoàn tác" ra bản mới. Câu lỗi hiện qua `error`.
      mutation.mutateAsync(text).catch((err: unknown) => void (toApiError(err).reason === WORKFLOW_CHANGED && refreshWorkflows(qc)));
    },
    clear: () => mutation.reset(),
  };
}
