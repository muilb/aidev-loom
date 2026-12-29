# ADR-020 — Chạy thử bản nháp `checks.yaml` trước khi tin cậy
Trạng thái: proposed (Owner chốt hướng 2026-12-29 trong chat Claude Duet: cho chạy thử bản nháp, mỗi lần hiện đủ các lệnh để xác nhận trước; accepted khi Owner duyệt và merge PR #629)      Ngày: 2026-12-29

Sửa INV-21 (02 §15) bằng một ngoại lệ có điều kiện, và thêm một loại event vào danh sách đóng của F13 R1.
Hành vi chi tiết ở [F08](../v2/features/F08-checks-policy/spec.md) §4.3. ADR này chỉ chốt quyết định, chưa có code.

## Bối cảnh
- INV-21: không lệnh nào khai báo trong `.aidev/` được chạy khi đúng nội dung lệnh đó chưa được dev tin cậy trên máy này. Tin cậy gắn với tập lệnh ở **commit cấu hình** (F12 R2, R2b).
- F08 §4.3 đề xuất bản `checks.yaml` đầu tiên cho repo chưa có. Lúc đó file chưa nằm ở commit nào, nên chưa có gì để tin cậy.
- Nếu không chạy thử được, người dùng phải commit, đưa file vào branch base, fetch và tin cậy rồi mới biết lệnh có chạy hay không. Sai một chữ là làm lại cả vòng.
- F13 R1 là danh sách event đóng, chỉ mở rộng qua ADR.

## Phương án
1. **Chạy thử sau khi xác nhận, cho đúng một lần chạy** (chọn).
   - Ưu: sửa và thử được ngay; người dùng luôn thấy đủ lệnh trước khi chạy; tập đã tin cậy không đổi.
   - Nhược: INV-21 có một ngoại lệ, phải giữ nó hẹp và có test riêng.
2. **Không chạy thử**, commit rồi dùng Self-test (F08 R7).
   - Ưu: INV-21 giữ nguyên.
   - Nhược: vòng thử dài như ở trên, nên người dùng dễ đưa vào repo một bản chưa thử.
3. **Bấm Chạy thử thì đưa luôn các lệnh vào tập đã tin cậy.**
   - Ưu: không cần ngoại lệ, hỏi một lần.
   - Nhược: tin cậy những lệnh chưa có ở commit nào và có thể không bao giờ vào repo. Tin cậy không còn gắn với commit cấu hình.

## Quyết định
Chọn **phương án 1**. Ngoại lệ chỉ đúng khi có đủ các điều kiện sau, thiếu một điều kiện thì không chạy gì:

1. Chỉ cho bản nháp `checks.yaml` ở tab Checks, khi commit cấu hình chưa có file này.
2. Hộp xác nhận hiện đủ từng lệnh `setup` / `run`, ghi rõ lệnh nào chạy file hoặc script của chính repo.
3. Xác nhận gắn với mã băm của cả bản nháp và chỉ dùng cho một lần chạy. Bản nháp đổi, hoặc chạy lại → hỏi lại.
4. Không ghi vào `commandsHash`, không đổi trạng thái tin cậy của project. Session vẫn theo INV-21 đầy đủ.
5. Chỉ gọi được từ command của UI (INV-10). Agent và CLI không có đường này.
6. Chạy bằng đúng bộ chạy của Self-test: worktree tạm ở commit cấu hình, cây sạch, env allowlist, Job Object, hết giờ thì dừng cả cây (02 §6.3, §6.4).

**Event `checks_draft_tested`** `{projectId, configSha, draftHash, results: [{name, status}]}`, `actor=user`: mỗi lần chạy thử một event. Self-test không ghi event vì chỉ chạy lệnh đã tin cậy; chạy thử thì ghi, vì đây là lần duy nhất app chạy lệnh ngoài tập đó. Event không có nội dung lệnh hay output.

Việc lưu file (F08 R16) không có event riêng: file mới thấy được bằng git.

## Hệ quả
- INV-21 vẫn đúng cho mọi lệnh đã nằm trong `.aidev/` và cho mọi session. Test của ngoại lệ mang tên INV-21 (AC-08-15, AC-08-16).
- Cái mất đi: không còn nói được "app không bao giờ chạy lệnh chưa tin cậy" mà không kèm ngoại lệ này; thêm một loại event phải giữ mãi trong nhật ký.
- Muốn mở ngoại lệ cho thứ khác (guard, lệnh tạo PR, file đã có sẵn) thì cần ADR mới.
- 02 §6.3, §11, §15, F08, F12 R23, F13 R1 sửa cùng PR với ADR này.
