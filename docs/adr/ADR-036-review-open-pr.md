# ADR-036 — Bắt đầu session từ một PR đang mở, và đăng nhận xét lên PR
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-31

Hành vi chi tiết ở [F10](../v2/features/F10-git-workspace-pr/spec.md) R17–R24. Thay một câu của [ADR-030](ADR-030-pr-review-feedback.md) quyết định 1: "App không bình luận". Phần còn lại của ADR-030 giữ nguyên. Số ADR và số migration lấy lại lúc gộp nếu trùng.

## Bối cảnh
- Bước `review` (F07) chỉ xem phần vừa làm trong cùng session. Chưa có cách mở session trên code của một PR có sẵn.
- App đọc được góp ý trên PR do máy này tạo (ADR-030), nhưng nhận xét của AI chưa tới được chỗ người viết PR đang xem.
- Phải giữ: session chạy theo cấu hình nhóm (02 §3.9), chỉ người dùng mới ra lệnh có hậu quả bên ngoài (INV-10), workflow tự làm được bằng yml.

## Phương án
**Đặt việc review PR ở đâu**
1. **Một điểm bắt đầu chung "từ một PR", dùng được với mọi workflow chỉ đọc** (chọn). `review-pr` chỉ là một file yml; giải thích PR hay soi theo tiêu chí riêng của nhóm cũng dùng đường này.
2. Loại bước mới "review PR". Viết cứng một việc vào engine, và việc khác trên PR lại phải thêm bước khác.

**Chữ của PR tới agent bằng đường nào**
1. **Một file chữ đi theo đường đính kèm của yêu cầu (F18)** (chọn). Có sẵn che khoá, khung dữ liệu, xem trước và dọn file; workflow không cần cú pháp mới.
2. Biến mới trong template (`session.pr.*`). Mỗi workflow phải tự ghép và tự nhớ đặt khung.

**Đưa kết quả tới người viết PR**
1. **Người dùng chọn rồi đăng một bản review lên GitHub bằng tài khoản của mình** (chọn). Đúng chỗ người viết đang xem, và đường "góp ý → giao agent sửa" đã có.
2. App tự đăng khi review xong. Không ai lọc nhận xét sai; trái INV-10.
3. Gửi qua trạm. Phải thêm nội dung thay đổi vào dữ liệu gửi ra trạm (INV-23) và làm lại phần gắn dòng.

## Quyết định
1. `workspace_pin_json.fromPr` chốt commit cuối của PR, điểm rẽ và commit cấu hình. Cấu hình luôn lấy ở branch base **của project**, không theo PR và không theo branch mà PR nhắm tới.
2. Bản đầu chỉ cho workflow chỉ đọc; không đẩy, không tách tiếp session từ session loại này. Bản đầu tạm không dùng Codex: provider phải tự khai dùng được (`capabilities.prSource`), chưa khai thì bị bỏ qua ở mọi bước, và người dùng thấy rõ điều đó (F10 R20).
3. App đăng được đúng một thứ: bản review loại bình luận, do người dùng bấm, đúng chữ đã xem, đứng tên họ. Không bao giờ duyệt, yêu cầu sửa, hay đánh dấu xong thay người dùng.
4. Mỗi lần đăng có một mã lưu trước khi gửi, nằm trong dòng ẩn của bản review. Mã dùng để không đăng hai lần và để máy người viết nhận ra nhận xét của AI.
5. **Package mới** `packages/services/pr-review` (`@aidev/service-pr-review`), trần **600** dòng, chỉ import `contracts` và `kernel`: soạn nguồn, điều kiện bắt đầu, trạng thái đăng. Phần gọi `gh` ở `adapters/git`; phần đính kèm và bình luận trên thẻ hỏi qua cổng do `engine-host` nối. Không để ở `pr-feedback` (hơn 450 trên 600 dòng) vì hai việc đổi vì lý do khác nhau.
6. Event mới `pr_review_posted` (F13 R1).

## Hệ quả
- Danh sách lệnh ghi của app lên GitHub có thêm một mục; test của AC-10-35 (đọc góp ý chỉ là truy vấn) giữ nguyên.
- Người ngoài app cũng chép được dòng mã vào góp ý của họ. Hậu quả chỉ là góp ý đó mang nhãn "AI" và không được chọn sẵn.
- Dùng chung hạn mức lượt gọi GitHub với ADR-030; chỉ gọi khi người dùng mở màn hoặc bấm.
- Cùng PR tạo package: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, CODEOWNERS, 01 §3 và §3.2.
