# F03 — Màn hình session: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-03-01 | UI header Phase 1: tiêu đề sửa được, chip trạng thái (+ lý do chờ), đồng hồ, Dừng (xác nhận, "Đang dừng…"), nút hợp lệ theo trạng thái | AC-03-06, AC-03-15 (chip) | T-16-05 | C2 | todo |
| T-03-02 | UI tab Hội thoại: markdown an toàn, tool call thu gọn / bung, tool bị chặn, tải theo trang khi cuộn lên, tự cuộn khi ở cuối | AC-03-01, AC-03-07, AC-03-08 | T-03-01 | C2 | todo |
| T-03-03 | UI đổi session: bỏ dữ liệu cũ ngay, chuyển kênh `session:<id>`, không gửi command cho session cũ | AC-03-04 | T-03-01 | C2 | todo |
| T-03-04 | Engine: `session.get`, `session.transcript` (trang ≤ 200, đọc theo offset), `session.events`, topic `session:<id>` | AC-03-03, NFR-01, INV-11 | T-06-02 | A | todo |
