// Bộ lọc màn Audit ở sidebar (F13 R5, T-13-25). Sidebar ẩn (cửa sổ hẹp F16 R15, hoặc Ctrl+B) → đầu màn có nút "Bộ lọc (N)".
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenSidebar, useShell } from '../../shell/context.tsx';

export interface FilterSidebarApi {
  /** Sidebar là lớp phủ, hoặc đang ẩn: cần nút mở. */
  needsButton: boolean;
  shown: boolean;
  toggle(): void;
  panel: RefObject<HTMLDivElement | null>;
}

export function useFilterSidebar(): FilterSidebarApi {
  const { layout, sidebarShown: shown, toggleSidebar } = useShell();
  const panel = useRef<HTMLDivElement>(null);
  // Mở bằng nút → focus vào ô đầu tiên; mở bằng Ctrl+B thì không giành focus.
  const focusOnShow = useRef(false);
  useEffect(() => {
    if (shown && focusOnShow.current) panel.current?.querySelector<HTMLElement>('select, input')?.focus();
    focusOnShow.current = false;
  }, [shown]);
  return {
    needsButton: layout !== 'wide' || !shown,
    shown,
    toggle: () => {
      focusOnShow.current = !shown;
      toggleSidebar(shown);
    },
    panel,
  };
}

/** `count` = 0 thì nút chỉ ghi `label` (mặc định "Bộ lọc"). */
export function FilterButton({ api, count, label }: { api: FilterSidebarApi; count: number; label?: string | undefined }) {
  const { t } = useTranslation('f13');
  if (!api.needsButton) return null;
  return (
    // Bấm vào khung chính là đóng lớp phủ: chặn ở nút, nếu không thì vừa đóng xong đã mở lại.
    <button type="button" className="sh-btn" aria-expanded={api.shown} onPointerDown={(e) => e.stopPropagation()} onClick={api.toggle}>
      {count > 0 ? t('filter.openCount', { n: count }) : (label ?? t('filter.label'))}
    </button>
  );
}

export function FilterSidebar({ api, children }: { api: FilterSidebarApi; children: ReactNode }) {
  return (
    <ScreenSidebar>
      <div ref={api.panel} className="au-side">
        {children}
      </div>
    </ScreenSidebar>
  );
}
