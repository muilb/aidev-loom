# ADR-035 — Tách phần đọc của màn session khỏi `service-views`
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-30

Liên quan: ADR-013 (tách lõi, §2 và §5 về `service-views`), ADR-014 §4 (bảng trần). Đổi một hàng và thêm một hàng ở bảng trần.

## Bối cảnh
- `service-views` có 1 393 / 1 400 dòng. Thêm bất kỳ read model nào cũng vượt trần, và luật là tách gói chứ không nâng trần.
- Gói đang gồm hai nhóm không gọi nhau: phần của **màn session** (dải bước, Thay đổi, Kiểm tra, dòng Memory, lý do dừng vì cấu hình git) và phần còn lại (cây session, chat, hàng "Cần bạn", Audit, báo cáo usage).

## Phương án
1. **Tách phần của màn session** (chọn): năm file, 543 dòng, chỉ phụ thuộc lẫn nhau. Không gói nào khác import chúng ngoài `engine-host`.
2. Tách Audit và báo cáo usage: 299 dòng. `service-audit` đang import `auditEventQuery` nên phải thêm một cạnh phụ thuộc, và `service-views` vẫn còn hơn 1 090 dòng.
3. Nâng trần: trái luật ADR-013 §4.

## Quyết định
1. Gói mới `packages/services/session-views`, tên npm `@aidev/service-session-views`, trần **800** dòng. Chỉ import `contracts` và API công khai của `kernel`.
2. Trần `service-views` hạ từ 1 400 xuống **1 000**.
3. Hai gói không import nhau. `engine-host` gọi thêm `registerSessionViewHandlers`; trước đây `registerTreeViewHandlers` đăng ký hộ.
4. **Gói mới ở mức rủi ro 1**, như `service-views` (ADR-013 §5). Lý do:
   - Code dời nguyên văn từ một gói đang ở mức 1.
   - Gói chỉ trả lời câu hỏi: không ghi file, không ghi bảng nào, không ghi event, không xoá dữ liệu.
   - Diff và đuôi output của check đọc qua cổng do `engine-host` nối (mức 2); chữ đã che khoá trước khi ghi. Phần che và cắt của lý do dừng vì cấu hình git nằm ở `contracts` (mức 2).
   - Các luật chung vẫn nâng lên mức 2: đường dẫn có `guard` hoặc `policy`, migration, diff trên 400 dòng, xoá hay skip test.
5. Thêm vào gói này việc ghi, xoá, tự đọc file hoặc tự che khoá thì phải chuyển phần đó sang gói mức 2, như điều kiện của `service-views`.

## Hệ quả
- API, dữ liệu trả về và hành vi không đổi. Không có migration.
- Thêm một gói. Read model mới của màn session vào `session-views`, màn khác vào `views`.
- PR tách này là mức 2, vì chạm `scripts/risk-level`, CODEOWNERS, 01, 03 và ADR.
