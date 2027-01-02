// Lưu workflow của người dùng (F05 R8; T-05-28). Lỗi thì bản nháp ở nguyên trong kho. Mọi việc sau khi lưu nằm trong `mutationFn` nên vẫn
// chạy khi người dùng đã sang workflow khác.
import { ApiFailure, apiError, WORKFLOW_CHANGED, type ApiOutput } from '@aidev/contracts';
import { useIsMutating, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import { useDraftStore, type DraftStore } from '../../../shell/drafts.ts';
import { markKitSaved } from '../ai-kit/kit-saved.ts';
import { myDraftKey, type MyDraft } from './my-drafts.ts';
import { openedToSend } from './opened-prompts.ts';
import { promptFiles, sentPrompts } from './prompt-files.ts';
import { isConfirmed, refreshWorkflows, sourceInput, sourceKey } from './queries.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';
import { fileKey, promptRefs, type WorkflowText } from './yaml-text.ts';

/** Tên file trong `details` của `prompts_mismatch`: mỗi tên một dòng. */
export const fileLines = (names: unknown): string[] => (typeof names === 'string' ? names.split('\n').filter((n) => n !== '') : []);

const keysIn = (names: unknown): Set<string> => new Set(fileLines(names).map(fileKey));

const REFUSED: Record<string, RefusedPrompt['why']> = { workflow_exists: 'exists', [WORKFLOW_CHANGED]: 'changed', prompt_in_use: 'inUse' };

export interface RefusedPrompt {
  path: string;
  /** `exists`: đã có trên đĩa mà chưa mở; `changed`: khác bản đã mở; `inUse`: workflow khác đang dùng. */
  why: 'exists' | 'changed' | 'inUse';
}

/** File prompt làm lần lưu bị từ chối; lỗi khác, hay lỗi về file workflow → null. */
export function refusedPrompt(error: unknown): RefusedPrompt | null {
  if (error === null) return null;
  const { reason, details } = toApiError(error);
  const why = REFUSED[reason ?? ''];
  const [path] = fileLines(details?.['file']);
  return why === undefined || path === undefined || /\.ya?ml$/i.test(path) ? null : { path, why };
}

/** Lưu thì mất chữ người dùng đã gõ trong các file này, vì workflow không còn trỏ tới: phải hỏi trước. */
export class UnusedPromptsError extends Error {
  readonly paths: readonly string[];
  constructor(paths: readonly string[]) {
    super('unused_prompts');
    this.paths = paths;
  }
}

/** Bản trên đĩa chưa được xác nhận: phải cho xem hết chữ sẽ lưu rồi mới lưu (F05 R14, INV-21). */
export class UnconfirmedError extends Error {
  readonly text: WorkflowText;
  constructor(text: WorkflowText) {
    super('unconfirmed');
    this.text = text;
  }
}

interface SaveInput {
  draft: MyDraft;
  disk: MyDraft | null;
  /** Các file mà người dùng đồng ý bỏ chữ đã gõ. */
  drop: readonly string[];
  /** Bản mà người dùng đã xem hết và xác nhận. */
  confirmed: MyDraft | null;
}

/**
 * Gửi các prompt mà YAML trỏ tới, kèm file không còn dùng nhưng có chữ vừa gõ. Giao diện không parse YAML nên engine mới là bên quyết định
 * file nào thiếu, file nào thừa (`prompts_mismatch`, chưa ghi gì): thừa mà có chữ vừa gõ thì hỏi, còn lại thì gửi lại đúng danh sách đó.
 */
async function send(engine: EngineTransport, { draft, disk, drop }: SaveInput): Promise<{ out: ApiOutput<'workflow.save'>; sent: MyDraft }> {
  const dropped = new Set(drop.map(fileKey));
  const files = promptFiles(draft, disk);
  const typed = new Set(files.filter((f) => f.typed && !dropped.has(f.key)).map((f) => f.key));
  const wanted = new Set(sentPrompts(draft, disk, dropped).map((p) => fileKey(p.path)));
  const save = async (keep: (key: string) => boolean) => {
    const sent = { yaml: draft.yaml, hash: draft.hash, prompts: draft.prompts.filter((p) => keep(fileKey(p.path))) };
    const opened = openedToSend(draft, disk, sent.prompts);
    return { out: await engine.call('workflow.save', { yaml: sent.yaml, prompts: sent.prompts, expectedHash: sent.hash, ...(opened.length > 0 ? { opened } : {}) }), sent };
  };
  try {
    return await save((key) => wanted.has(key));
  } catch (err) {
    const { reason, details } = toApiError(err);
    const [missing, extra] = [keysIn(details?.['missing']), keysIn(details?.['extra'])];
    const held = new Set(files.filter((f) => f.text !== null).map((f) => f.key));
    if (reason !== 'prompts_mismatch' || missing.size + extra.size === 0 || [...missing].some((key) => !held.has(key))) throw err;
    const lost = files.filter((f) => extra.has(f.key) && typed.has(f.key));
    if (lost.length > 0) throw new UnusedPromptsError(lost.map((f) => f.path));
    return save((key) => missing.has(key) || (wanted.has(key) && !extra.has(key)));
  }
}

/**
 * Bỏ bản nháp vừa lưu. Đã gõ thêm trong lúc chờ → giữ chữ mới, tính là sửa từ bản vừa lưu; prompt đã bỏ khi lưu mà không ai đụng lại thì
 * không giữ.
 */
function settle(store: DraftStore, id: string, saved: { id: string; hash: string }, before: MyDraft, sent: MyDraft): void {
  const now = store.get(myDraftKey(id)) as MyDraft | undefined;
  if (now === undefined) return;
  if (now === before) return store.clear(myDraftKey(id));
  // Workflow kia đang có bản nháp riêng: không đè.
  if (saved.id !== id && store.get(myDraftKey(saved.id)) !== undefined) return;
  const keep = new Set([...sent.prompts.map((p) => p.path), ...promptRefs(now.yaml)].map(fileKey));
  const prompts = now.prompts.filter((p) => keep.has(fileKey(p.path)) || !before.prompts.some((b) => b.path === p.path && b.text === p.text));
  store.clear(myDraftKey(id));
  // File đã mở giờ thuộc bản vừa lưu.
  const opened = now.opened?.filter((o) => !sent.prompts.some((p) => fileKey(p.path) === fileKey(o.path)));
  store.set(myDraftKey(saved.id), { ...now, prompts, opened, hash: saved.hash, base: 'confirmed' });
}

interface SaveDeps {
  engine: EngineTransport;
  qc: QueryClient;
  store: DraftStore;
  onSaved(id: string): void;
}

const diskChanged = (details?: { file: string }) => new ApiFailure(apiError('conflict', 'File đã đổi trên đĩa', { reason: WORKFLOW_CHANGED, ...(details ? { details } : {}) }));

/**
 * Trước khi hỏi xác nhận: file workflow, hay file prompt đã mở, đổi trên đĩa thì xác nhận xong engine cũng từ chối. Người dùng phải biết file đã
 * đổi trước khi đọc và xác nhận, nên báo luôn với đúng lỗi của engine. Đổi sau lúc này thì engine từ chối khi ghi.
 */
async function assertDiskUnchanged(engine: EngineTransport, id: string, { draft, disk, drop }: SaveInput, onDisk: boolean): Promise<void> {
  const orNull = (err: unknown) => {
    if (toApiError(err).code === 'not_found') return null;
    throw err;
  };
  if (onDisk && draft.hash !== null && (await engine.call('workflow.source', sourceInput(id)).catch(orNull))?.hash !== draft.hash) throw diskChanged();
  for (const { path, hash } of openedToSend(draft, disk, sentPrompts(draft, disk, new Set(drop.map(fileKey))))) {
    const now = await engine.call('workflow.promptFile', { path }).catch(orNull);
    // Đĩa đã có đúng chữ sẽ lưu thì engine cũng cho qua.
    if (now?.hash !== hash && now?.text !== draft.prompts.find((p) => fileKey(p.path) === fileKey(path))?.text) throw diskChanged({ file: path });
  }
}

async function saveDraft({ engine, qc, store, onSaved }: SaveDeps, id: string, input: SaveInput, onDisk: boolean): Promise<void> {
  const { draft, drop, confirmed } = input;
  if (confirmed !== draft && (draft.base === 'unconfirmed' || (draft.base === undefined && draft.hash !== null && !(await isConfirmed(engine, id))))) {
    await assertDiskUnchanged(engine, id, input, onDisk);
    // Mọi file đang giữ, không chỉ file `promptRefs` thấy: engine có thể đòi thêm file ở `prompts_mismatch`.
    throw new UnconfirmedError({ yaml: draft.yaml, prompts: draft.prompts.filter((p) => !drop.some((path) => fileKey(path) === fileKey(p.path))) });
  }
  const { out, sent } = await send(engine, onDisk ? input : { ...input, draft: { ...draft, hash: null } });
  qc.setQueryData(sourceKey(out.id), { yaml: sent.yaml, prompts: [...sent.prompts], hash: out.hash });
  // Chờ danh sách mới rồi mới bỏ bản nháp: bỏ trước thì có lúc workflow không nằm ở đâu và màn mất chỗ đang mở.
  await refreshWorkflows(qc);
  // Mở `id` mới trước khi bỏ bản nháp của `id` cũ: dòng cũ mất theo bản nháp.
  onSaved(out.id);
  settle(store, id, out, draft, sent);
  if (draft.fromChat) await markKitSaved(engine, qc, draft.fromChat, out.id);
}

export interface SaveWorkflow {
  saving: boolean;
  /** Lần lưu gần nhất ở màn này đã xong và chưa sửa gì thêm. */
  saved: boolean;
  error: unknown;
  /** Các file phải hỏi trước khi lưu; null = không có gì để hỏi. */
  unused: readonly string[] | null;
  save(): void;
  /** Lưu và bỏ chữ đã gõ của các file `unused`. */
  saveWithoutUnused(): void;
  /** Chữ phải cho xem trước khi lưu; null = không có gì để xác nhận. */
  unconfirmed: WorkflowText | null;
  /** Đã xem hết: lưu đúng bản đó. */
  confirm(): void;
  clear(): void;
}

/** `onSaved` nhận `id` vừa lưu; không gọi khi người dùng đã sang chỗ khác. */
export function useSaveWorkflow({ id, onDisk, text, disk, dirty, idChanged }: WorkflowDraftState, onSaved: (id: string) => void): SaveWorkflow {
  const engine = useEngine();
  const qc = useQueryClient();
  const store = useDraftStore();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const key = ['workflow.save', id] as const;
  const mutation = useMutation({ mutationKey: key, mutationFn: (input: SaveInput) => saveDraft({ engine, qc, store, onSaved: (to) => alive.current && onSaved(to) }, id, input, onDisk) });
  // Đếm theo khoá: rời workflow rồi quay lại giữa lúc đang lưu thì nút vẫn tắt.
  const saving = useIsMutating({ mutationKey: key }) > 0;
  const unused = mutation.error instanceof UnusedPromptsError ? mutation.error.paths : null;
  const unconfirmed = mutation.error instanceof UnconfirmedError ? mutation.error.text : null;
  const last = mutation.variables;
  const run = (drop: readonly string[], confirmed: MyDraft | null = last?.confirmed ?? null) => {
    if (saving || text === null || !dirty || idChanged) return;
    // File trên đĩa mới hơn: đọc lại để "Hoàn tác" ra bản mới. Câu lỗi hiện qua `error`.
    mutation.mutateAsync({ draft: text, disk, drop, confirmed }).catch((err: unknown) => void (toApiError(err).reason === WORKFLOW_CHANGED && refreshWorkflows(qc)));
  };
  return {
    saving, unused, unconfirmed,
    saved: mutation.isSuccess && !dirty,
    error: mutation.isError && unused === null && unconfirmed === null ? mutation.error : null,
    save: () => run([]),
    saveWithoutUnused: () => run(unused ?? []),
    confirm: () => last && run(last.drop, last.draft),
    clear: () => mutation.reset(),
  };
}
