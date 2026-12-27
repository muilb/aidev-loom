// `branch` / `prUrl` của node cây (F01 R8 "Mở PR" / "Sao chép tên branch", AC-01-13 engine; T-01-09). Cách đọc dùng chung
// với `session.get` và topic `sessions` của lõi (`kernel/session/git-view.ts`, T-03-08); ở đây chỉ đọc theo lô cho cả trang.
// Lý do chờ (F01 R6, T-01-16) không nằm trong DB, nên hỏi module session.
import type { QueueReason, SessionNode } from '@aidev/contracts';
import { nodeLinks, PR_OUTPUT_SQL, type KernelServices } from '@aidev/kernel';

/** Cột `branch` cho `ROWS_SQL` của cây: JSON hỏng → `NULL` thay vì làm lỗi cả câu truy vấn. */
export const BRANCH_SQL = `CASE WHEN json_valid(s.workspace_json) THEN json_extract(s.workspace_json, '$.branch') END AS branch`;

/** Output `git.pr` mới nhất của từng session trong danh sách: một truy vấn cho cả trang, mỗi session một dòng (INV-11). */
const PR_SQL = `SELECT id AS sessionId, ${PR_OUTPUT_SQL} AS out FROM sessions WHERE id IN (SELECT value FROM json_each(?))`;

/** Điền phần dòng `sessions` không có cho node và con của nó: `prUrl`, và `queueReason` khi có `reasonOf`. */
export function completeNodes(services: Pick<KernelServices, 'db'>, roots: readonly SessionNode[], reasonOf?: (sessionId: string) => QueueReason | null): void {
  const nodes = roots.flatMap((r) => [r, ...(r.children ?? [])]);
  if (nodes.length === 0) return;
  attachPrUrls(services, nodes);
  // Chỉ `queued` và `running` có lý do chờ (02 §11): không hỏi từng session đã xong.
  if (reasonOf) for (const n of nodes) if (n.state === 'queued' || n.state === 'running') n.queueReason = reasonOf(n.id);
}

/** Một truy vấn cho cả danh sách. */
function attachPrUrls(services: Pick<KernelServices, 'db'>, nodes: readonly SessionNode[]): void {
  const urls = new Map<string, string | null>();
  for (const row of services.db.prepare(PR_SQL).all<{ sessionId: string; out: string | null }>(JSON.stringify(nodes.map((n) => n.id)))) {
    urls.set(row.sessionId, nodeLinks({ workspaceJson: null, prOutputJson: row.out }).prUrl);
  }
  for (const n of nodes) n.prUrl = urls.get(n.id) ?? null;
}
