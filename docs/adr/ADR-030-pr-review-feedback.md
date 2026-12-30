# ADR-030 — Đọc góp ý trên PR và sửa tiếp trong PR đang review
Trạng thái: proposed (Owner chọn hướng 2026-12-30; accepted khi Owner merge PR)      Ngày: 2026-12-30

Hành vi chi tiết ở [F10](../v2/features/F10-git-workspace-pr/spec.md) R8b, R11–R16. Thay lựa chọn "luôn mở PR mới" ngày 2026-12-29 ở F17 R23.

## Bối cảnh
- PR lên GitHub rồi thì app không đọc góp ý nào nữa. Người phụ trách phải tự chép góp ý, và không có nút nào giao chúng cho agent.
- Hai điều mới với app: **đọc chữ do người ngoài nhóm viết**, và **hỏi mạng theo lịch**.
- Phải giữ: chỉ người dùng mới giao việc được (INV-10), push đúng commit đã kiểm (INV-06), không force push, chỉ đẩy lên branch của chính dev (F10 R7),
  trạm không giữ khoá GitHub (F17 R29, R30).

## Phương án
**Sửa vào đâu**
1. **Sửa tiếp trong PR đang review khi đủ bốn điều kiện, không đủ thì mở PR mới** (chọn). Góp ý, trả lời và phần sửa ở một chỗ; phải kiểm branch trước khi đẩy.
2. Luôn mở PR mới. Dễ làm hơn, nhưng mỗi vòng thêm một PR phải tự đóng và mất lượt duyệt đã có.

**Ai giao**
1. **Người phụ trách chọn góp ý rồi giao** (chọn). Có người lọc góp ý sai hoặc trái nhau; hợp với INV-10.
2. App tự giao khi người review thuộc nhóm. Nhanh hơn, nhưng chữ của người khác thành việc cho agent mà không ai xem, và trạm phải biết tài khoản GitHub của từng người.

**Ai đọc GitHub**
1. **Máy đã tạo PR, qua `gh`** (chọn). Máy đó có repo, có `gh` đã đăng nhập và có commit để sửa tiếp.
2. Trạm. Phải giữ khoá GitHub trên trạm, trái với F17 R29.
3. Webhook. App không mở cổng mạng (01 §2) nên không nhận được.

## Quyết định
1. **Chỉ đọc.** Đọc bằng một truy vấn `gh api graphql` cho mỗi PR: API thường không cho biết góp ý nào đã đánh dấu xong. Lệnh ghi duy nhất lên PR là cập nhật khối
   do app viết trong mô tả PR, và chỉ khi khối đó còn đúng là bản app viết lần trước; khác thì viết khối mới. App không bình luận, không đánh dấu xong, không đổi trạng thái review.
2. **Chỉ PR của mình.** Chỉ đọc PR do bước `git.pr` trên máy này tạo, và host của link trùng host của `origin`. Không bao giờ đi theo link nằm trong góp ý.
3. **Góp ý là dữ liệu, không phải lệnh.** Che secret trước khi lưu. Hiện như chữ thường, không tải gì từ ngoài. Nằm trong khung dữ liệu có tên người viết. Người dùng xem đúng chữ agent sẽ nhận rồi mới giao; hàm soạn
   dùng chung cho màn hình và engine. Vượt trần thì từ chối, không cắt.
4. **Lịch đọc có giới hạn.** 5 phút một lần, chỉ PR còn mở và có thay đổi trong 14 ngày, ngừng khi còn dưới 20 % lượt, lỗi thì giãn tới 30 phút.
5. **Đẩy tiếp vào PR cũ** chỉ khi: PR còn mở; branch của chính dev, trong repo này; commit cuối trên remote là commit app đẩy lần gần nhất hoặc nối tiếp nó; máy có commit đó.
   Nhận cả commit nối tiếp là **đề xuất, chờ Owner chọn**: chỉ cần người review bấm "Commit suggestion" là bản chặt hơn đã phải mở PR mới. Session tách từ commit cuối trên remote,
   màn chọn ghi có commit của ai và đổi file nào, check chạy lại. Commit đó chạm `.aidev/` thì chỉ mở được PR mới. Commit đã có ở base không tính là của người khác. Ngay trước khi đẩy, commit cuối phải đúng là commit đã tách. Không đủ lúc đẩy thì dừng, giữ phần đã sửa và để người dùng chọn. Không force push trong mọi trường hợp.
6. **Package mới** `packages/services/pr-feedback` (`@aidev/service-pr-feedback`), trần **600** dòng, chỉ import `contracts` và `kernel`; không package dịch vụ nào khác bị nó import.
   Giữ hai bảng `pr_watch`, `pr_feedback_given` (migration 011). Phần gọi `gh` ở `adapters/git`. `service-board` hỏi qua cổng do `engine-host` nối.
   Phần giao sửa (điều kiện để giao, tạo session sửa, tóm tắt lần sửa) tách ra `packages/services/pr-fix` (`@aidev/service-pr-fix`), trần **400** dòng, vì gói đầu đã chạm trần trước khi xong F10.
   Hai gói không import nhau: `engine-host` đưa góp ý đã lưu cho `pr-fix` qua cổng.
7. **"Dừng hết" ở bảng việc huỷ cả session sửa theo góp ý** (đề xuất, chờ Owner chọn), dù session này nằm ngoài giới hạn tự lấy việc vì không gắn thẻ.
8. **Trạm không đổi** ở bản đầu: không gửi góp ý, số góp ý hay trạng thái PR (INV-23).

## Hệ quả
- Danh sách event audit (F13 R1) thêm `pr_updated`, `pr_feedback_given`.
- Dùng chung hạn mức lượt gọi GitHub với công cụ khác của người dùng. Số lượt tốn cho mỗi PR phải đo ở task đọc PR, trước khi làm lịch.
- Agent vẫn có thể bị góp ý viết khéo dẫn sai hướng. Còn ba lớp chặn: người dùng xem trước khi giao; giới hạn đọc, ghi và lệnh của session (02 §7); duyệt thay đổi trước khi đẩy.
- Sửa tiếp trên commit của người khác nghĩa là bước kiểm tra chạy code của họ trên máy này, như khi mở branch của họ để chạy thử. Màn chọn nói rõ trước khi giao.
- Người khác trong nhóm chưa thấy máy này đang sửa theo góp ý. Bản sau báo qua trạm.
- Cùng PR tạo package: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, CODEOWNERS, 01 §3 và §3.2.
