// Thẻ đang mở ở khung bên phải (F17 §5, NFR-09): đóng khung thì focus về đúng thẻ, hoặc nút "Thêm việc", đã mở nó.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

/** Khung đang mở form thẻ mới; id thẻ là ULID nên không trùng. */
export const NEW_CARD = 'new';

/** `fallback`: chỗ nhận focus khi thẻ vừa đóng không còn trên màn. */
export function useOpenCard(fallback = '.bd-add') {
  const [openId, setOpenId] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (openId === null && last.current !== null) {
      const card = last.current === NEW_CARD ? null : document.querySelector<HTMLElement>(`[data-card="${last.current}"] .bd-card-title`);
      // Thẻ bị bộ lọc hay cột ẩn che thì không còn trên màn.
      (card ?? document.querySelector<HTMLElement>(fallback))?.focus();
    }
    last.current = openId;
  }, [openId, fallback]);
  const close = () => setOpenId(null);
  /** Đặt ở vùng chứa khung. Khung thẻ không chặn phần bên dưới, nên `Esc` đóng được khung cả khi con trỏ đang ở đó. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (openId === null || e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    close();
  };
  return { openId, open: setOpenId, close, onKeyDown };
}
