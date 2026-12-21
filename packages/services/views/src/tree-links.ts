// `branch` / `prUrl` của node cây (F01 R8 "Mở PR" / "Sao chép tên branch", AC-01-13 engine; T-01-09). Cách đọc dùng chung
// với `session.get` và topic `sessions` của lõi (`kernel/session/git-view.ts`, T-03-08); ở đây chỉ đọc theo lô cho cả trang.
import type { SessionNode, SessionTree } from '@aidev/contracts';
import { nodeLinks, PR_OUTPUT_SQL, type KernelServices } from '@aidev/kernel';

/** Cột `branch` cho `ROWS_SQL` của cây: JSON hỏng → `NULL` thay vì làm lỗi cả câu truy vấn. */
export const BRANCH_SQL = `CASE WHEN json_valid(s.workspace_json) THEN json_extract(s.workspace_json, '$.branch') END AS branch`;

/** Output `git.pr` mới nhất của từng session trong danh sách: một truy vấn cho cả trang, mỗi session một dòng (INV-11). */
const PR_SQL = `SELECT id AS sessionId, ${PR_OUTPUT_SQL} AS out FROM sessions WHERE id IN (SELECT value FROM json_each(?))`;

/** Điền `prUrl` cho node và con của nó (một truy vấn cho cả danh sách). */
export function attachPrUrls(services: Pick<KernelServices, 'db'>, roots: readonly SessionNode[]): void {
  const nodes = roots.flatMap((r) => [r, ...(r.children ?? [])]);
  if (nodes.length === 0) return;
  const urls = new Map<string, string | null>();
  for (const row of services.db.prepare(PR_SQL).all<{ sessionId: string; out: string | null }>(JSON.stringify(nodes.map((n) => n.id)))) {
    urls.set(row.sessionId, nodeLinks({ workspaceJson: null, prOutputJson: row.out }).prUrl);
  }
  for (const n of nodes) n.prUrl = urls.get(n.id) ?? null;
}

/** Như {@link attachPrUrls} cho mọi thư mục của kết quả `session.tree`. */
export function attachTreePrUrls(services: Pick<KernelServices, 'db'>, tree: SessionTree): SessionTree {
  attachPrUrls(services, [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)]);
  return tree;
}
