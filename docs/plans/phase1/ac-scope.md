# Phạm vi AC của Phase 1 (bản nháp, chờ Owner duyệt)

Quy ước: **P1** = có test và được nghiệm thu ở Phase 1. **P1 một phần** = test Phase 1 phủ phần làm được, phần còn lại
nghiệm thu ở phase ghi trong ngoặc (AC chỉ `done` khi đủ). **Dời Pn** = chưa làm ở Phase 1.
Cột "Vì sao" chỉ ghi cho AC dời. `trace-check --scope` (T-16-15) đọc các dòng `P1` và `P1 một phần` của file này.

## F16 — Khung ứng dụng (spec không chia phase)

| AC | Phase | Vì sao |
|---|---|---|
| AC-16-01 | P1 | |
| AC-16-02 | P1 | |
| AC-16-03 | Dời P2 | Màn Memory (F15) từ Phase 2 |
| AC-16-04 | Dời P2 | Approval (F09) từ Phase 2 |
| AC-16-05 | Dời P2 | Codex từ Phase 2 (Phase 1 kiểm cùng hành vi với "claude chưa đăng nhập" trong test của T-16-07, không nhận AC) |
| AC-16-06 | Dời P3 | Editor workflow (F05) từ Phase 3 |
| AC-16-07 | P1 | |
| AC-16-08 | P1 | |
| AC-16-09 | P1 | |
| AC-16-10 | P1 | 6 màn chụp ở VI/JA; Workflows / Memory / Audit là trang trống có thông báo "có ở phase sau" |
| AC-16-11 | P1 | |
| AC-16-12 | P1 | Session `running` = chat đang trả lời |
| AC-16-13 | Dời P2 | Tạm dừng ở ranh giới bước (F03 R1) từ Phase 2 |
| AC-16-14 | Dời P2 | Cần bước `check`; Phase 1 vẫn làm "Thoát ngay" (R18) và test với chat đang chạy |
| AC-16-15 | Dời P2 | Cần session `waiting(approval)` |
| AC-16-16 | P1 | |

## F01 — Cây session (spec ghi Phase 1, nhiều AC cần tính năng phase sau)

| AC | Phase | Vì sao |
|---|---|---|
| AC-01-01 | P1 | |
| AC-01-02 | Dời P4 | Session con (fanout F11) |
| AC-01-03 | Dời P2 | Session con chờ approval |
| AC-01-04 | Dời P2 | Chỉ chat ở Phase 1, mà chat chờ lượt sau không tính "cần tôi" (F04 R2b) — bộ lọc vẫn có, test với dữ liệu giả |
| AC-01-05 | P1 | |
| AC-01-06 | P1 | |
| AC-01-07 | P1 một phần (P2) | Mục menu Phase 1: Đổi tên, Ghim, Lưu trữ, Dừng, Mở trong cửa sổ mới, Sao chép yêu cầu; "Mở PR", "Sao chép tên branch", "Chạy lại", "Mở thư mục worktree" từ Phase 2 |
| AC-01-08 | P1 | |
| AC-01-09 | P1 | |
| AC-01-10 | Dời P2 | Tin cậy lại (F12 R2b) |
| AC-01-11 | P1 | 3 chat cùng trả lời, `maxParallel` mặc định 2 |
| AC-01-12 | P1 | |
| AC-01-13 | Dời P2 | PR (F10) |
| AC-01-14 | P1 | |

## F02 — Session mới (Phase 1 tối thiểu: chat)

| AC | Phase | Vì sao |
|---|---|---|
| AC-02-01 | Dời P2 | Workflow `implement` |
| AC-02-02 | Dời P2 | Form tham số (R4) |
| AC-02-03 | Dời P4 | `implement-each` |
| AC-02-04 | P1 | Test `validateSessionInput` với workflow test `input.request: required` / `none`; UI ẩn ô yêu cầu |
| AC-02-05 | Dời P2 | Workflow `workspace: worktree` |
| AC-02-06 | P1 | Xem trước của `chat` |
| AC-02-07 | P1 | |
| AC-02-08 | P1 | |
| AC-02-09 | P1 | |
| AC-02-10 | Dời P3 | Gợi ý Jev |
| AC-02-11 | P1 | |
| AC-02-12 | Dời P2 | Base / worktree (F10) |
| AC-02-13 | Dời P2 | Tin cậy lại |
| AC-02-14 | Dời P2 | Budget trong Xem trước theo trần (F12 R9) |

