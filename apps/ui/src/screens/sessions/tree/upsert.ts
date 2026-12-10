// Áp event `session_upsert` của topic `sessions` lên cây (F01 R12, thuần).
import type { Id, SessionNode, SessionTree, SessionsTopicEvent } from '@aidev/contracts';
import { folderOf, withFolder } from './data.ts';

function withoutNode(roots: readonly SessionNode[], id: Id): SessionNode[] {
  return roots
    .filter((r) => r.id !== id)
    .map((r) => (r.children?.some((c) => c.id === id) ? { ...r, children: r.children.filter((c) => c.id !== id) } : r));
}

function hasNode(tree: SessionTree, id: Id): boolean {
  const all = [tree.loose.roots, ...tree.projects.map((p) => p.roots)];
  return all.some((roots) => roots.some((r) => r.id === id || r.children?.some((c) => c.id === id)));
}

function stripAll(tree: SessionTree, id: Id): SessionTree {
  return {
    ...tree,
    loose: { ...tree.loose, roots: withoutNode(tree.loose.roots, id) },
    projects: tree.projects.map((p) => ({ ...p, roots: withoutNode(p.roots, id) })),
  };
}

/**
 * Áp một `session_upsert` lên cây bộ lọc "Tất cả" không có từ khoá. Session lưu trữ → bỏ khỏi cây; session con → vào
 * `children` của cha (giữ thứ tự theo `seq` ở `flattenTree`). Trả `null` khi không áp được tại chỗ (thư mục project
 * hoặc session cha chưa có trong cây) — gọi lại `session.tree`.
 */
export function applyUpsert(tree: SessionTree, ev: SessionsTopicEvent): SessionTree | null {
  const { node, projectId, parentId } = ev;
  const isNew = !hasNode(tree, node.id);
  let next = stripAll(tree, node.id);
  if (isNew && node.workflowId === 'chat' && parentId === null) next = { ...next, chats: next.chats + 1 };
  if (node.archived) return next;
  const folder = folderOf(next, projectId);
  if (!folder) return null;
  if (parentId === null) {
    const old = node.children ?? findChildren(tree, node.id);
    const merged: SessionNode = old ? { ...node, children: node.children ?? old } : node;
    return withFolder(next, projectId, (f) => ({ ...f, roots: [...f.roots, merged] }));
  }
  if (!folder.roots.some((r) => r.id === parentId)) return null;
  const { children: _drop, ...child } = node;
  return withFolder(next, projectId, (f) => ({
    ...f,
    roots: f.roots.map((r) => (r.id === parentId ? { ...r, children: [...(r.children ?? []), child] } : r)),
  }));
}

function findChildren(tree: SessionTree, id: Id): SessionNode['children'] {
  for (const roots of [tree.loose.roots, ...tree.projects.map((p) => p.roots)]) {
    const r = roots.find((x) => x.id === id);
    if (r) return r.children;
  }
  return undefined;
}
