# F01 — Cây session: plan Phase 1 (bản nháp)

AC Phase 1: AC-01-01, 05, 06, 07 (một phần), 08, 09, 11, 12, 14 ([ac-scope](../ac-scope.md#f01--cây-session-spec-ghi-phase-1-nhiều-ac-cần-tính-năng-phase-sau)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `kernel/views/tree.ts` | `session.tree({filter, projectId?, query?, cursor})` → `{chats, loose, projects[{project, roots, nextCursor, health}]}`; ≤ 50 gốc mỗi thư mục; lọc phía engine; `health` Phase 1 chỉ có `identityMissing` (các cờ khác luôn `false`) |
| `kernel/session/` | `rename / pin / archive` (archive session đang chạy = cancel rồi archive, cùng transaction cho mỗi bước) |
| `apps/ui/src/screens/sessions/tree/` | thứ tự R1, thư mục bung / thu gọn (nhớ trong `ui.*`), ký hiệu trạng thái R6 + ngoại lệ chat `○`, tooltip lý do chờ, menu chuột phải (mục Phase 1), phím trong cây, "Xem thêm", "+ Thêm project" |

## 2. Dữ liệu
Không thêm bảng. Index `sessions(project_id, updated_at)` (đã có trong 001) và tìm theo tiêu đề / yêu cầu / tên workflow:
đề xuất bảng FTS5 `sessions_fts` (trigram) trong migration 002 nếu LIKE không đạt AC-01-09 (< 100 ms với 1 000 session) —
đo trước ở T-01-01, chỉ thêm khi cần.

## 3. Test
- Engine: phân trang 120 gốc (AC-01-05), lọc 1 000 session < 100 ms (AC-01-09, đo trên runner Windows), archive đang chạy (AC-01-06).
- UI (engine giả): thứ tự (AC-01-01), bàn phím (AC-01-07), thang xám (AC-01-12 — so ảnh / kiểm ký hiệu), nhớ thu gọn (AC-01-08 qua E2E).
- Realtime ≤ 1 s qua topic `sessions` (AC-01-11).

## 4. Rủi ro
Cây dùng chung dữ liệu với nhiều màn → cache TanStack Query theo khoá `['tree', filter]`, invalidate theo event `sessions`; không poll (R12).
