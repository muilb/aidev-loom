// Con trỏ bàn phím của các màn ghi nhớ (NFR-09): nút vừa bấm biến mất thì con trỏ vào phần vừa mở, không rơi về đầu trang.
import { useEffect, useRef, useState, type RefObject } from 'react';

type Box = RefObject<HTMLElement | null>;

/** Đổi `step` thì con trỏ vào khung `box` (cần `tabIndex={-1}`). Lần mở màn đầu thì không; phần vừa mở đã tự nhận con trỏ thì để nguyên. */
export function useFocusStep(step: string, box: Box): void {
  const was = useRef(step);
  useEffect(() => {
    if (was.current === step) return;
    was.current = step;
    if (document.activeElement === document.body) box.current?.focus();
  }, [step, box]);
}

/**
 * Trả hàm đưa con trỏ vào khung chi tiết (`.nt-detail`) ở lần vẽ tới. Có `id` thì chờ tới lúc khung hiện đúng ghi nhớ đó (`shown`): ghi nhớ vừa
 * thêm vào danh sách muộn hơn một nhịp, đưa con trỏ sớm thì nó nằm ở khung sắp mất. `part`: tên ô trong khung, đặt con trỏ ở cuối chữ; không có ô đó
 * thì con trỏ vào khung.
 */
export function useFocusPane(box: Box, shown: string | null): (id?: string, part?: string) => void {
  const want = useRef<{ id: string | undefined; part: string | undefined } | null>(null);
  const [, again] = useState(0);
  useEffect(() => {
    if (!want.current || (want.current.id ?? shown) !== shown) return;
    const { part } = want.current;
    want.current = null;
    const pane = box.current?.querySelector<HTMLElement>('.nt-detail');
    const field = part === undefined ? null : pane?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${part}"]`);
    (field ?? pane)?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  });
  return (id, part) => {
    want.current = { id, part };
    again((n) => n + 1);
  };
}

/** Ô chữ đang gõ trong khung; '' = con trỏ không ở ô nào nhưng cũng chưa đi đâu khác; null = người dùng đã sang chỗ khác. */
export function typingIn(box: HTMLElement | null): string | null {
  const at = document.activeElement;
  if (at !== document.body && !box?.querySelector('.nt-detail')?.contains(at)) return null;
  return at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === 'text') ? at.name : '';
}