## F03 — Màn hình session (Phase 1: R1 tối thiểu, R4, R8, R9, R10)

| AC | Phase | Vì sao |
|---|---|---|
| AC-03-01 | P1 | |
| AC-03-02 | Dời P2 | Cần check đang chạy; Phase 1 test Dừng với lượt agent (AC-04-04) |
| AC-03-03 | P1 | |
| AC-03-04 | P1 | |
| AC-03-05 | Dời P2 | Resume chọn bước |
| AC-03-06 | P1 | Nút theo trạng thái của R1 Phase 1 (Dừng); `conflict` cho command sai trạng thái |
| AC-03-07 | P1 | |
| AC-03-08 | P1 | |
| AC-03-09 | Dời P2 | `decide` |
| AC-03-10 | Dời P3 | Theo vòng |
| AC-03-11 | Dời P3 | Theo vòng |
| AC-03-12 | Dời P3 | Finding |
| AC-03-13 | Dời P2 | Memory |
| AC-03-14 | Dời P2 | Branch / PR (phần "queued hết slot" kiểm trong AC-01-11) |
| AC-03-15 | P1 một phần (P2) | Phase 1: chip trạng thái; dải bước từ Phase 2 |

## F04 — Chat (R10 Phase 2)

| AC | Phase | Vì sao |
|---|---|---|
| AC-04-01 | P1 | |
| AC-04-02 | P1 | |
| AC-04-03 | P1 | |
| AC-04-04 | P1 | |
| AC-04-05 | P1 | |
| AC-04-06 | Dời P2 | Cần approval; Phase 1 test "chat rảnh không tính Cần bạn, không thông báo" trong T-04-20 |
| AC-04-07 | P1 một phần (P2) | Phase 1: Claude sonnet → opus; phần Codex Phase 2 |
| AC-04-08 | P1 | |
| AC-04-09 | P1 | |
| AC-04-10 | P1 | Trần mặc định cấp app (README §8 Q4) |
| AC-04-11 | P1 | |

## F06 — Bước agent (theo F06 §4 "Theo phase")

P1: AC-06-01, 04, 05, 06, 07, 08, 10, 13, 14, 19, 21, 22, 23, 24, 26, 27. Dời P2: AC-06-02, 03, 09, 11, 12, 15, 16, 17, 18, 20, 25.
AC-06-28…35 không có trong danh sách phase của F06 §4: đề xuất P1 cho AC-06-32 (chat không project → profile `none`) và
AC-06-33 (rate limit / quota) vì chat cần; AC-06-28…31, 34, 35 dời P2 (command, settings repo, skill, Codex, `output_schema`).
**Cần phiên spec bổ sung các AC này vào F06 §4.**

## F12 — Projects, Settings (Phase 1: R1, R2, R3, R4, R5, R6, R7, R10, R12, R13, R14, R22, R23, R24)

| AC | Phase | Vì sao |
|---|---|---|
| AC-12-01 | P1 | |
| AC-12-02 | Dời P2 | Bước `check` |
| AC-12-03 | Dời P2 | Reviewer; Phase 1 có test tương đương với `assistant` trong T-12-05 |
| AC-12-04 | P1 | |
| AC-12-05 | Dời P2 | `maxParallel` sửa được từ R8 (Phase 2) |
| AC-12-06 | P1 | |
| AC-12-07 | Dời P2 | R9 |
| AC-12-08 | P1 | |
| AC-12-09 | P1 | |
| AC-12-10 | P1 | Kiểm bằng provider giả có `write: false` trong test registry |
| AC-12-11…29 | Dời P2/P3 | R15–R21, R6b, R6c, R2b, R2c, Codex, review |
| AC-12-30 | P1 | ⚠ "thiếu danh tính git" |
| AC-12-31 | P1 một phần (P2) | Phase 1: thêm được + 2 cảnh báo + badge + tạo chat được; chặn workflow ghi file từ Phase 2 |
| AC-12-32 | Dời P2 | R3c |
| AC-12-33 | P1 | |
| AC-12-34 | Dời P2 | R14b |

## INV áp dụng ở Phase 1

INV-01, 02, 03, 04, 05, 09 (chỉ budget chat, không có con), 10, 11, 12, 13. Các INV khác gắn với tính năng Phase 2+.
