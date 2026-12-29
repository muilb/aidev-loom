# Đo bảng 5 000 thẻ (F17)

Nhánh này chỉ để đo, **không gộp vào đâu**. Muốn đo bản mới thì gộp nhánh cần đo vào đây ở máy.

Kết quả ghi vào thư mục ở biến `DO_RA` (vắng thì thư mục tạm của hệ điều hành), và in ra màn hình. Mỗi lúc chỉ chạy một phần.

1. Trạm và engine, gồm số lần đọc cài đặt trong một lần `board.get`:
   `pnpm exec vitest run apps/station/test/two-apps/do-bang.test.ts --pool=threads --maxWorkers=1`
2. Màn hình, trên bản đóng gói:
   `pnpm --filter @aidev/desktop run pack:dir:e2e`, rồi `pnpm --filter @aidev/desktop exec playwright test do-bang`

`tools-do/seed.mjs` tạo dữ liệu: mỗi thẻ khoảng 1,5 KB; 10% Backlog, 4% ở sprint đang mở, còn lại đã xong ở 20 sprint cũ.
Dữ liệu nằm trong thư mục tạm và tự xoá khi chạy hết. Dừng giữa chừng thì xoá tay `aidev do …`, `aidev-station-…`.
