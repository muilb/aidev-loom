// Áp event `session_upsert` của topic `sessions` lên cây (F01 R12, thuần).
import { CHAT_WORKFLOW_ID, type Id, type SessionNode, type SessionTree, type SessionsTopicEvent } from '@aidev/contracts';
import { folderOf, withFolder } from './data.ts';

function withoutNode(roots: readonly SessionNode[], id: Id): SessionNode[] {
  return roots
    .filter((r) => r.id !== id)
    .map((r) => (r.children?.some((c) => c.id === id) ? { ...r, children: r.children.filter((c) => c.id !== id) } : r));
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
 *
 * Chat gốc không nằm trong cây: engine chỉ đếm ở mục Chats (F01 §6 `chats: count`, F04 R8). Số đó đổi khi chat mới
 * tạo / lưu trữ / bỏ lưu trữ mà event không cho biết đủ để đếm tại chỗ → `null` (gọi lại `session.tree`).
 */
export function applyUpsert(tree: SessionTree, ev: SessionsTopicEvent): SessionTree | null {
  const { node, projectId, parentId } = ev;
  if (node.workflowId === CHAT_WORKFLOW_ID && parentId === null) return null;
  const next = stripAll(tree, node.id);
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
