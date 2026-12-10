# F12 — Projects và Settings: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-12-01 | `adapters/git` hàm kiểm repo + `kernel/project`: `project.register` (gốc repo, ≥ 1 commit, không trùng; cảnh báo danh tính / remote / LFS / submodule; fetch branch mặc định) | AC-12-01, AC-12-31 (P1) | M0 | B | todo |
| T-12-02 | `project.update/remove`, `projects.list`, `projects.health` (Phase 1: `identityMissing`) | AC-12-30 (engine) | T-12-01 | B | todo |
| T-12-03 | `kernel/settings`: `settings.get/update` `.strict()`, mặc định (ngôn ngữ theo Windows, theme, nhãn icon, đóng cửa sổ, trần chat); `settings.get` kèm `agentDefaults` + cờ mặc định / đã sửa theo vai trò | AC-12-04, AC-12-09 (engine), AC-12-40 (engine) | M0 | B | todo |
| T-12-04 | `providers.status` (không tốn token, không giá trị key), `isolation.status` (Mức A) | AC-12-06 | M0 | B | todo |
| T-12-05 | `kernel/agents`: `resolveAgent` Phase 1, `agents.resolve({projectId})`, `agent.testModel` | AC-12-08, AC-12-10, AC-12-33 (engine) | T-12-04 | B | todo |
| T-12-06 | UI màn Projects: danh sách + badge (gồm "chưa tin cậy"), thêm project (chọn thư mục, màn xác nhận + tin cậy R2 đọc `project.trustInfo`, `conflict` → tải lại), tab Tổng quan + Agent, mở đúng tab từ ⚠ / ⚙ | AC-12-01 (UI), AC-12-30, AC-12-31 (UI), AC-12-37 (UI) | T-16-05, T-12-02, T-16-02 | D | todo |
| T-12-07 | UI Settings › Chung: ngôn ngữ đổi ngay, theme, nhãn icon, hành vi đóng cửa sổ | AC-12-09 | T-16-05, T-12-03 | D | todo |
| T-12-08 | UI Settings › Agent: provider từ registry + trạng thái đăng nhập + hướng dẫn (`loginHintKey` dịch, `loginCommand` chỉ sao chép), chuỗi agent theo vai trò, nhãn mặc định / đã sửa + "Về mặc định", model, "Kiểm tra model" có xác nhận, kết quả resolve | AC-12-10, AC-12-33, AC-12-40, AC-12-41 | T-12-07, T-12-05 | D | todo |
| T-12-09 | UI Settings › Bảo mật Phase 1: Mức A + giải thích, nút "Xuất gói chẩn đoán" (`pickFolder`, "Kèm transcript" có xác nhận, hiện đường dẫn + dung lượng); trang Jev / Giới hạn "có ở Phase 2" | F12 R10, R12 | T-12-07, T-12-10 | D | todo |
| T-12-10 | `kernel/diagnostics`: `diagnostics.export({targetDir, includeTranscripts?})` → `{path, bytes}`, zip đã che secret (01 §11), không mã nguồn | F12 R12, INV-12, AC-12-39 | M0 | B | todo |
| T-12-11 | i18n theo namespace `locales/<lang>/<ns>.json` + cập nhật `i18n-check`; `docs/glossary.md` (VI / JA / EN) | AC-12-09 (CI), NFR-10 | — | N-d | todo |
| T-12-12 | `project.trust({projectId, configSha, commandsHash})` (lệch → `conflict`) + `project.trustInfo` (Phase 1 không `diff`): liệt kê cấu hình và toàn bộ lệnh ở commit cấu hình, lưu `commandsHash`; `trust.state` trong `projects.list` / `projects.health` | F12 R2, AC-12-37 (engine), AC-12-38 | T-12-01 | B | todo |
| T-12-13 | UI Settings › Bảo mật › Khoá audit (R12b): trạng thái, mã khoá, ngày tạo, số khoá; "Xoay khoá audit" có xác nhận; bridge giả `audit.*` trong engine giả của `apps/ui` để chạy trước khi T-16-12 xong | AC-12-35, AC-12-36 (UI) | T-12-09 | D | todo |
