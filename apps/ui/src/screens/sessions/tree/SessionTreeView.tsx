// Cây session (F01 §5) — component thuần nhận props: dữ liệu `session.tree` + thư mục đang thu gọn + hành động.
// Ảo hoá bằng TanStack Virtual (AC-01-09). ARIA tree phẳng: mỗi dòng `treeitem` có `aria-level` / `aria-setsize`
// / `aria-posinset`; một dòng giữ `tabIndex=0` (roving focus). Phím trong cây: T-01-03.
import type { Id, SessionTree } from '@aidev/contracts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { flattenTree, type TreeRow } from './model.ts';
import { TreeRowView, activateRow, type TreeActions } from './TreeRowView.tsx';
import './tree.css';

export const TREE_ROW_PX = 28;

export interface SessionTreeViewProps extends TreeActions {
  tree: SessionTree;
  /** Thư mục project đang thu gọn (`ui.collapsedProjects`, AC-01-08). */
  collapsed: ReadonlySet<Id>;
  /** Session / project đang mở (đánh dấu `aria-selected`). */
  selectedSessionId: Id | null;
  chatsSelected?: boolean;
}

function rowLevel(row: TreeRow): number {
  if (row.kind === 'session') return row.level;
  if (row.kind === 'more') return row.level;
  return 1;
}

function isSelected(row: TreeRow, p: SessionTreeViewProps): boolean {
  if (row.kind === 'session') return row.node.id === p.selectedSessionId;
  if (row.kind === 'chats') return p.chatsSelected === true;
  return false;
}

export function SessionTreeView(props: SessionTreeViewProps) {
  const { t, i18n } = useTranslation('f01');
  const rows = useMemo(() => flattenTree(props.tree, props.collapsed, i18n.language), [props.tree, props.collapsed, i18n.language]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string>('chats');
  const activeKey = rows.some((r) => r.key === focusKey) ? focusKey : (rows[0]?.key ?? '');

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TREE_ROW_PX,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 10,
  });

  const items = virtualizer.getVirtualItems();
  return (
    <div ref={scrollRef} className="st-scroll vscroll">
      <div role="tree" aria-label={t('tree.label')} className="st-canvas" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((v) => {
          const row = rows[v.index];
          if (!row) return null;
          const level = rowLevel(row);
          return (
            <div
              key={v.key}
              role="treeitem"
              data-key={row.key}
              data-index={v.index}
              ref={virtualizer.measureElement}
              tabIndex={row.key === activeKey ? 0 : -1}
              aria-level={level}
              aria-selected={isSelected(row, props)}
              aria-expanded={row.kind === 'project' ? row.expanded : undefined}
              aria-setsize={row.kind === 'session' || row.kind === 'project' ? row.setSize : undefined}
              aria-posinset={row.kind === 'session' || row.kind === 'project' ? row.posInSet : undefined}
              className={`st-row st-${row.kind}-row st-level-${level}`}
              style={{ transform: `translateY(${v.start}px)` }}
              onFocus={() => setFocusKey(row.key)}
              onClick={() => activateRow(row, props)}
            >
              <TreeRowView row={row} actions={props} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
