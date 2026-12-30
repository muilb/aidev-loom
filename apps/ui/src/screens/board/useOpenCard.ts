// Thẻ đang mở ở khung bên phải (F17 §5, NFR-09): đóng khung thì focus về đúng thẻ, hoặc nút "Thêm việc", đã mở nó.
import { useEffect, useRef, useState } from 'react';

/** Khung đang mở form thẻ mới; id thẻ là ULID nên không trùng. */
export const NEW_CARD = 'new';

export function useOpenCard() {
  const [openId, setOpenId] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (openId === null && last.current !== null) {
      const card = last.current === NEW_CARD ? null : document.querySelector<HTMLElement>(`[data-card="${last.current}"] .bd-card-title`);
      // Thẻ bị bộ lọc hay cột ẩn che thì không còn trên màn.
      (card ?? document.querySelector<HTMLElement>('.bd-add'))?.focus();
    }
    last.current = openId;
  }, [openId]);
  return { openId, open: setOpenId, close: () => setOpenId(null) };
}
