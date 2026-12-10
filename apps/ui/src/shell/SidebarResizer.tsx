// Tay kéo độ rộng sidebar (F16 R3: 200–480 px). Kéo chuột, hoặc focus rồi ←/→ (16 px), Home/End (NFR-09).
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from './layout-state.ts';

const KEY_STEP = 16;

export interface SidebarResizerProps {
  width: number;
  onResize(width: number): void;
  /** id của sidebar mà tay kéo điều khiển. */
  controls: string;
}

export function SidebarResizer({ width, onResize, controls }: SidebarResizerProps) {
  const { t } = useTranslation('f16');
  const drag = useRef<{ x: number; width: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, width };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    onResize(drag.current.width + (e.clientX - drag.current.x));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>): void => {
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next =
      e.key === 'ArrowLeft' ? width - KEY_STEP : e.key === 'ArrowRight' ? width + KEY_STEP : e.key === 'Home' ? SIDEBAR_MIN_WIDTH : e.key === 'End' ? SIDEBAR_MAX_WIDTH : null;
    if (next === null) return;
    e.preventDefault();
    onResize(next);
  };

  return (
    <div
      className="shell-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('sidebar.resize')}
      aria-controls={controls}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    />
  );
}
