# Phase 2: biên bản đóng phase (M3)

Biên bản đóng Phase 2 theo [kế hoạch Phase 2](README.md) §3 và §6 (Làn 2), cùng mẫu với
[phase-review của Phase 1](../phase1/phase-review.md). Duet gom số liệu ngày 2026-12-28 trên `int/p2-2a` @ `25a759b0`
(bản đã demo), từ `size-check`, `trace-check`, log CI của commit này và danh sách PR trên GitHub. Kết quả demo do
Ra Soat ghi ở [demo-checklist](demo-checklist.md) (PR #716).

**Kết quả: năm tiêu chí thoát có căn cứ; tiêu chí 2 còn nợ phần Codex trên bản mới. Owner chốt M3 đạt ngày 2026-12-28
(theo biên bản demo của Ra Soat) và duyệt các quyết định ở §6 cùng ngày, gồm phạm vi Phase 3.**

## 1. Tiêu chí thoát (kế hoạch §3)

| # | Tiêu chí | Kết quả | Căn cứ |
|---|---|---|---|
| 1 | Workflow built-in `implement` chạy tới PR | **đạt** | Demo của Owner trên bản đóng gói `25a759b0`: đủ 8 bước, PR thật trên GitHub có nhãn `aidev`. E2E `implement` trên bản đóng gói (remote bare cục bộ, `gh` giả) xanh trong e2e.yml |
| 2 | Chat / agent chọn được Claude hoặc Codex | **Claude đạt; Codex còn nợ** | Demo: đổi `sonnet` → `haiku` → `sonnet` trong một chat. Codex dựa vào lần chạy thật ngày 2026-12-23 ([T-06-34](t-06-34-codex-that.md)) trên bản cũ hơn; Codex trên máy Owner chưa đăng nhập được. Owner chốt M3 không chờ phần này |
| 3 | Mọi INV (INV-01…INV-21) có test | **đạt** | `trace-check --phase 2`: 296 / 296 ID bắt buộc có test, gồm 21 INV; mỗi INV có ít nhất 4 file test nhắc mã của nó |
| 4 | Fake agent + fake decision chạy được mọi nhánh | **đạt** | `gates (windows-latest)` xanh trên `25a759b0`; e2e.yml chạy tay trên commit này 63 / 63 ca đạt |
| 5 | `decide` rẽ đúng với Jev thật, đi nhánh dự phòng khi tắt Jev / thiếu khoá | **đạt** | Demo: bốn ca (Jev tắt, `docs`, `bugfix`, thiếu khoá) đi đúng bước. Hai lỗi Jev thấy khi thử trên Windows đã sửa ở #683 (T-14-18) trước bản demo |

## 2. Chỉ số sức khỏe (03 §6)

Đo trên `int/p2-2a` @ `25a759b0` (code giống hệt bản demo).

| Chỉ số | Giá trị | Ghi chú |
|---|---|---|
| LOC lõi `packages/kernel` | 7 736 / 9 000 | Trần nâng ở ADR-015, ADR-017 |
| LOC `packages/services/project` | 1 600 / 1 600 | **Chạm trần** |
| LOC `packages/services/config` | 1 199 / 1 200 | ≥ 90 % trần |
| LOC `packages/services/views` | 1 393 / 1 400 | ≥ 90 % trần |
| LOC `packages/services/review` | 598 / 600 | ≥ 90 % trần |
| LOC `packages/services/workflow-catalog` | 990 / 1 000 | ≥ 90 % trần |
| LOC `packages/services/audit` | 939 / 1 000 | ≥ 90 % trần |
| LOC `packages/services/decisions` | 845 / 900 | ≥ 90 % trần |
| LOC `packages/services/memory-retrieval` | 1 653 / 2 400 | ADR-018 |
| LOC `packages/services/memory` | 1 280 / 3 000 | ADR-016 |
| LOC `packages/services/agents` | 700 / 1 000 | |
| LOC `packages/services/diagnostics` | 381 / 600 | |
| LOC `packages/services/settings` | 261 / 500 | |
| File lớn nhất | 400 dòng | `packages/engine-host/src/engine.ts`; đúng trần 400 dòng / file |
| Số ADR | 18 | Phase 2 thêm ADR-015 đến ADR-018; mục tiêu v1 ≤ 30 |
| AC và INV | 364 AC `approved`, 21 INV | 454 file test có ghi ID |
| ID bắt buộc tới hết Phase 2 có test | 296 / 296 | `trace-check --phase 2` xanh; 81 ID của Phase 3 trở đi chưa có test (chỉ báo) |
| Test | 7 385 đạt, 76 bỏ qua (585 file) | Job `gates (windows-latest)` của `25a759b0` |
| Coverage | 95,31 % statements, 96,85 % dòng | Ngưỡng 85 % |
| E2E bản đóng gói | 63 / 63 ca | Ca ảnh 6 màn VI / JA (AC-16-10) đạt |
| Thời gian `ci` trên `int/p2-2a` | trung vị 23,8 phút (2,4 – 31,5) | 30 lần xanh gần nhất; job Windows chiếm phần lớn |
| `ci` trên `int/p2-2a` (push) | 160 xanh, 6 đỏ, 262 bị huỷ | Bị huỷ vì lần push sau huỷ lần đang chạy (`cancel-in-progress`) |
| Bundle renderer | 1 497 574 B | Phase 1: 948 972 B |

Test chập chờn đã biết trên Windows CI: kill cả cây ở `adapters/process`, hai test đo thời gian (trần 3 s và 0,5 s).

## 3. Luồng PR và uỷ quyền duyệt (03 §11.5)

Từ 2026-12-16 tới 2026-12-28 (PR #156 – #717, không tính 18 PR của sprint giao diện vào `int/ui-447`):

| Chỉ số | Giá trị |
|---|---|
| PR đã merge | 531 (427 vào `int/p2-2a`, 104 vào `main`); 3 PR đóng không merge |
| Revert | 0 |
| Mức 2 (`risk:2`) | 426 PR (80 %); từ lúc mở tới lúc merge: trung vị 0,9 giờ, lâu nhất 61,9 giờ |
| Mức 1 (`risk:1`) | 66 PR (12 %); trung vị 0,5 giờ, lâu nhất 13,3 giờ |
| Mức 0 (`risk:0`) | 39 PR (7 %); trung vị 0,5 giờ, lâu nhất 14,2 giờ |
| Tỉ lệ Approver trùng với Owner | Chưa có số liệu: `docs/approvals.log.md` chưa có dòng nào |

Nhiều PR chỉ có tài liệu bị gắn mức 2 vì tiêu đề không có mã task (ví dụ #686, #716).

## 4. Việc còn nợ của Phase 2

1. **Thử lại chat với Codex thật** trên bản mới, khi Codex đăng nhập được trên máy Owner (tiêu chí 2).
2. **Thử trên Windows chưa làm:** thông báo của Windows khi có việc chờ (T-16-33) trên bản cài đặt; giết engine giữa lượt rồi chạy tiếp, so số token của lượt bị ngắt.
3. **Chưa sửa, đã biết:** số lượt đang chạy của Claude / Codex luôn là 0; app còn icon mặc định của Electron.

## 5. Việc chuyển sang Phase 3

| Task | Việc |
|---|---|
| T-08-22 | Kiểm cây sạch trên repo 50 000 file từ 2,9–3,5 s xuống khoảng 1,5 s (phần còn lại của T-08-14) |
| T-06-51 | Xem xét: mỗi bước dùng `agent` của chính nó |
| T-08-15 | Xem xét: `max_diff_lines` với file nhị phân |
| T-09-11 | Khối `memory` trên thẻ duyệt (F09 R14) |
| T-03-32, T-03-33, T-03-34, T-09-18, T-12-52, T-12-53, T-13-25, T-16-48, T-16-49 | Sprint giao diện (12 AC mới của #680), đang làm ở #690 trên nhánh `int/ui-447` |
| (chưa có task) | Điều phối nhiều người (F17, ADR-019): làm ở đầu Phase 3. Bản nháp nằm trong tài liệu riêng của Owner, chưa đưa lên repo |

Ngoài ra: các AC ghi Phase 3 ở dòng "Theo phase" của từng spec (81 ID chưa có test); F07 (Phase 3), F11 (Phase 4).

## 6. Quyết định của Owner (2026-12-28)

| # | Việc | Quyết định |
|---|---|---|
| 1 | Biên bản demo M3 (#716) | **Merge** vào `int/p2-2a` |
| 2 | Biên bản này (#729) | **Merge** vào `int/p2-2a` |
| 3 | Gộp `int/p2-2a` vào `main` (#730) | **Merge** khi CI và e2e chạy lại trên commit int cuối đều xanh |
| 4 | Bảy package chạm hoặc sát trần LOC (§2) | **Không nâng trần.** Tách package khi có task chạm tới |
| 5 | Thử lại Codex | Thử lại khi máy Owner đăng nhập được Codex; **không chặn việc nào** |
| 6 | Phạm vi Phase 3 | **Chốt:** các việc chuyển sang ở §5, sprint giao diện đang làm (#690), và phần điều phối nhiều người (F17, ADR-019) làm ở đầu phase |
| 7 | Nhãn mức rủi ro | PR chỉ đổi file kế hoạch hoặc biên bản về **mức 0**, không cần hỏi Owner. Đặc tả và PR vào `main` vẫn hỏi Owner. Sửa quy tắc ở một PR riêng |
