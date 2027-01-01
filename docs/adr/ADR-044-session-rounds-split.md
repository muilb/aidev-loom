# ADR-044 — Tách phần từng vòng của session thành package `service-session-rounds`
Trạng thái: proposed (theo luật "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2027-01-01

Bổ sung: ADR-035 và bảng trần ADR-014 §4, mỗi chỗ một hàng cho package mới. Trần `service-session-views` 800 giữ nguyên.

## Bối cảnh
- Thêm "Theo vòng" (T-03-41) thì `service-session-views` là **767 / 800** dòng, đo bằng `scripts/size-check.ts`.
- `iterations.ts` và `finding-rounds.ts` làm một việc riêng: kể lại từng vòng của session (`session.iterations`, F03 R12). Không file nào khác của gói import hai file này, và chúng không import file nào khác của gói.

## Phương án
1. **Tách phần từng vòng** (chọn).
   - Ưu: một việc rõ, không có kiểu hay hàm dùng chung phải chuyển theo. Phần này là chỗ vừa tăng và còn tăng khi màn "Theo vòng" làm tiếp.
   - Nhược: thêm một package dịch vụ.
2. **Tách tab Thay đổi** (`diff.ts`, 161 dòng). Cũng độc lập, nhưng ít lớn thêm, và `engine-host` đang dùng nhiều kiểu của nó.
3. **Tách tab Kiểm tra hoặc dòng Memory.** Hai file dùng chung cách viết con trỏ trang, nên phải chuyển cả hai hoặc chép lại.
4. **Nâng trần.** Trái luật ADR-013 §4.

## Quyết định
1. Package mới `packages/services/session-rounds`, tên npm `@aidev/service-session-rounds`, trần **400** dòng. Chỉ import `contracts` và API công khai của `kernel`.
2. Hai gói không import nhau. `engine-host` gọi thêm `registerIterationsViewHandlers`; trước đây `registerSessionViewHandlers` đăng ký hộ.
3. **Gói mới ở mức rủi ro 2** như các package dịch vụ khác, dù code dời từ gói mức 1. Lý do: gói này tự che khoá trong lời người và lời finding, mà ADR-035 §6 yêu cầu phần tự che khoá nằm ở gói mức 2. Vì ở mức 2 nên không cần test "chỉ đọc" của `session-views`. Gói vẫn chỉ đọc: cùng một test với ADR-035 §5 quét cả hai gói.
4. Hành vi không đổi: cùng câu truy vấn, cùng dữ liệu trả về, cùng lỗi.

## Hệ quả
- `service-session-views` còn 571 / 800 dòng. Gói mới 196 / 400.
- Sửa phần từng vòng từ nay là PR mức 2.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, và 01 §3, §3.2.
