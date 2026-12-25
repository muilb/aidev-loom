// Mô hình cây session (F01 R1, R3, R4, R9, R11): làm phẳng `session.tree` thành danh sách dòng hiển thị để ảo hoá
// (AC-01-09: 1 000 session vẫn chỉ dựng phần đang thấy). Thuần (không React).
import type { Id, ProjectBrief, ProjectHealth, SessionNode, SessionTree } from '@aidev/contracts';

export type TreeRow =
  | { kind: 'chats'; key: string; count: number }
  | { kind: 'session'; key: string; node: SessionNode; level: 1 | 2 | 3; projectId: Id | null; parentId: Id | null; setSize: number; posInSet: number }
  | { kind: 'project'; key: string; project: ProjectBrief; health: ProjectHealth; expanded: boolean; posInSet: number; setSize: number }
  | { kind: 'more'; key: string; projectId: Id | null; level: 1 | 2 }
  /** Thư mục project không có session (chat không nằm trong cây, F01 R2): một dòng mờ gợi ý, không thao tác được. */
  | { kind: 'emptyProject'; key: string; projectId: Id }
  | { kind: 'addProject'; key: string };

/** Ghim lên đầu (R9), rồi `updatedAt` giảm dần (R4). */
export function sortRoots(roots: readonly SessionNode[]): SessionNode[] {
  return [...roots].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

/** Con theo `seq` tăng dần (thứ tự fanout, R4). */
export function sortChildren(children: readonly SessionNode[]): SessionNode[] {
  return [...children].sort((a, b) => a.seq - b.seq);
}

/** Thư mục project theo tên (R1), so sánh theo locale để tiếng Việt / Nhật đúng thứ tự. */
export function sortProjects<T extends { project: ProjectBrief }>(projects: readonly T[], locale: string): T[] {
  const coll = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return [...projects].sort((a, b) => coll.compare(a.project.name, b.project.name));
}

function sessionRows(roots: readonly SessionNode[], projectId: Id | null, rootLevel: 1 | 2): TreeRow[] {
  const out: TreeRow[] = [];
  const sorted = sortRoots(roots);
  sorted.forEach((node, i) => {
    out.push({ kind: 'session', key: `s:${node.id}`, node, level: rootLevel, projectId, parentId: null, setSize: sorted.length, posInSet: i + 1 });
    const kids = sortChildren(node.children ?? []);
    kids.forEach((child, j) =>
      out.push({
        kind: 'session',
        key: `s:${child.id}`,
        node: child,
        level: (rootLevel + 1) as 2 | 3,
        projectId,
        parentId: node.id,
        setSize: kids.length,
        posInSet: j + 1,
      }),
    );
  });
  return out;
}

/**
 * Dòng theo thứ tự R1: Chats → session không thuộc project → thư mục project (theo tên; thu gọn thì ẩn con)
 * → "+ Thêm project". "Xem thêm" (R11) cuối nhóm còn trang tiếp. Thư mục bung mà không có session → dòng gợi ý
 * `emptyProject` (B1 chạy thử Phase 1: thư mục chỉ có chat trông như lỗi).
 */
export function flattenTree(tree: SessionTree, collapsed: ReadonlySet<Id>, locale: string, { canAddProject = true }: { canAddProject?: boolean } = {}): TreeRow[] {
  const rows: TreeRow[] = [{ kind: 'chats', key: 'chats', count: tree.chats }];
  rows.push(...sessionRows(tree.loose.roots, null, 1));
  if (tree.loose.nextCursor !== null) rows.push({ kind: 'more', key: 'more:loose', projectId: null, level: 1 });
  const projects = sortProjects(tree.projects, locale);
  projects.forEach((p, i) => {
    const expanded = !collapsed.has(p.project.id);
    rows.push({ kind: 'project', key: `p:${p.project.id}`, project: p.project, health: p.health, expanded, posInSet: i + 1, setSize: projects.length });
    if (!expanded) return;
    if (p.roots.length === 0 && p.nextCursor === null) rows.push({ kind: 'emptyProject', key: `empty:${p.project.id}`, projectId: p.project.id });
    rows.push(...sessionRows(p.roots, p.project.id, 2));
    if (p.nextCursor !== null) rows.push({ kind: 'more', key: `more:${p.project.id}`, projectId: p.project.id, level: 2 });
  });
  // Cửa sổ project (F16 R24) không có dòng thêm project.
  if (canAddProject) rows.push({ kind: 'addProject', key: 'addProject' });
  return rows;
}

/** Lý do ⚠ của project; `teamConfigDiffers` là badge ⓘ (thông tin, F12 R22), không tính ở đây. */
export type HealthWarningKey = Exclude<keyof ProjectHealth, 'teamConfigDiffers'>;
const WARNING_KEYS: readonly HealthWarningKey[] = ['trustRequired', 'requiresUpdate', 'fetchStale', 'identityMissing'];

/** Badge ⚠ của thư mục project (F01 R3b): danh sách lý do đang bật. */
export function healthIssues(h: ProjectHealth): HealthWarningKey[] {
  return WARNING_KEYS.filter((k) => h[k]);
}
