# F01 — Cây session: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-01-01 | `kernel/views/tree.ts`: `session.tree` (lọc, tìm, ≤ 50 gốc / thư mục, cursor, `health.identityMissing`); `session.rename/pin/archive` | AC-01-05, AC-01-06, AC-01-09, INV-11 | M0, T-04-08 | B | done |
| T-01-02 | UI cây: thứ tự R1, thư mục bung / thu gọn nhớ qua `ui.*`, ký hiệu trạng thái + `○` chat rảnh, thang xám | AC-01-01, AC-01-08, AC-01-12 | T-16-05 | C2 | done |
| T-01-03 | UI menu chuột phải (mục Phase 1) + phím trong cây (`↑↓←→`, `Enter`, `F2`, `Shift+F10`), xác nhận khi lưu trữ session đang chạy | AC-01-06, AC-01-07 | T-01-02 | C2 | done |
| T-01-04 | UI lọc + tìm (engine lọc), "Xem thêm" | AC-01-05, AC-01-09 | T-01-02 | C2 | done |
| T-01-05 | UI realtime qua topic `sessions`, tooltip lý do chờ (`queued`) | AC-01-11 | T-01-02, T-04-09 | C2 | done |
| T-01-06 | "+ Thêm project" cuối cây → luồng thêm project (F12), project mới thành project đang chọn | AC-01-14 | T-01-02, T-12-06 | C2 | done |
| T-01-07 | UI dòng gợi ý mờ dưới thư mục project bung mà không có session ("Chưa có session · chat ở mục Chats"), phím `←/→` qua dòng gợi ý (B1 chạy thử Phase 1); ảnh chuẩn E2E màn Sessions (`vi-sessions.png`, `ja-sessions.png`) đã sinh lại trên runner Windows từ main có PR #139 (2026-12-15) | F01 R2 | T-01-02 | C2 | done |

## Phase 2 — tasks (draft, chờ Owner duyệt)

Mỗi task ≤ ~400 dòng thay đổi, một PR, tiêu đề `T-01-xx: …`. Luồng, môi trường: [kế hoạch Phase 2](../../../plans/phase2/README.md)
§6, §10. Phụ thuộc dạng `Fxx (…)` là ghi tạm, phiên spec đổi sang mã task thật. Plan: [Phase 2](plan.md#phase-2--plan-draft-chờ-owner-duyệt).

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-01-08 | `service-views` `session.tree`: có bộ lọc hoặc từ khoá → `children` chỉ gồm con khớp, cha vẫn hiện để giữ ngữ cảnh, `childCount` đếm đủ con; `needsYouDescendant` theo `needsUser` (con `waiting(children)`, chat rảnh không tính); test bằng dữ liệu `parent_id` dựng sẵn (Phase 2 chưa có fanout, plan §2); bài đo lọc 1 000 session vẫn < 100 ms | AC-01-03 (engine), AC-01-04 (engine) | M0 | U1 | duet | 1 | todo |
| T-01-09 | `service-views` `session.tree`: `branch` từ `sessions.workspace_json.branch`, `prUrl` từ output bước `git.pr` mới nhất (`kind: 'pr'`, chỉ URL `https://`, còn lại `null`), cho cả gốc lẫn con; đo lại bài lọc 1 000 session (< 100 ms). Topic `sessions` mang hai trường theo Q2 của plan | AC-01-13 (engine) | M0, T-01-08, F10 (worktree, `workspace_json`, output `git.pr`) | B | duet | 1 | todo |
| T-01-10 | UI (engine giả): `applyUpsert` tính lại chấm cam phụ của cha từ `children` (`needsUser`), giữ `childCount`, `branch`, `prUrl` mà event `sessions` không mang; con chuyển `waiting` không reload → `●` của con và chấm phụ của cha ≤ 1 s; bộ lọc "Cần tôi" hiện session `waiting` + cha; engine giả có cây cha–con, lọc như T-01-08 | AC-01-03 (UI), AC-01-04 (UI) | M0 | U1 | duet | 1 | todo |
| T-01-11 | UI badge ⚠ của thư mục project thành nút (chuột, `Enter`, `Space`): mở màn Projects đúng project, tab theo lý do đầu tiên (`trustRequired` → Tổng quan, dùng `tabForHealth` của màn Projects); tooltip và tên đọc liệt kê lý do; cây tải lại sau `project.trust`, `project.fetch`, lỗi `trust_required` khi tạo session (Q3). Ảnh chuẩn màn Sessions đổi → kế hoạch §10.3 | AC-01-10 (UI) | M0, F12 (tab Tổng quan có tin cậy lại R2b) | U1 | duet | 1 | todo |
| T-01-12 | Bridge desktop `window.aidev.shell`: `openExternal(url)` (main chỉ mở URL hợp lệ có giao thức `https:`, còn lại từ chối), `openSessionFolder(sessionId)` (main lấy đường dẫn worktree qua `session.get`, không nhận đường dẫn từ renderer; thư mục không còn → lỗi có lý do); hook E2E ghi lại thay vì mở thật; test main + preload. Dùng chung với link PR ở header F03 và nút "Mở thư mục" của F10 §5 (Q4) | AC-01-13 (desktop) | M0, F10 (đường dẫn worktree trong `session.get`) | U1 | duet | 2 | todo |
| T-01-13 | UI menu R8: "Mở PR" (khi có `prUrl`, gọi `openExternal`), "Sao chép tên branch" (khi có `branch`, chép đúng `aidev/<user>/<seq>-<slug>`); ẩn mục khi thiếu dữ liệu; chọn được bằng bàn phím | AC-01-13 (UI), AC-01-07 | T-01-10, T-01-12 | U1 | duet | 1 | todo |
| T-01-14 | UI menu R8: "Chạy lại" (`session.get` → hộp thoại Session mới điền sẵn workflow, yêu cầu, tham số; Q6), "Mở thư mục worktree" (khi session có worktree, gọi `openSessionFolder`); test bàn phím cho đủ mọi mục R8 | AC-01-07 | T-01-13, F02 (hộp thoại Session mới nhận tham số điền sẵn) | U1 | duet | 1 | todo |
| T-01-15 | E2E bản đóng gói (`provider-fake`, remote bare cục bộ + `gh` giả): session `implement` tới PR → menu có "Mở PR" (hook ghi URL `https://`, không mở trình duyệt) và "Sao chép tên branch" đúng chuỗi; project đổi lệnh check → thư mục hiện ⚠ "cần tin cậy lại", bấm → Projects › Tổng quan. Ảnh chuẩn đổi → kế hoạch §10.3 | AC-01-10, AC-01-13 | T-01-09, T-01-11, T-01-13, M1, F12 (tin cậy lại phía engine, luồng C) | Làn 2 | duet | 1 | todo |
