// `branch` / `prUrl` của node cây (F01 R8 "Mở PR" / "Sao chép tên branch", AC-01-13 engine; T-01-09). `branch` từ
// `sessions.workspace_json.branch`; `prUrl` từ output bước `git.pr` mới nhất của session (`GitPrOutputSchema`): chỉ
// `kind: 'pr'` với URL `https://`, còn lại (compare / local / http / output lỗi) → `null`.
import { AidevBranchSchema, GitPrOutputSchema, type SessionNode, type SessionTree } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

/** Cột `branch` cho `ROWS_SQL` của cây: JSON hỏng → `NULL` thay vì làm lỗi cả câu truy vấn. */
export const BRANCH_SQL = `CASE WHEN json_valid(s.workspace_json) THEN json_extract(s.workspace_json, '$.branch') END AS branch`;

/**
 * Output `git.pr` mới nhất (theo `rowid`) của từng session trong danh sách — một truy vấn cho cả trang, không N+1;
 * mỗi session tối đa một dòng (INV-11). Bước `git.pr` nhận ra qua `uses` của step trong snapshot workflow của session.
 */
const PR_SQL = `SELECT sessionId, out FROM (
  SELECT sr.session_id AS sessionId, sr.output_json AS out,
         ROW_NUMBER() OVER (PARTITION BY sr.session_id ORDER BY sr.rowid DESC) AS rn
    FROM step_runs sr JOIN sessions s ON s.id = sr.session_id JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot
   WHERE sr.session_id IN (SELECT value FROM json_each(?)) AND sr.output_json IS NOT NULL
     AND EXISTS (SELECT 1 FROM json_each(w.workflow_json, '$.workflow.steps') st
                  WHERE json_extract(st.value, '$.id') = sr.step_id AND json_extract(st.value, '$.uses') = 'git.pr')
) WHERE rn = 1`;

export function branchOf(raw: unknown): string | null {
  return AidevBranchSchema.max(255).safeParse(raw).data ?? null;
}

/** `prUrl` từ `step_runs.output_json` của `git.pr`. */
export function prUrlOf(outputJson: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(outputJson);
  } catch {
    return null;
  }
  const out = GitPrOutputSchema.safeParse(raw).data;
  if (out?.kind !== 'pr' || out.url === undefined) return null;
  // `GitPrOutputSchema` đã kiểm `url` là URL hợp lệ: `new URL` không ném.
  return new URL(out.url).protocol === 'https:' ? out.url : null;
}

/** Điền `prUrl` cho node và con của nó (một truy vấn cho cả danh sách). */
export function attachPrUrls(services: Pick<KernelServices, 'db'>, roots: readonly SessionNode[]): void {
  const nodes = roots.flatMap((r) => [r, ...(r.children ?? [])]);
  if (nodes.length === 0) return;
  const urls = new Map<string, string | null>();
  for (const row of services.db.prepare(PR_SQL).all<{ sessionId: string; out: string }>(JSON.stringify(nodes.map((n) => n.id)))) {
    urls.set(row.sessionId, prUrlOf(row.out));
  }
  for (const n of nodes) n.prUrl = urls.get(n.id) ?? null;
}

/** Như {@link attachPrUrls} cho mọi thư mục của kết quả `session.tree`. */
export function attachTreePrUrls(services: Pick<KernelServices, 'db'>, tree: SessionTree): SessionTree {
  attachPrUrls(services, [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)]);
  return tree;
}
