// Chữ của kho memory trên màn (F15 AC-15-20 phần UI, INV-12): engine đã che secret trong mọi trường trả về (T-15-16); màn
// che thêm một lần nữa bằng cùng bộ che của contracts trước khi hiện, để không có đường nào hiện bản thô (che là idempotent).
// Rồi đổi ký tự vô hình thành dạng thấy được như các màn khác hiện chữ của repo.
import { redactSecrets } from '@aidev/contracts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';

/** Một dòng: tiêu đề, tag, đường dẫn, id. */
export const shownName = (s: string): string => visibleName(redactSecrets(s));

/** Đoạn nhiều dòng: tóm tắt, thân mục, thông báo lỗi. */
export const shownText = (s: string): string => visibleCode(redactSecrets(s));
