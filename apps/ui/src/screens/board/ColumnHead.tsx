// Tên cột, số thẻ và nút ẩn / hiện cột (F17 §5, AC-17-41, NFR-09; T-17-64).
import { useTranslation } from 'react-i18next';
import type { Column } from './model.ts';

export interface ColumnHeadProps {
  column: Column;
  count: number;
  hidden: boolean;
  /** Cột mở cuối cùng thì không ẩn được. */
  canHide: boolean;
  onToggle(): void;
}

/** Cùng một nút ở cả hai trạng thái, nên ẩn hay hiện cột thì tiêu điểm vẫn ở nút. */
export function ColumnHead({ column, count, hidden, canHide, onToggle }: ColumnHeadProps) {
  const { t } = useTranslation('f17');
  const name = t(`column.${column}`);
  const label = t(hidden ? 'fold.show' : 'fold.hide', { name, count });
  return (
    <div className="bd-column-head">
      <h2 id={`bd-col-${column}`}>
        {name} <span className="sh-hint">{count}</span>
      </h2>
      {(hidden || canHide) && (
        <button type="button" className="bd-fold" aria-expanded={!hidden} aria-label={label} title={label} onClick={onToggle}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d={hidden ? 'M4 4l4 4-4 4M9 4l4 4-4 4' : 'M12 4L8 8l4 4M7 4L3 8l4 4'} />
          </svg>
        </button>
      )}
    </div>
  );
}
