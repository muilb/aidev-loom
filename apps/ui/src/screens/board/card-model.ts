// Kiểu dùng chung của một thẻ trên bảng (F17), tách riêng để các phần của thẻ không import lẫn nhau.
import type { ApiOutput } from '@aidev/contracts';

/** Phần chỉ máy này biết về một thẻ: đã nhận chưa, session nào, vì sao máy bỏ qua. */
export type CardLocal = ApiOutput<'board.get'>['local'][number];
