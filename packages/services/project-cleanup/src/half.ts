// Thư mục worktree tạo dở trong màn dọn (F10 R9, T-10-44): app dừng khi git đang tạo nên còn dấu, agent chưa chạy trong đó.
import { AidevBranchSchema, type ApiOutput, type HalfWorktreeForeign, IdSchema } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

type Item = ApiOutput<'project.cleanupWorktrees'>['items'][number];
type Db = Pick<KernelServices, 'db'>;
type Repo = Readonly<{ id: string; path: string }>;

export interface HalfWorktreePort {
  /** Lần tạo dở còn dấu của repo này: còn thư mục, hoặc thư mục đã mất mà git vẫn giữ branch hay bản ghi worktree của nó. */
  listHalfWorktrees(req: { repo: string }): Promise<{ sessionId: string; path: string; branch: string; startedAt: number }[]>;
  /** Kiểm như lúc chạy lại session (R1) rồi mới gỡ. `idle` được gọi sau khi đã giữ khoá repo. */
  removeHalfWorktree(req: { repo: string; path: string; idle: () => boolean }): Promise<{ state: 'removed' | 'busy' } | { state: 'foreign'; foreign: HalfWorktreeForeign }>;
}

/** Session chưa kết thúc, hoặc thuộc project khác, thì không phải của lần dọn này. */
function owner({ db }: Db, projectId: string, sessionId: string): { endedAt: number } | 'gone' | 'busy' {
  const s = db.prepare('SELECT project_id AS projectId, ended_at AS endedAt FROM sessions WHERE id = ?').get<{ projectId: string | null; endedAt: number | null }>(sessionId);
  if (s === undefined) return 'gone';
  return s.projectId === projectId && s.endedAt !== null ? { endedAt: s.endedAt } : 'busy';
}

/** Session còn tiếp tục được vẫn có trong danh sách: lần chạy lại cũng gỡ thư mục này rồi tạo mới. */
export async function halfWorktrees(services: Db, port: HalfWorktreePort & { worktreeSize(path: string): Promise<{ exists: boolean; sizeBytes: number | null }> }, row: Repo): Promise<Item[]> {
  const items: Item[] = [];
  for (const h of await port.listHalfWorktrees({ repo: row.path })) {
    const of = owner(services, row.id, h.sessionId);
    if (of === 'busy' || !IdSchema.safeParse(h.sessionId).success || !AidevBranchSchema.safeParse(h.branch).success) continue;
    const size = await port.worktreeSize(h.path);
    const { sessionId, path, branch, startedAt } = h;
    const [unfinished, endedAt] = of === 'gone' ? (['session_gone', startedAt] as const) : (['session_ended', of.endedAt] as const);
    items.push({ sessionId, path, branch, endedAt, unfinished, sizeBytes: size.sizeBytes, removed: false });
  }
  return items;
}

export async function removeHalf(services: Db, port: HalfWorktreePort, row: Repo, { sessionId, path }: Item): Promise<Pick<Item, 'removed' | 'error' | 'foreign'>> {
  const r = await port.removeHalfWorktree({ repo: row.path, path, idle: () => owner(services, row.id, sessionId) !== 'busy' });
  if (r.state === 'foreign') return { removed: false, foreign: r.foreign.path === undefined ? r.foreign : { ...r.foreign, path: r.foreign.path.slice(0, 2000) } };
  return r.state === 'removed' ? { removed: true } : { removed: false, error: 'session_active' };
}
