// Session `running` / `queued` của cả app, cho hộp Thoát (F16 R18, T-16-25). `session.tree` không có chat (F01 R2) và cả
// hai query đều phân trang, nên đọc hết trang của từng thư mục và của `chat.list`: bỏ sót một session là nó bị gián đoạn
// thay vì tạm dừng. Không import electron.
import type { EngineApi, SessionNode } from '@aidev/contracts';

export interface ActiveSession {
  id: string;
  title: string;
  state: 'running' | 'queued';
}

type AnySession = { id: string; title: string; state: string };

function collect(out: Map<string, ActiveSession>, list: readonly AnySession[]): void {
  for (const { id, title, state } of list) if (state === 'running' || state === 'queued') out.set(id, { id, title, state });
}

export async function listActiveSessions(engine: Pick<EngineApi, 'call'>): Promise<ActiveSession[]> {
  const out = new Map<string, ActiveSession>();
  // Gốc có thể chỉ hiện để giữ ngữ cảnh cho con khớp bộ lọc: xét trạng thái của từng node.
  const roots = (nodes: readonly SessionNode[]): void => nodes.forEach((n) => collect(out, [n, ...(n.children ?? [])]));
  const tree = await engine.call('session.tree', { filter: 'running' });
  const folders = [{ id: null as string | null, ...tree.loose }, ...tree.projects.map((p) => ({ id: p.project.id, roots: p.roots, nextCursor: p.nextCursor }))];
  for (const folder of folders) {
    roots(folder.roots);
    let cursor = folder.nextCursor;
    while (cursor !== null) {
      const next = await engine.call('session.tree', { filter: 'running', projectId: folder.id, cursor });
      const page = folder.id === null ? next.loose : next.projects.find((p) => p.project.id === folder.id);
      roots(page?.roots ?? []);
      cursor = page?.nextCursor ?? null;
    }
  }
  let cursor: string | null = null;
  do {
    const page: { items: AnySession[]; nextCursor: string | null } = await engine.call('chat.list', { limit: 100, ...(cursor === null ? {} : { cursor }) });
    collect(out, page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return [...out.values()];
}
