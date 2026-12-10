// Bố cục theo độ rộng cửa sổ (F16 R15, AC-16-09):
//   ≥ 1 100 px: `wide` — sidebar cạnh khung chính;
//   < 1 100 px: `overlay` — sidebar là lớp phủ, mở bằng Ctrl+B hoặc icon màn;
//   < 800 px: `compact` — như overlay, thanh trạng thái chỉ còn Slot, Cần bạn và ⚠.
// Cửa sổ tối thiểu 720 × 480 (desktop đặt `minWidth/minHeight`; CSS giữ khung không co nhỏ hơn).
import { useEffect, useState } from 'react';

export const OVERLAY_BELOW_PX = 1100;
export const COMPACT_BELOW_PX = 800;
export const MIN_WINDOW = { width: 720, height: 480 } as const;

export type LayoutMode = 'wide' | 'overlay' | 'compact';

export function layoutFor(width: number): LayoutMode {
  if (width < COMPACT_BELOW_PX) return 'compact';
  if (width < OVERLAY_BELOW_PX) return 'overlay';
  return 'wide';
}

export function useLayoutMode(win: Pick<Window, 'innerWidth' | 'addEventListener' | 'removeEventListener'> = window): LayoutMode {
  const [mode, setMode] = useState(() => layoutFor(win.innerWidth));
  useEffect(() => {
    const onResize = (): void => setMode(layoutFor(win.innerWidth));
    onResize();
    win.addEventListener('resize', onResize);
    return () => win.removeEventListener('resize', onResize);
  }, [win]);
  return mode;
}
