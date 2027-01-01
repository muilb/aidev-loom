// Nhớ kit đi qua AI đã làm tới đâu (F05 R14, AC-05-32; T-05-55). File của kit so bằng mã băm nội dung ở commit cấu hình; không đọc nội dung, không
// đụng workflow đã lưu.
import { ApiFailure, apiError, type WorkflowKitRef, type WorkflowKitState } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import type { RepoPort } from './port.ts';
import { isSource } from './source.ts';
import { createKitStore, type KitFile, type KitRow } from './kit-store.ts';

export function registerKitStateHandlers(router: KernelRouter, port: RepoPort): void {
  const store = createKitStore(router.services);

  /** Mã băm hiện tại của các file; file không có, hay không phải nguồn của kit, thì vắng. */
  async function hashes(sessionId: string, paths: readonly string[]): Promise<Map<string, string>> {
    if (paths.length === 0) return new Map();
    const projectId = store.projectOf(sessionId);
    if (projectId === undefined) throw new ApiFailure(apiError('not_found', 'Không có chat này'));
    const repo = projectId === null ? null : await port.open(projectId);
    const want = new Set(paths);
    return new Map((await repo?.files((p) => want.has(p) && isSource(p)))?.map((f) => [f.path, f.oid]));
  }

  const stateOf = ({ ref, files, items }: KitRow, now: ReadonlyMap<string, string> | null): WorkflowKitState => ({
    ref,
    items,
    changed: now && files.flatMap((f) => (now.get(f.path) === f.oid ? [] : [{ path: f.path, now: now.has(f.path) ? ('changed' as const) : ('missing' as const) }])),
  });
  const same = (a: WorkflowKitRef, b: WorkflowKitRef): boolean => a.stepRunId === b.stepRunId && a.turn === b.turn;
  const find = (ref: WorkflowKitRef): KitRow | undefined => store.of(ref.sessionId).find((k) => same(k.ref, ref));
  function must(ref: WorkflowKitRef): KitRow {
    const row = find(ref);
    if (!row) throw new ApiFailure(apiError('not_found', 'Chưa nhớ danh sách này của chat'));
    return row;
  }
  /** Repo không đọc được thì vẫn trả được phần đã làm. */
  const nowOf = (sessionId: string, kits: readonly KitRow[]): Promise<Map<string, string> | null> =>
    hashes(sessionId, [...new Set(kits.flatMap((k) => k.files.map((f) => f.path)))]).catch(() => null);
  async function read(ref: WorkflowKitRef): Promise<{ kit: WorkflowKitState }> {
    const now = await nowOf(ref.sessionId, [must(ref)]);
    return { kit: stateOf(must(ref), now) };
  }

  router.handle('workflow.kitStates', async ({ sessionId }) => {
    const now = await nowOf(sessionId, store.of(sessionId));
    return { kits: store.of(sessionId).map((k) => stateOf(k, now)) };
  });
  router.handle('workflow.kitStart', async ({ files, items, ...ref }) => {
    if (store.projectOf(ref.sessionId) === undefined) throw new ApiFailure(apiError('not_found', 'Không có chat này'));
    if (find(ref)) return read(ref);
    const now = await hashes(ref.sessionId, files);
    const kept = files.flatMap((path): KitFile[] => { const oid = now.get(path); return oid === undefined ? [] : [{ path, oid }]; });
    if (kept.length < files.length) throw new ApiFailure(apiError('conflict', 'File của kit không còn ở commit cấu hình', { reason: 'kit_changed' }));
    store.add(ref, kept, items.map((id) => ({ id, state: 'todo' })));
    return read(ref);
  });
  router.handle('workflow.kitMark', ({ item, ...ref }) => {
    const { items } = must(ref);
    if (!items.some((i) => i.id === item.id)) throw new ApiFailure(apiError('not_found', 'Danh sách không có mục này'));
    store.setItems(ref, items.map((i) => (i.id === item.id && (i.state !== 'saved' || item.state === 'saved') ? item : i)));
    return read(ref);
  });
  router.handle('workflow.kitContinue', async (ref) => {
    const { files } = must(ref);
    const now = await hashes(ref.sessionId, files.map((f) => f.path));
    // File đã mất thì thôi theo dõi: người dùng đã biết và vẫn chọn làm tiếp, nên không báo lại nữa.
    store.setFiles(ref, files.flatMap(({ path }) => { const oid = now.get(path); return oid === undefined ? [] : [{ path, oid }]; }));
    return read(ref);
  });
}
