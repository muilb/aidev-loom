# ADR-024 — Tách phần máy tự lấy thẻ thành package `service-board-take`
Trạng thái: proposed (Duet chốt cách tách ở #748; accepted khi Owner merge PR)      Ngày: 2026-12-29

Bổ sung: ADR-019 §2, ADR-023 và bảng trần ở 01 §3.2, mỗi chỗ một hàng cho package mới. Trần `service-board` 1 800 giữ nguyên.

## Bối cảnh
- Gộp lần sửa sau review, gỡ project, tự lấy việc và tạm dừng thì `service-board` là **1 992 / 1 800** dòng, đo bằng `scripts/size-check.ts`.
- Sáu file chỉ lo việc máy tự lấy thẻ: điều kiện lấy, gom thẻ, vòng lấy, thử lại khi bị từ chối, đếm việc đang chạy, tạm dừng và dừng hết.

## Phương án
1. **Tách phần máy tự lấy thẻ** (chọn).
   - Ưu: một nhiệm vụ rõ ràng; `service-board` còn nhiều chỗ.
   - Nhược: thêm một package dịch vụ và hai cạnh phụ thuộc.
2. **Tách bản sao bảng** (`cache`, `mirror`, `watches`).
   - Ưu: không ai gọi ngược lại `service-board`.
   - Nhược: `service-board` gần như hết chỗ ngay; phần này đang đổi nhiều.
3. **Nâng trần.** Không chọn: Owner đã chốt tách thay vì nâng.

**Vì sao khác ADR-023.** ADR-023 loại phương án 1 vì tưởng phần này dùng gần hết các file còn lại. Khi viết xong thì nó chỉ cần đọc bảng và tra thẻ đã
nhận. Giữ thẻ, tạo session và hàng chờ đi qua đúng một hàm "bắt đầu thẻ" mà `service-board` đưa vào.

## Quyết định
1. Package mới `packages/services/board-take`, tên npm `@aidev/service-board-take`, trần **500** dòng.
2. Chuyển sáu file: `take-rules`, `take-list`, `taker`, `refusals`, `work-state`, `run-control`. Chỉ sửa chỗ nối cổng.
3. Hai cổng do `service-board` nối ở `take-ports.ts`:
   - `ReadBoard`: đọc bảng theo cách của máy, không giành chỗ nghe của bảng người dùng đang mở.
   - `AcceptedCards`: thẻ đã nhận, và workflow của thẻ có chạy được không.
4. `service-board-take` import `contracts`, `kernel`, `service-station-link`. Không import `service-board`.
5. Gói này tự đọc bảng `board_link`, `board_accept` trong DB như trước khi tách; `service-board` vẫn là nơi duy nhất ghi hai bảng đó.
6. Hành vi không đổi: cùng lệnh `board.*`, cùng lý do chờ.

## Hệ quả
- `service-board` còn 1 583 / 1 800 dòng; gói mới 465 / 500, đã qua mức cảnh báo 90 %.
- **Nợ, T-17-58 trả:** gói mới còn đọc thẳng năm bảng của lõi là `sessions`, `events`, `agent_turns`, `step_runs`, `approvals`, như trước khi tách. T-17-58
  chuyển các câu đếm này thành hàm đọc của lõi.
- Gói mới ở mức rủi ro 2 như `service-board` (03 §11.2).
- Cái mất đi: đổi cột của `board_link` hay `board_accept` phải xem cả hai package. Test `taker.test.ts` ở `service-board` chạy vòng lấy thẻ trên phần
  nhận thật để bắt chỗ lệch.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, ba file test trong `scripts/test/`, CODEOWNERS, `pnpm-lock.yaml`,
  01 §3, §3.1, §3.2 và plan F17 §3.
