# ADR-028 — Soạn workflow: CodeMirror, trần giao diện 2,25 MiB và gói `service-workflow-library`
Trạng thái: proposed (Owner duyệt plan F05 Phase 3 ngày 2026-12-30, báo qua #748; accepted khi merge PR này); quyết định 3 superseded by [ADR-039](ADR-039-two-bundle-budgets.md)      Ngày: 2026-12-30

Thay thế (supersedes): ADR-021 (bundle renderer 1,75 MiB), từ PR của T-05-27. Bổ sung: bảng trần ADR-014 §4, một hàng cho gói mới.

## Bối cảnh
- F05 Phase 3 thêm màn soạn workflow: editor YAML có gợi ý và lỗi đúng dòng, lưu, xoá, xuất, chạy thử.
- Bundle renderer ở `6f447cd6` là **1 688 215 B**, trần 1 835 008 B, còn **146 793 B**. Cách đo cộng mọi file JS và CSS.
- `service-workflow-catalog` là **990 / 1 000** dòng. Phía dịch vụ cần thêm khoảng 550 – 650 dòng. Owner đã chốt "chạm trần thì tách, không nâng trần".

## Phương án

**Editor** (đo bằng esbuild, đã nén tên, 2026-12-30):

| Cách | Thêm vào gói | Được gì, mất gì |
|---|---|---|
| **CodeMirror 6** (chọn) | 386 936 B | Gợi ý tại chỗ, gạch chân lỗi, tô màu YAML. Bảy gói `@codemirror/*`, giấy phép MIT |
| Monaco | ít nhất 3 289 261 B, chưa tính phần kiểm schema YAML | Giống VS Code nhất; gói gần gấp ba, có thể phải nới luật nạp style |
| Ô nhập tự làm | khoảng 15 000 B (ước lượng) | Không thêm thư viện; không có gợi ý tại chỗ nên phải bớt F05 R4 |

**Cắt gói để giữ 1,75 MiB** (ADR-021 đòi số đo này). F05 cần thêm khoảng 447 000 B (editor 386 936 B, màn soạn khoảng 60 000 B), nên phải cắt khoảng
300 000 B. Đo bằng source map của bản build ở `6f447cd6`:

| Phần có thể cắt | Kích thước | Phải làm gì |
|---|---|---|
| Thư viện hiện Markdown ở hội thoại | 139 201 B | Tự viết phần đọc và hiện Markdown |
| Radix và Floating UI | 107 023 B | Tự viết lại, kể cả bàn phím và trình đọc màn hình |
| **Cả hai** | **246 224 B** | Vẫn thiếu khoảng 54 000 B, chưa tính code viết thay |

Chuỗi VI / JA (267 832 B), React và `zod` không cắt được nếu không bỏ tính năng hoặc đổi nền. Vì vậy không chọn cách này.

**Chỗ đặt phần dịch vụ.** Nâng trần catalog lên khoảng 1 700: trái luật đã chốt. Tách gói mới: chọn.

## Quyết định
1. Editor workflow dùng **CodeMirror 6**, là một component riêng nhận `{text, issues, completions, onChange}`, để ở file riêng và chỉ tải khi mở màn soạn.
   Kèm `@lezer/highlight` ^1.2.5 (giấy phép MIT), gói mà CodeMirror đã dùng sẵn: màn soạn gọi thẳng để gán màu cho từng loại chữ YAML.
2. Kiểm lỗi nằm ở engine (`workflow.validate`, cùng hàm `validateWorkflow` lúc nạp). Giao diện không mang thư viện `yaml` (97 465 B) và không có bản kiểm riêng.
3. Bundle renderer ≤ **2,25 MiB** (2 359 296 B). Cách đo giữ nguyên. Nâng tiếp cần ADR mới có số đo của cách cắt gói.
4. Package mới `packages/services/workflow-library`, tên npm `@aidev/service-workflow-library`, trần **1 000** dòng: danh sách của người dùng, kiểm lỗi có số
   dòng, lưu, xoá, xuất, và phần Xem trước chuyển từ catalog (T-05-34). Import `contracts`, `kernel`, `service-workflow-catalog`,
   `service-agents`, `service-settings` (hai gói sau cho Xem trước); catalog không import ngược lại.
5. Phần chạy thử (kịch bản, bước giả, cách đọc kết quả) tách ra `packages/services/workflow-dry-run`, tên npm `@aidev/service-workflow-dry-run`, trần **300**
   dòng (T-05-26). Lý do: để chung thì `workflow-library` lên 1 013 dòng, quá trần, mà còn phần của T-05-38. Import `contracts`, `kernel`,
   `service-workflow-library`; gói đó không import ngược lại. Runner thật do `engine-host` chạy qua cổng.

## Hệ quả
- Sau F05, bundle ước khoảng 2 135 000 B, bằng 90 % trần mới. App đọc gói từ ổ đĩa, không tải qua mạng; editor không làm nặng lúc mở app.
- Catalog còn khoảng 838 / 1 000 dòng sau T-05-34; gói mới khoảng 700 – 800 dòng. Gói mới thuộc mức rủi ro 2.
- CodeMirror tự chèn thẻ `<style>`, thứ mà app đang cấm. T-05-27 thử trên bản đóng gói trước: shadow root, rồi `EditorView.cspNonce`. Cả hai không được thì
  quay lại hỏi Owner, không tự nới luật.
- PR này chỉ ghi quyết định. Con số trong `scripts/size-check.ts`, `scripts/test/gates.test.ts`, 01 §3.2, 03 §5 và `README.md` đổi cùng PR T-05-27; hàng của
  gói mới ở 01 §3, §3.1, §3.2, `.dependency-cruiser.cjs`, `size-check` và CODEOWNERS đổi cùng PR T-05-19.
