# F12 — Projects và Settings: plan Phase 1 (bản nháp)

Phase 1 theo F12 §4: R1, R2, R3, R4, R5 (chỉ Claude), R6, R7, R10, R12, R13, R14, R22 (badge thiếu danh tính), R23 (tab
Tổng quan, tab Agent), R24. AC Phase 1: AC-12-01, 04, 06, 08, 09, 10, 30, 31 (một phần), 33 ([ac-scope](../ac-scope.md#f12--projects-settings-phase-1-r1-r2-r3-r4-r5-r6-r7-r10-r12-r13-r14-r22-r23-r24)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `adapters/git` | thêm hàm chỉ đọc: `repoRoot(path)`, `hasCommit`, `identity()`, `remoteDefaultBranch('origin')`, `usesLfs`, `hasSubmodules`; fetch branch mặc định một lần (qua khoá repo) |
| `kernel/project/` | `project.register` (kiểm R1, lỗi có lý do + đường dẫn gốc đúng), `update` (tên, branch base, tên biến env cho phép), `remove` (chỉ gỡ khỏi app), `projects.list`, `projects.health` (Phase 1: `identityMissing`); màn tin cậy R2: đọc `.aidev/` ở commit cấu hình, liệt kê lệnh, lưu `commandsHash` (`project.trust`) |
| `kernel/settings/` | `settings.get/update` (khoá `.strict()`, giới hạn giá trị), mặc định: ngôn ngữ theo Windows (vi / ja, khác → vi), theme, nhãn icon, hành vi đóng cửa sổ, trần chat |
| `kernel/agents/` | `resolveAgent(role, ctx)` Phase 1 (02 §7.2: chuỗi ưu tiên, đăng nhập, năng lực; chưa có `readScope`, `team_restricted`, `diversity`); `agents.resolve({projectId})` cho mọi vai trò; `providers.status` (không tốn token, không trả giá trị key); `agent.testModel` (tốn token, UI hỏi xác nhận) |
| `kernel/diagnostics/` | "Xuất gói chẩn đoán" (01 §11): log + phiên bản + cấu hình đã che secret, zip vào thư mục người dùng chọn |
| `apps/ui/src/screens/projects/` | danh sách + badge (R22), thêm project (hộp thoại OS qua `window.aidev.dialog.pickFolder`, màn xác nhận + tin cậy R2), chi tiết tab Tổng quan + Agent (R23), mở đúng tab từ ⚠ / ⚙ (R24) |
| `apps/ui/src/screens/settings/` | Chung (R13: ngôn ngữ đổi ngay, theme, nhãn icon, đóng cửa sổ), Agent (R5, R6, R7), Bảo mật (R10 Mức A, R12 gói chẩn đoán); Jev, Giới hạn: trang "có ở Phase 2" |
| `scripts/i18n-check.ts` | đọc `locales/<lang>/<ns>.json` theo namespace (T-12-11) |
| `docs/glossary.md` | thuật ngữ VI / JA / EN (F12 §8); người dùng tiếng Nhật do Owner chỉ định duyệt trước demo |

## 2. Test
- Engine + git thật trong thư mục tạm: thư mục con của repo (AC-12-01), repo thiếu `user.email` + không `origin` (AC-12-31 phần Phase 1), badge (AC-12-30).
- `settings.update` key lạ → `invalid_input` (AC-12-04).
- `providers.status` với env có key giả: output và log không chứa giá trị (AC-12-06).
- `agents.resolve` = snapshot của session mới (AC-12-08); provider giả `write: false` không vào ô implementer (AC-12-10).
- UI: đổi 日本語 ngay (AC-12-09) + i18n-check theo namespace; "Kiểm tra model" hỏi xác nhận, huỷ → không gọi (AC-12-33).

## 3. Rủi ro
- Ngôn ngữ mặc định theo Windows: lấy từ main (`app.getPreferredSystemLanguages()`) truyền cho engine lúc khởi động; test giả lập cả `ja-JP`, `vi-VN`, `en-US`.
- Gói chẩn đoán có thể lộ secret → chạy qua `redactSecrets` + test với key giả.
