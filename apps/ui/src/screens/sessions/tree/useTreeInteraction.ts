// Focus + phím + menu của cây (AC-01-07): roving focus theo `key` dòng, đổi dòng bằng phím thì cuộn tới (ảo hoá) rồi
// đặt focus khi dòng đã dựng; chuột phải / Shift+F10 mở menu tại dòng.
import type { Virtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { treeKey } from './keys.ts';
import type { TreeRow } from './model.ts';
import type { Overlay } from './TreeOverlays.tsx';
import { activateRow, type TreeActions } from './TreeRowView.tsx';

export function useTreeInteraction(
  rows: readonly TreeRow[],
  scrollRef: RefObject<HTMLDivElement | null>,
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  actions: TreeActions,
  /** Thư mục project có menu chuột phải (F16 R23). */
  projectMenu: boolean,
) {
  const [focusKey, setFocusKey] = useState<string>('chats');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const pendingFocus = useRef(false);
  const activeIndex = Math.max(0, rows.findIndex((r) => r.key === focusKey));
  const activeKey = rows[activeIndex]?.key ?? '';

  const focusActive = useCallback(() => {
    scrollRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(activeKey)}"]`)?.focus();
  }, [activeKey, scrollRef]);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    focusActive();
  });

  const openMenu = (row: TreeRow, at: { x: number; y: number }) => {
    if (row.kind === 'session') setOverlay({ type: 'menu', node: row.node, at });
    else if (row.kind === 'project' && projectMenu) setOverlay({ type: 'projectMenu', project: row.project, at });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const res = treeKey(e, rows, activeIndex);
    const row = res.kind === 'none' ? undefined : rows[res.index];
    if (res.kind === 'none' || !row) return;
    e.preventDefault();
    if (res.kind === 'focus') {
      setFocusKey(row.key);
      virtualizer.scrollToIndex(res.index);
      pendingFocus.current = true;
    } else if (res.kind === 'toggle' && row.kind === 'project') {
      actions.onToggleProject(row.project.id);
    } else if (res.kind === 'activate') {
      activateRow(row, actions);
    } else if (res.kind === 'rename' && row.kind === 'session') {
      setOverlay({ type: 'rename', node: row.node });
    } else if (res.kind === 'menu') {
      const r = (e.target as HTMLElement).getBoundingClientRect();
      openMenu(row, { x: r.left + 24, y: r.top + r.height });
    }
  };

  const onContextMenu = (row: TreeRow) => (e: MouseEvent) => {
    if (row.kind !== 'session' && !(row.kind === 'project' && projectMenu)) return;
    e.preventDefault();
    setFocusKey(row.key);
    openMenu(row, { x: e.clientX, y: e.clientY });
  };

  return { activeKey, setFocusKey, overlay, setOverlay, focusActive, onKeyDown, onContextMenu };
}
