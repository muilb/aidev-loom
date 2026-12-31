# ADR-037 — Tách phần nhập kit khỏi `service-workflow-library`
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-31

Liên quan: ADR-028 §4 (phạm vi của `workflow-library`), ADR-014 §4 (bảng trần: thêm một hàng).

## Bối cảnh
- Sau T-05-52, `service-workflow-library` có 998 / 1 000 dòng. Luật là chạm trần thì tách gói, không nâng trần (ADR-013 §4).
- Task sau còn thêm code vào gói này, trong đó có phần soạn workflow bằng AI.

## Phương án
1. **Tách phần nhập kit** (chọn): một file, khoảng 130 dòng. Không file nào khác trong gói import nó; chỉ `engine-host` gọi.
2. Tách Xem trước (181 dòng): được nhiều chỗ hơn, nhưng phần kiểm lỗi đang gọi nó, nên phải thêm một cạnh phụ thuộc ngược hoặc một cổng.
3. Nâng trần: trái luật.

## Quyết định
1. Gói mới `packages/services/workflow-kit`, tên npm `@aidev/service-workflow-kit`, trần **300** dòng. Import `contracts` và `service-workflow-library`; gói đó không
   import ngược lại.
2. Kit dùng lại luật kiểm của Lưu, không có luật riêng. Vì vậy `workflow-library` export thêm `checkParts`, `inOrder`, `checkedDraft`, `promptsOf`.
3. Trần của `workflow-library` giữ 1 000.
4. Gói mới ở mức rủi ro 2, như mọi package dịch vụ (ADR-013 §5): nó quyết định file nào được chép vào thư mục workflow của người dùng.

## Hệ quả
- API, dữ liệu trả về và hành vi không đổi. Không có migration, không thêm thư viện.
- `workflow-library` còn khoảng 870 / 1 000 dòng.
- Mục lục của repo và trạng thái kit qua AI (T-05-49, T-05-55) vẫn ở gói riêng của chúng, có ADR riêng.
