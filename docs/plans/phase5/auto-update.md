# Tự cập nhật app: ghi chú trước cho Phase 5

Ghi 2026-12-30 theo yêu cầu của Owner. Đây là phân tích ban đầu, chưa phải đặc tả; chưa viết code, chưa thử thật.

**Nhu cầu:** khoảng 2 bản mỗi tuần.

**Hướng đề xuất:** `electron-updater` đọc GitHub Releases của `Brycen-VietNam/aidev-releases`. Giữ repo này public để máy người dùng không cần token, kể cả khi repo code chuyển sang private. App tải bản mới ở nền, người dùng bấm "Khởi động lại để cập nhật".

| Việc phải lo | Ghi chú |
|---|---|
| Ký số bộ cài | Làm trước khi bật tự cập nhật. Hỏi chứng thư sớm. Cần thử `electron-updater` xử lý bộ cài chưa ký ra sao |
| Quyền ghi repo release | Ít người có quyền, bật xác thực hai lớp |
| Dung lượng | App sau khi cài khoảng 1,2 GB, chủ yếu là Claude và Codex. Bật `nsis.differentialPackage` (đang `false`), đo lượng tải thật |
| Trạm | Lệch `STATION_PROTOCOL` thì app không nối được. Bản đổi giao thức phải cập nhật trạm cùng lúc |
| Việc đang chạy | Chỉ cài khi không có lượt nào chạy |
| Bản lỗi | Phát hành bản số cao hơn, không hạ phiên bản |
| Giấy phép | Bộ cài kèm `claude.exe`: xác nhận điều kiện phát lại và đăng nhập với Anthropic trước khi đăng công khai. Codex (Apache-2.0) phải kèm file giấy phép |

**Phát hành:** hai kênh, `beta` cho vài người thử trước rồi mới tới `ổn định`. Một lệnh gồm build, kiểm tra, ký và đăng, chạy được trên máy cá nhân khi GitHub Actions không chạy.

**Trước khi có phần này:** cài tay từ `aidev-releases`.
