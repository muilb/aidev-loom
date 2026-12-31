// Kiểu dùng chung của một thẻ trên bảng (F17), tách riêng để các phần của thẻ không import lẫn nhau.
import type { ApiOutput, BoardCard } from '@aidev/contracts';

/** Phần chỉ máy này biết về một thẻ: đã nhận chưa, session nào, vì sao máy bỏ qua. */
export type CardLocal = ApiOutput<'board.get'>['local'][number];

/** Bước đang chạy (R18). Trạm giữ lại bước cuối sau khi có PR, nên chỉ thẻ "Đang làm" mới có bước đang chạy. */
export const runningStep = ({ card, claim }: BoardCard): string | null => (card.state === 'doing' ? (claim?.step ?? null) : null);
