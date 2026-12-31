// @aidev/service-board-drafts — tạo nhiều thẻ từ danh sách nháp (F17 R45; ADR-033). Thẻ nháp nào đã thành thẻ nào chỉ nằm trong nhật ký; bảng
// việc và cửa gửi tới trạm đi qua cổng do `service-board` đưa vào.
export const PACKAGE_NAME = '@aidev/service-board-drafts';
export { createDraftSender, type DraftPort } from './create.ts';
