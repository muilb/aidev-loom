# F05 — Thư viện và editor workflow: tasks Phase 2 (draft, chờ Owner duyệt)

Plan: [plan.md](plan.md). AC Phase 2: AC-05-09, AC-05-15 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Bảng task

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-05-01 | `adapters/git`: `readConfigTree` đọc thêm nội dung `.aidev/workflows/*.yaml` ở commit cấu hình (≤ 64 KB mỗi file, file lớn hơn bị bỏ và báo), không đọc working tree; test repo tạm có thay đổi chưa commit | AC-05-15 (engine), F05 R3 | M0 | B | duet | 1 | todo |
| T-05-02 | `service-workflow-catalog`: nguồn `project` qua port `ProjectWorkflowSource` (engine-host nối `ConfigReader` + parse YAML); gộp `built-in` < `project`, trùng `id` → cả hai dòng `overridden`, dòng bị che `effective: false`; `workflow.list({projectId, includeShadowed})`, `workflow.get` / `workflow.preview` nhận `source`; file sai schema / major lạ bỏ qua kèm lý do; cache theo `(projectId, configSha)` | AC-05-15 (engine), F05 R1 | T-05-01, M0, F12 (project đã đăng ký, commit cấu hình) | U2 | duet | 2 | todo |
| T-05-03 | `workflow.preview` đủ DSL Phase 2: mỗi bước trả `when`, `on_fail` (`goto`, `max_attempts`, `feedback`), bước `policy` tự chèn `auto: true` bằng hàm chèn dùng chung với runner (02 §3.8 quy tắc 6); test với `implement.yaml` (`test` → `code`, `policy` ngay trước `pr`) | AC-05-09 (engine) | T-05-02, M0, F06 (`implement.yaml` built-in, hàm chèn bước tự động; luồng A) | U2 | duet | 2 | todo |
| T-05-04 | UI màn Workflows: sidebar danh sách nhóm theo nguồn (`built-in` / `project:<tên>`), mỗi dòng tiêu đề, id, mô tả, số bước, nhãn "ghi đè" kèm cảnh báo; ô đổi project của màn (không đổi project đang chọn); nhớ workflow đang xem (F16 R4); chưa chọn workflow → khung chính ghi "Chọn một workflow để xem trước"; lỗi đọc project chỉ báo ở nhóm project; namespace `locales/*/f05.json`, thuật ngữ mới vào `docs/glossary.md`; engine giả `screens/workflows/fake.ts`; chạy `e2e.yml` với `update_screenshots` trên nhánh PR để sinh lại `vi-workflows.png`, `ja-workflows.png` | AC-05-15 (UI) | M0, F16 (ô đổi project của màn, `ui.workflows`) | U2 | duet | 1 | todo |
| T-05-05 | UI khung xem trước: danh sách bước đánh số, `on_fail` vẽ mũi tên lùi `✕→ <đích>` kèm số lần tối đa, bước có `when` hiện điều kiện, bước `policy` tự chèn hiện mờ kèm chữ "tự chèn" (không chỉ dựa vào màu, NFR-09); không có nút Lưu / Nhân bản / Dry-run; điều khiển bằng bàn phím; giao diện lúc chưa chọn workflow giữ nguyên như T-05-04; tên file không chứa chữ `policy` | AC-05-09 (UI), AC-05-15 (UI) | T-05-04 | U2 | duet | 1 | todo |
| T-05-06 | E2E bản đóng gói `workflows.e2e.ts`: repo thử có `.aidev/workflows/` (một workflow mới + một workflow ghi đè built-in) → màn hiện nhóm built-in và project, nhãn "ghi đè" ở cả hai dòng; xem trước `implement` có `test ✕→ code` và bước `policy` mờ; không có nút Lưu / Nhân bản / Dry-run | AC-05-09, AC-05-15 | T-05-02, T-05-03, T-05-05 | U2 | duet | 1 | todo |
| T-05-07 | Tải artifact `e2e-screenshot-baselines` từ lần chạy `e2e.yml` (`update_screenshots`) trên nhánh PR của T-05-04, xem từng ảnh (không chữ tràn / cắt, JA không ra ô vuông), commit `vi-workflows.png`, `ja-workflows.png` vào nhánh PR đó trước khi merge | AC-16-10 (ảnh chuẩn) | T-05-04 | U2 | local | 1 | todo |

## 2. Ghi chú

- Ready (03 §9) cần đóng câu hỏi mở của [plan](plan.md#10-câu-hỏi-mở-cho-owner) liên quan: T-05-02 (câu 1, 4, 5),
  T-05-03 (câu 3), T-05-04 (câu 2, 8), T-05-07 (câu 8).
- T-05-01 làm được ngay sau M0 trong sóng 2a (luồng B); các task còn lại thuộc sóng 2b.
- Phụ thuộc vào feature khác ghi tạm dạng `Fxx (…)`; phiên spec đổi sang mã task thật khi các plan Phase 2 được duyệt.
