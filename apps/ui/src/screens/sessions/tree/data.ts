// Ghép dữ liệu cây (thuần): trang "Xem thêm" (F01 R11, AC-01-05) vào đúng thư mục.
import type { Id, SessionNode, SessionTree } from '@aidev/contracts';

export type Folder = { roots: SessionNode[]; nextCursor: string | null };

export function folderOf(tree: SessionTree, projectId: Id | null): Folder | undefined {
  return projectId === null ? tree.loose : tree.projects.find((p) => p.project.id === projectId);
}

export function withFolder(tree: SessionTree, projectId: Id | null, fn: (f: Folder) => Folder): SessionTree {
  if (projectId === null) return { ...tree, loose: fn(tree.loose) };
  return { ...tree, projects: tree.projects.map((p) => (p.project.id === projectId ? { ...p, ...fn(p) } : p)) };
}

/** Cursor trang tiếp của một thư mục (`null` = nhóm session không thuộc project). */
export function folderCursor(tree: SessionTree, projectId: Id | null): string | null {
  return folderOf(tree, projectId)?.nextCursor ?? null;
}

/** Ghép trang tiếp ("Xem thêm") vào thư mục; bỏ gốc trùng id (đã tới qua push). */
export function mergePage(tree: SessionTree, projectId: Id | null, page: SessionTree): SessionTree {
  const incoming = folderOf(page, projectId);
  if (!incoming) return tree;
  return withFolder(tree, projectId, (f) => {
    const seen = new Set(f.roots.map((r) => r.id));
    return { roots: [...f.roots, ...incoming.roots.filter((r) => !seen.has(r.id))], nextCursor: incoming.nextCursor };
  });
}
