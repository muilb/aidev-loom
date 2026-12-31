# ADR-026 — Tách phần giữ thẻ và báo trạm thành package `service-board-claims`
Trạng thái: proposed (Duet chốt cách tách ở #748; accepted khi Owner merge PR)      Ngày: 2026-12-29

Bổ sung: ADR-019 §2, ADR-023, ADR-024 và bảng trần ở 01 §3.2. Trần `service-board` **hạ từ 1 800 xuống 1 600**. Thay điểm 5 của ADR-024 về nơi ghi
`board_link`.

## Bối cảnh
- Sau T-17-66, `service-board` là **1 693 / 1 800** dòng, đo bằng `scripts/size-check.ts`.
- Năm file chỉ lo một việc: máy này đang giữ thẻ nào, xin giữ ra sao, và gửi tiến độ, kết quả, trả thẻ qua hàng chờ.

## Phương án
1. **Tách phần giữ thẻ và báo trạm** (chọn).
   - Ưu: một nhiệm vụ rõ ràng; hai bảng `board_link`, `board_outbox` có một nơi ghi; `service-board` còn nhiều chỗ.
   - Nhược: thêm một package dịch vụ; việc xoá lần nhận khi thẻ bị trả lại phải đi qua cổng.
2. **Tách bản sao bảng** (`cache`, `mirror`, `watches`).
   - Ưu: không ai gọi ngược lại `service-board`.
   - Nhược: `service-board` vẫn còn khoảng 1 350 dòng; nhiều phần khác dùng trực tiếp bản sao này.
3. **Tách phần nhận việc** (`accept`, `returned`, `rework`). Quá nhỏ, và dính chặt với bước bắt đầu thẻ.

## Quyết định
1. Package mới `packages/services/board-claims`, tên npm `@aidev/service-board-claims`, trần **600** dòng.
2. Chuyển năm file: `links`, `outbox`, `claim`, `track`, `session-report`. Chỉ sửa chỗ nối cổng.
3. Hai cổng do `service-board` nối:
   - `AskStation`: xin trạm giữ thẻ bằng đúng mã lệnh đã ghi, trả mã giữ.
   - `Returned`: có người trả lại thẻ, `service-board` xoá lần nhận (F17 R11).
4. `service-board-claims` import `contracts`, `kernel`, `service-station-link`. Không import `service-board`, không import `service-board-take`.
   `service-board` import cả ba package kia. Luật `services-dag` giữ một chiều này, có ca trong `station-rules.test.ts`.
5. Bảng trong DB của app:

| Bảng | Ghi | Đọc |
|---|---|---|
| `board_link` | `board-claims` | `board-claims`; `board` (trạng thái thẻ trên máy này, session trước của lần sửa); `board-take` (thẻ còn đang giữ, session từ thẻ) |
| `board_outbox` | `board-claims` | `board-claims` |
| `board_accept` | `board` | `board`; `board-take` (thẻ đã nhận) |

   Ngoại lệ duy nhất: ngắt trạm hoặc bị thu hồi khoá thì `service-board` xoá cả ba bảng cùng bản sao bảng, trong một transaction (`join.ts`).
6. Transaction giữ như trước khi tách:
   - **Có người trả lại thẻ, hoặc mã giữ hết hiệu lực:** đóng lần giữ, xoá lần nhận và event `board_card_released` nằm trong một transaction. Cổng
     `Returned` được gọi bên trong transaction đó.
   - **App tự trả thẻ vì không tạo được session:** xếp tin trả thẻ vào hàng chờ, đóng lần giữ và event nằm trong một transaction. Lần nhận giữ nguyên (R15).
   - Người dùng bấm "Trả lại" thì lệnh gửi thẳng tới trạm, không qua hàng chờ; trạm trả lời xong mới tới transaction đầu tiên ở trên.
7. Hành vi không đổi: cùng lệnh `board.*`, cùng mã lỗi, không có migration.

## Hệ quả
- `service-board` còn 1 262 / 1 600 dòng; gói mới 440 / 600.
- Gói mới ở mức rủi ro 2 như `service-board` (03 §11.2).
- Cái mất đi: đổi cột của `board_link` phải xem cả ba package. Test của `outbox` và `track` cần dựng cả phần bảng nên ở lại `service-board`.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, ba file test trong `scripts/test/`, CODEOWNERS, `pnpm-lock.yaml`,
  01 §3, §3.1, §3.2 và plan F17 §3.
