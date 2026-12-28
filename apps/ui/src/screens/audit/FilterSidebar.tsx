// Bộ lọc màn Audit ở sidebar (F13 R5, T-13-25). Sidebar ẩn (cửa sổ hẹp F16 R15, hoặc Ctrl+B) → đầu màn có nút "Bộ lọc (N)".
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenSidebar, useShell } from '../../shell/context.tsx';

export interface FilterSidebarApi {
  /** Sidebar là lớp phủ, hoặc đang ẩn: cần nút mở. */
  needsButton: boolean;
  shown: boolean;
  toggle(): void;
  /** Đóng lớp phủ, trả focus về nút. */
  close(): void;
  panel: RefObject<HTMLDivElement | null>;
  button: RefObject<HTMLButtonElement | null>;
}

export function useFilterSidebar(): FilterSidebarApi {
  const { layout, sidebarShown: shown, toggleSidebar } = useShell();
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Mở bằng nút → focus vào ô đầu tiên; mở bằng Ctrl+B thì không giành focus.
  const focusOnShow = useRef(false);
  useEffect(() => {
    if (shown && focusOnShow.current) panel.current?.querySelector<HTMLElement>('select, input')?.focus();
    focusOnShow.current = false;
  }, [shown]);
  const overlay = layout !== 'wide';
  return {
    needsButton: overlay || !shown,
    shown,
    toggle: () => {
      focusOnShow.current = !shown;
      toggleSidebar(shown);
    },
    close: () => {
      if (!overlay) return;
      toggleSidebar(true);
      button.current?.focus();
    },
    panel,
    button,
  };
}

/** `count` = 0 thì nút chỉ ghi "Bộ lọc". */
export function FilterButton({ api, count }: { api: FilterSidebarApi; count: number }) {
  const { t } = useTranslation('f13');
  if (!api.needsButton) return null;
  return (
    // Bấm vào khung chính là đóng lớp phủ: chặn ở nút, nếu không thì vừa đóng xong đã mở lại.
    <button ref={api.button} type="button" className="sh-btn" aria-expanded={api.shown} onPointerDown={(e) => e.stopPropagation()} onClick={api.toggle}>
      {count > 0 ? t('filter.openCount', { n: count }) : t('filter.label')}
    </button>
  );
}

export function FilterSidebar({ api, children }: { api: FilterSidebarApi; children: ReactNode }) {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') api.close();
  };
  return (
    <ScreenSidebar>
      {/* Sự kiện từ portal nổi lên theo cây React, tức tới khung chính chứ không tới sidebar: tự chặn bấm, tự xử lý Esc. */}
      <div ref={api.panel} className="au-side" onPointerDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        {children}
      </div>
    </ScreenSidebar>
  );
}
