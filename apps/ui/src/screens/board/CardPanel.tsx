// Khung bên phải của bảng (F17 §5; T-17-20): đầu khung có số việc, trạng thái và nút đóng. Mở thì focus vào khung, `Esc` đóng.
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export interface CardPanelProps {
  title: string;
  badge?: string | undefined;
  onClose(): void;
  children: ReactNode;
}

export function CardPanel({ title, badge, onClose, children }: CardPanelProps) {
  const { t } = useTranslation('f17');
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <aside
      ref={box}
      className="sh-card bd-panel"
      aria-labelledby="bd-panel-title"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="bd-card-head">
        <h2 id="bd-panel-title">
          <bdi>{title}</bdi>
        </h2>
        <button type="button" className="sh-btn bd-more" aria-label={t('detail.close')} title={t('detail.close')} onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
      {badge !== undefined && <span className="sh-badge">{badge}</span>}
      {children}
    </aside>
  );
}
