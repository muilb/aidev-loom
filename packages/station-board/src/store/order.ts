// Thứ tự thẻ trong cột: vị trí để cách quãng, nên kéo một thẻ thường chỉ đổi đúng thẻ đó. Hết chỗ giữa hai thẻ mới đánh số lại cả cột.
import type { Slot } from './cards.ts';

export const POSITION_GAP = 1024;

/** Các thẻ cần ghi vị trí mới khi đặt `cardId` ngay sau `afterId` (`null` = lên đầu). `others`: thẻ khác trong cột, theo thứ tự. */
export function placeAfter(others: readonly Slot[], cardId: string, afterId: string | null): Slot[] {
  const at = afterId === null ? 0 : others.findIndex((s) => s.id === afterId) + 1;
  const before = others[at - 1]?.position ?? -1;
  const after = others[at]?.position ?? before + 2 * POSITION_GAP;
  const middle = Math.floor((before + after) / 2);
  if (middle > before) return [{ id: cardId, position: middle }];
  const order = [...others.slice(0, at).map((s) => s.id), cardId, ...others.slice(at).map((s) => s.id)];
  return order.map((id, i) => ({ id, position: (i + 1) * POSITION_GAP }));
}
