# Nhập kit workflow

Kit là một thư mục có nhiều file workflow, ví dụ bộ của một nhóm khác gửi cho bạn. App kiểm cả thư mục trước rồi mới chép những file bạn chọn. Chữ **đậm** là chữ trên màn hình của app.

## 1. Kit trông thế nào

```text
kit-cua-nhom/
  sua-loi.yaml
  soat-truoc-khi-gop.yaml
  prompts/
    sua-loi/sua.md
```

- File workflow có đuôi `.yaml` hoặc `.yml`, nằm ở thư mục con cũng được.
- File prompt tính đường dẫn từ thư mục chứa file workflow dùng nó, và phải gửi kèm. **Thiếu file prompt thì workflow đó không nhập được.**
- Muốn tự làm kit: ở từng workflow bấm **Xuất YAML** vào cùng một thư mục, rồi gửi cả thư mục đó.

Kit chỉ có lệnh, skill hay tài liệu, không có file workflow, thì chưa nhập được bằng cách này. Mở chat của project và [nhờ AI soạn](huong-dan-soan-workflow.md) từng workflow.

## 2. Nhập

1. Vào **Workflows**. Chọn project sẽ dùng kit, để app báo luôn project còn thiếu gì.
2. Bấm **Nhập kit**, chọn thư mục. App hiện bảng, mỗi file một dòng, và chưa chép gì.
3. Đánh dấu những file muốn lấy, bấm **Nhập … workflow**.
4. **Nhập chưa phải là tin cậy.** Bấm **Mở** ở từng workflow, rồi **Xem và tin cậy**: đọc hết các bước và prompt trước khi đồng ý. Chưa làm bước này thì session không chạy được workflow đó.

App không bao giờ ghi đè workflow hay prompt bạn đang có.

## 3. Khi một dòng báo có vấn đề

| Bạn thấy | Nghĩa là | Làm gì |
|---|---|---|
| Lỗi có dấu ✕ | File sai, không nhập được. Các file khác vẫn nhập được | Báo người gửi kit, hoặc sửa file trong kit rồi nhập lại |
| **Bạn đã có workflow cùng id** | Trùng tên với workflow của bạn | Bỏ qua, hoặc đánh dấu rồi đổi id ở cột **Id sau khi nhập** |
| **Trong kit có file khác cùng id** | Hai file trong kit trùng nhau | Đổi id của một file nếu muốn cả hai |
| **Bạn đã có file prompt cùng tên mà nội dung khác** | Prompt trùng tên | Đổi id; app chép prompt sang thư mục riêng |
| **Trùng workflow có sẵn của app** | Nhập nguyên id sẽ thay bản có sẵn | Đổi id thì mới nhập được |
| **Vẫn nhập được, nhưng chưa chạy được ở project đang chọn…** | Project chưa có check, vai trò, lệnh hay skill mà workflow cần | Nhập được ngay; thêm phần thiếu vào project trước khi chạy |
| **Chưa chép gì: thư mục kit vừa đổi** | File trong kit đổi sau lúc kiểm | Bấm **Kiểm lại** rồi chọn lại |

## 4. Kit dùng chung cho cả nhóm

Chép thẳng các file vào `.aidev/workflows/` của repo, commit rồi đưa vào nhánh gốc của project, không cần **Nhập kit**. Mỗi người trong nhóm xem và tin cậy từng workflow một lần trên máy mình.

<!-- Người sửa sau: chữ đậm chép từ apps/ui/src/locales/vi (f05, f12). Đặc tả: F05 R14. Phần kit là lệnh, skill, tài liệu có rồi thì sửa đoạn cuối mục 1. -->
