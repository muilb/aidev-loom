# T-05-42: đo soạn workflow với Claude thật

Đo ngày 2026-12-31, ba lượt, đúng mức Owner cho phép. Kết luận: **khuôn "một khối JSON" dùng được, không cần đổi**. Đặc tả sửa ba chỗ, xem bên dưới.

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

## Ba chỗ đã sửa trong đặc tả

1. **Phần kèm sát trần** (F04 R12). Phần kèm dài khoảng 15 000 ký tự trên trần 16 000. Riêng khuôn gần 12 000, vì có thêm bước `review` (lần đo đầu là 9 810). Repo có nhiều vai trò, check hay workflow sẽ vượt. Sửa: bỏ khỏi khuôn những chỗ AI không được dùng, không nâng trần.

   | Khuôn | Ký tự |
   |---|---|
   | Như lúc đo | 11 994 |
   | Bỏ `policy` và chỗ chọn model (`agent`) | 10 547 |
   | Bỏ thêm phần chỉ dành cho chat | 10 499 |
   | Bỏ thêm phần thừa, như số lớn nhất của kiểu số nguyên | 9 672 |

   Cả phần kèm còn khoảng 12 500, tức dư 3 500 cho danh sách của repo lớn. Khuôn đã bỏ bớt **chưa thử lại** với Claude thật.
2. **Chạy thử cần tham số bắt buộc** (F05 R12, AC-05-35). Bản kho hàng có tham số `ticket` bắt buộc; chạy thử không điền thì app báo `validation_failed` dù bản nháp đúng. Điền `KH-101` thì chạy tới cuối.
3. **Phần kèm phải có luật chạy** (F04 R12). Lần đo này có thêm khoảng 10 dòng về `when`, `goto`, `{{…}}` và luật trước PR. Khuôn JSON không nói được các luật đó.

## Giới hạn của lần đo

- Ba repo đều nhỏ và tự dựng, mỗi repo một lượt. Repo thật lớn hơn sẽ tốn token hơn và có thể sai nhiều hơn.
- Gọi thẳng Claude Code với model `sonnet`, là model mặc định của chat, chỉ cho đọc; chưa đi qua chat của app. Chưa đo Codex.
- Chưa đo "Nhờ AI sửa lỗi", vì không bản nào có lỗi.
