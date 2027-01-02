// Cây session (F01 §5) — component nhận props: dữ liệu `session.tree` + thư mục đang thu gọn + hành động + lệnh menu.
// Ảo hoá bằng TanStack Virtual (AC-01-09). ARIA tree phẳng: mỗi dòng `treeitem` có `aria-level` / `aria-setsize`
// / `aria-posinset`; một dòng giữ `tabIndex=0` (roving focus). Phím trong cây + menu chuột phải (AC-01-07): `keys.ts`.
import type { ApiError, Id, SessionNode, SessionTree } from '@aidev/contracts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenNewSessionOptions } from '../../../dialogs/new-session/index.ts';
import { flattenTree, type TreeRow } from './model.ts';
import { TreeOverlays } from './TreeOverlays.tsx';
import { TreeRowView, activateRow, type TreeActions } from './TreeRowView.tsx';
import type { TreeCommands } from './useTreeCommands.ts';
import { useTreeInteraction } from './useTreeInteraction.ts';
import './tree.css';

export const TREE_ROW_PX = 28;
/** Dòng project có nút 30 px. */
const PROJECT_ROW_PX = 36;

export interface SessionTreeViewProps extends TreeActions {
  tree: SessionTree;
  /** Thư mục project đang thu gọn (`ui.collapsedProjects`, AC-01-08). */
  collapsed: ReadonlySet<Id>;
  /** Session / project đang mở (đánh dấu `aria-selected`). */
  selectedSessionId: Id | null;
  chatsSelected?: boolean;
  /** Có dòng "+ Thêm project"; cửa sổ project thì không (F16 R24). */
  canAddProject?: boolean;
  /** Mở project trong cửa sổ mới (F16 R23, F01 R3b) — vắng = thư mục project không có menu. */
  onOpenProjectWindow?: ((projectId: Id) => void) | undefined;
  /** Lệnh của menu chuột phải (`useTreeCommands`). */
  commands: TreeCommands;
  /** Mở trong cửa sổ mới (F16 R12) — chỉ hiện mục menu khi khung hỗ trợ. */
  onOpenInNewWindow?: (node: SessionNode) => void;
  /** Hộp thoại Session mới điền sẵn ("Chạy lại") — chỉ hiện mục menu khi có. */
  onRerun?: (opts: OpenNewSessionOptions) => void;
}

/** Lỗi bridge desktop có câu riêng (Q6: worktree đã dọn → báo lý do); lỗi khác hiện theo mã. */
const SHELL_REASONS = new Set(['no_shell', 'no_worktree', 'worktree_missing', 'worktree_invalid', 'url_not_allowed', 'open_failed']);

function ActionError({ error }: { error: ApiError }) {
  const { t } = useTranslation('f01');
  return (
    <p className="st-list-error" role="alert">
      {error.reason && SHELL_REASONS.has(error.reason) ? t(`menu.error.${error.reason}`) : t('actionFailed', { code: error.code })}
    </p>
  );
}

function rowLevel(row: TreeRow): number {
  if (row.kind === 'session') return row.level;
  if (row.kind === 'more') return row.level;
  if (row.kind === 'emptyProject') return 2;
  return 1;
}

function isSelected(row: TreeRow, p: SessionTreeViewProps): boolean {
  if (row.kind === 'session') return row.node.id === p.selectedSessionId;
  if (row.kind === 'chats') return p.chatsSelected === true;
  return false;
}

export function SessionTreeView(props: SessionTreeViewProps) {
  const { t, i18n } = useTranslation('f01');
  const { tree, collapsed, canAddProject = true } = props;
  const rows = useMemo(() => flattenTree(tree, collapsed, i18n.language, { canAddProject }), [tree, collapsed, i18n.language, canAddProject]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.kind === 'project' ? PROJECT_ROW_PX : TREE_ROW_PX),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 10,
  });
  const ui = useTreeInteraction(rows, scrollRef, virtualizer, props, props.onOpenProjectWindow !== undefined);

  return (
    <div ref={scrollRef} className="st-scroll vscroll">
      <div role="tree" aria-label={t('tree.label')} className="st-canvas" style={{ height: virtualizer.getTotalSize() }} onKeyDown={ui.onKeyDown}>
        {virtualizer.getVirtualItems().map((v) => {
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
              tabIndex={row.key === ui.activeKey ? 0 : -1}
              aria-level={level}
              aria-selected={isSelected(row, props)}
              aria-expanded={row.kind === 'project' ? row.expanded : undefined}
              aria-disabled={row.kind === 'emptyProject' ? true : undefined}
              aria-setsize={row.kind === 'session' || row.kind === 'project' ? row.setSize : undefined}
              aria-posinset={row.kind === 'session' || row.kind === 'project' ? row.posInSet : undefined}
              className={`st-row st-${row.kind}-row st-level-${level}`}
              style={{ transform: `translateY(${v.start}px)` }}
              onFocus={() => ui.setFocusKey(row.key)}
              onClick={() => activateRow(row, props)}
              onContextMenu={ui.onContextMenu(row)}
            >
              <TreeRowView row={row} actions={props} active={row.key === ui.activeKey} />
            </div>
          );
        })}
      </div>
      <TreeOverlays
        overlay={ui.overlay}
        setOverlay={ui.setOverlay}
        commands={props.commands}
        onOpenInNewWindow={props.onOpenInNewWindow}
        onOpenProjectWindow={props.onOpenProjectWindow}
        onRerun={props.onRerun}
        refocus={ui.focusActive}
      />
      {props.commands.error && <ActionError error={props.commands.error} />}
    </div>
  );
}
