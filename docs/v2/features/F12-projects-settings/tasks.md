# F12 — Projects và Settings: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-12-01 | `adapters/git` hàm kiểm repo + `kernel/project`: `project.register` (gốc repo, ≥ 1 commit, không trùng; cảnh báo danh tính / remote / LFS / submodule; fetch branch mặc định) | AC-12-01, AC-12-31 (P1) | M0 | B | todo |
| T-12-02 | `project.update/remove`, `projects.list`, `projects.health` (Phase 1: `identityMissing`) | AC-12-30 (engine) | T-12-01 | B | todo |
| T-12-03 | `kernel/settings`: `settings.get/update` `.strict()`, mặc định (ngôn ngữ theo Windows, theme, nhãn icon, đóng cửa sổ, trần chat) | AC-12-04, AC-12-09 (engine) | M0 | B | todo |
| T-12-04 | `providers.status` (không tốn token, không giá trị key), `isolation.status` (Mức A) | AC-12-06 | M0 | B | todo |
| T-12-05 | `kernel/agents`: `resolveAgent` Phase 1, `agents.resolve({projectId})`, `agent.testModel` | AC-12-08, AC-12-10, AC-12-33 (engine) | T-12-04 | B | todo |
| T-12-06 | UI màn Projects: danh sách + badge, thêm project (chọn thư mục, màn xác nhận + tin cậy R2), tab Tổng quan + Agent, mở đúng tab từ ⚠ / ⚙ | AC-12-01 (UI), AC-12-30, AC-12-31 (UI) | T-16-05, T-12-02, T-16-02 | D | todo |
| T-12-07 | UI Settings › Chung: ngôn ngữ đổi ngay, theme, nhãn icon, hành vi đóng cửa sổ | AC-12-09 | T-16-05, T-12-03 | D | todo |
| T-12-08 | UI Settings › Agent: provider từ registry + trạng thái đăng nhập + hướng dẫn, chuỗi agent theo vai trò, model, "Kiểm tra model" có xác nhận, kết quả resolve | AC-12-10, AC-12-33 | T-12-07, T-12-05 | D | todo |
| T-12-09 | UI Settings › Bảo mật Phase 1: Mức A + giải thích, nút "Xuất gói chẩn đoán"; trang Jev / Giới hạn "có ở Phase 2" | F12 R10, R12 | T-12-07, T-12-10 | D | todo |
| T-12-10 | `kernel/diagnostics`: gói chẩn đoán đã che secret | F12 R12, INV-12 | M0 | B | todo |
| T-12-11 | i18n theo namespace `locales/<lang>/<ns>.json` + cập nhật `i18n-check`; `docs/glossary.md` (VI / JA / EN) | AC-12-09 (CI), NFR-10 | — | N-d | todo |
| T-12-12 | `project.trust` + màn xác nhận R2: liệt kê cấu hình và toàn bộ lệnh ở commit cấu hình, lưu `commandsHash` | F12 R2 | T-12-01 | B | todo |
