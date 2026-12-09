# F01 — Cây session: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-01-01 | `kernel/views/tree.ts`: `session.tree` (lọc, tìm, ≤ 50 gốc / thư mục, cursor, `health.identityMissing`); `session.rename/pin/archive` | AC-01-05, AC-01-06, AC-01-09, INV-11 | M0, T-04-08 | B | todo |
| T-01-02 | UI cây: thứ tự R1, thư mục bung / thu gọn nhớ qua `ui.*`, ký hiệu trạng thái + `○` chat rảnh, thang xám | AC-01-01, AC-01-08, AC-01-12 | T-16-05 | C2 | todo |
| T-01-03 | UI menu chuột phải (mục Phase 1) + phím trong cây (`↑↓←→`, `Enter`, `F2`, `Shift+F10`), xác nhận khi lưu trữ session đang chạy | AC-01-06, AC-01-07 | T-01-02 | C2 | todo |
| T-01-04 | UI lọc + tìm (engine lọc), "Xem thêm" | AC-01-05, AC-01-09 | T-01-02 | C2 | todo |
| T-01-05 | UI realtime qua topic `sessions`, tooltip lý do chờ (`queued`) | AC-01-11 | T-01-02, T-04-09 | C2 | todo |
| T-01-06 | "+ Thêm project" cuối cây → luồng thêm project (F12), project mới thành project đang chọn | AC-01-14 | T-01-02, T-12-06 | C2 | todo |
