// Phím trong cây session (F01 §5, AC-01-07): `↑/↓` di chuyển, `←/→` thu gọn / bung (hoặc lên cha / xuống con),
// `Enter` mở, `F2` đổi tên, `Shift+F10` / phím Menu mở menu. Tổ hợp lấy từ `contracts/shortcuts.ts` (vùng `session-tree`).
// Thuần: trả việc cần làm, component thực hiện.
import { findShortcut, type KeyEventLike } from '@aidev/contracts';
import type { TreeRow } from './model.ts';

export type TreeKeyResult =
  | { kind: 'focus'; index: number }
  | { kind: 'toggle'; index: number }
  | { kind: 'activate'; index: number }
  | { kind: 'rename'; index: number }
  | { kind: 'menu'; index: number }
  | { kind: 'none' };

const NONE: TreeKeyResult = { kind: 'none' };

/** Dòng cha gần nhất phía trên (session con → session cha; session gốc / dòng gợi ý thư mục trống → thư mục). */
export function parentIndex(rows: readonly TreeRow[], index: number): number {
  const row = rows[index];
  if (!row || (row.kind !== 'session' && row.kind !== 'emptyProject')) return -1;
  for (let i = index - 1; i >= 0; i--) {
    const r = rows[i];
    if (!r) continue;
    if (row.kind === 'session' && row.parentId !== null) {
      if (r.kind === 'session' && r.node.id === row.parentId) return i;
    } else if (row.projectId !== null && r.kind === 'project' && r.project.id === row.projectId) {
      return i;
    }
  }
  return -1;
}

function hasChildAfter(rows: readonly TreeRow[], index: number): boolean {
  const row = rows[index];
  const next = rows[index + 1];
  if (!row || !next) return false;
  if (row.kind === 'project') return (next.kind === 'session' || next.kind === 'emptyProject') && next.projectId === row.project.id;
  return row.kind === 'session' && next.kind === 'session' && next.parentId === row.node.id;
}

export function treeKey(e: KeyEventLike, rows: readonly TreeRow[], index: number): TreeKeyResult {
  const action = findShortcut(e, ['session-tree']);
  if (!action || action.scope !== 'session-tree' || rows.length === 0) return NONE;
  const row = rows[index];
  switch (action.id) {
    case 'tree.up':
      return { kind: 'focus', index: Math.max(0, index - 1) };
    case 'tree.down':
      return { kind: 'focus', index: Math.min(rows.length - 1, index + 1) };
    case 'tree.collapse': {
      if (row?.kind === 'project' && row.expanded) return { kind: 'toggle', index };
      const p = parentIndex(rows, index);
      return p >= 0 ? { kind: 'focus', index: p } : NONE;
    }
    case 'tree.expand':
      if (row?.kind === 'project' && !row.expanded) return { kind: 'toggle', index };
      return hasChildAfter(rows, index) ? { kind: 'focus', index: index + 1 } : NONE;
    case 'tree.open':
      return { kind: 'activate', index };
    case 'tree.rename':
      return row?.kind === 'session' ? { kind: 'rename', index } : NONE;
    case 'tree.contextMenu':
    case 'tree.contextMenuKey':
      return row?.kind === 'session' || row?.kind === 'project' ? { kind: 'menu', index } : NONE;
    default:
      return NONE;
  }
}
