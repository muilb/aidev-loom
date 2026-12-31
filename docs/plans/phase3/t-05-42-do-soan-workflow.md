# T-05-42: đo soạn workflow với Claude thật

Đo ngày 2026-12-31, ba lượt, đúng mức Owner cho phép. Kết luận: **khuôn "một khối JSON" dùng được, không cần đổi**. Có ba việc nên sửa trước khi viết giao diện, xem cuối trang.

## Kết quả

| Repo thử | Yêu cầu | Khối trả lời | Kiểm của app | Token tính như app | Giây |
|---|---|---|---|---|---|
| Kho hàng, có lệnh `/feature` 13 bước | Chuyển lệnh thành workflow | Đủ, 8 897 ký tự | Không lỗi, không cảnh báo | 24 345 | 47 |
| Đơn hàng, TypeScript, có check và một vai trò riêng | Sửa lỗi, viết test tái hiện trước | Đủ, 4 627 ký tự | Không lỗi, không cảnh báo | 19 620 | 28 |
| API người dùng, Python, chưa có `checks.yaml` | Cập nhật tài liệu, duyệt danh sách trước | Đủ, 4 986 ký tự | Không lỗi, không cảnh báo | 18 248 | 26 |
| **Cộng** | | **3 / 3 đủ** | **3 / 3 đạt ngay** | **62 213** | |

- Token tính như app: vào mới, ghi cache, ra, và 10 % phần đọc lại từ cache. Cộng thô cả phần đọc cache là 143 356.
- Mỗi lượt gọi model 3 lần. Bản dài nhất ra 8 070 token, trong đó 2 770 là suy nghĩ; giới hạn ra của model là 128 000.
- "Đạt ngay" là: `workflow.validate` theo project không báo gì, `workflow.save` nhận, chạy thử tới cuối, và chạy thử với từng bước trượt một lần cũng tới cuối.

## Chất lượng bản nháp

Đọc bằng mắt, chưa chạy thật workflow nào.

- **Dùng đúng thứ có thật:** tên check, vai trò riêng `bug-hunter`, skill `review-sql`, file và thư mục của repo.
- **Không chép lại quy trình:** prompt của repo kho hàng bảo agent đọc từng bước trong `feature.md`. Đúng ý đặc tả, nhưng xoá file đó thì workflow hỏng; AI có nhắc điều này.
- **Giữ đúng chỗ duyệt:** cả hai lần trưởng nhóm duyệt đều ở đúng vị trí cũ.
- **Nói rõ phần app không làm được:** nhắn lên kênh chat, đặt tiêu đề PR, chỉ định người duyệt, chặn cứng việc sửa code.
- **Bảng đối chiếu đủ 13 bước.**

## Cần sửa trước khi viết giao diện

1. **Phần kèm sát trần.** Phần kèm dài khoảng 15 000 ký tự, trần đề xuất là 16 000. Riêng khuôn workflow và các bước đã là 12 072, vì có thêm bước `review` (lần đo đầu là 9 810). Repo có nhiều vai trò, check hay workflow sẽ vượt. Đề xuất: bỏ khỏi khuôn những chỗ AI không được dùng (`policy`, `agent`, `model`, `fanout`), không nâng trần.
2. **Chạy thử phải điền tham số bắt buộc.** Bản kho hàng có tham số `ticket` bắt buộc, chạy thử không điền thì app báo `validation_failed` dù bản nháp đúng. Màn xem nháp phải tự điền giá trị mẫu, hoặc hỏi người dùng.
3. **Phần kèm phải nói cách chạy của bước.** Lần đo này có thêm khoảng 10 dòng về `when`, `goto`, `{{…}}` và luật trước PR. Khuôn JSON không nói được các luật đó.

## Giới hạn của lần đo

- Ba repo đều nhỏ và tự dựng, mỗi repo một lượt. Repo thật lớn hơn sẽ tốn token hơn và có thể sai nhiều hơn.
- Gọi thẳng Claude Code với model `sonnet`, là model mặc định của chat, chỉ cho đọc; chưa đi qua chat của app. Chưa đo Codex.
- Chưa đo "Nhờ AI sửa lỗi", vì không bản nào có lỗi.
