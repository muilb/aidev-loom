# Viết vai trò riêng của nhóm

Dành cho nhóm muốn agent theo **luật và cách làm của nhóm** ở mọi workflow, không phải chép lại luật vào từng prompt. File mẫu dùng được ngay nằm ở [`mau/vai-tro-rieng/`](mau/vai-tro-rieng/).

> Cả nhóm phải nâng cấp app lên bản có mục `instructions` trước khi đưa file này vào repo. App bản cũ bỏ cả vai trò đó: workflow báo vai trò chưa khai báo, hoặc chạy bằng vai trò cùng id ở Cài đặt mà không có hướng dẫn.

## 1. Làm theo bốn bước

1. Chép `roles.yaml` và thư mục `roles/` của file mẫu vào `.aidev/` của repo.
2. Sửa luật trong `roles/soat-csdl.md` thành luật của nhóm bạn.
3. Chép `workflows/soat-csdl.yaml` vào `.aidev/workflows/`, hoặc ghi `role: soat-csdl` ở workflow sẵn có.
4. Commit, đưa vào nhánh gốc của project, bấm **Fetch lại** ở màn Projects, rồi tạo session. Lần đầu, app hiện toàn văn file hướng dẫn và hỏi bạn có tin cậy không.

## 2. Các mục của một vai trò

| Mục | Để làm gì |
|---|---|
| `base` | Vai trò gốc: `implementer`, `reviewer`, `planner` hoặc `assistant`. Khi không khai `chain` thì dùng model của vai trò gốc |
| `label` | Tên hiện trên màn. Một chuỗi, hoặc `{ vi, ja }` |
| `description` | Mô tả ngắn, không bắt buộc |
| `chain` | Các model theo thứ tự ưu tiên, không bắt buộc |
| `instructions` | File hướng dẫn, tính từ `.aidev/`. Phải là file `.md` nằm trong `roles/` |

## 3. Viết file hướng dẫn

- **Viết chữ thường.** App đưa nguyên văn cho agent: không thay `{{…}}`, và dòng bắt đầu bằng `/` không phải lệnh.
- **Viết ngắn.** Mọi lượt dùng vai trò này đều gửi kèm cả file, nên file dài thì tốn thêm token. Trên 8 KB thì màn tin cậy nhắc; trên 64 KB thì không dùng được.
- **Việc của từng lần chạy thì để ở `prompt` của bước**, không để trong file này.
- **File không cấp thêm quyền.** Agent được đọc gì, sửa gì vẫn theo `profile` của bước và vai trò gốc.

## 4. Khi sửa file hướng dẫn

- Session đang chạy vẫn dùng bản cũ. Session mới dùng bản mới, và phải tin cậy lại.
- Việc tin cậy tính riêng cho từng project.

## 5. Khi không chạy được

| Thấy gì | Làm gì |
|---|---|
| Vai trò không có ở Projects › tab Agent | Chưa commit, chưa vào nhánh gốc, hoặc chưa bấm Fetch lại |
| "Mục sai trong file, đã bỏ qua" | Sửa đúng mục mà dòng lỗi chỉ ra |
| Màn tin cậy báo không đọc được file hướng dẫn | Kiểm tra đường dẫn hiện cạnh tên vai trò. File phải là chữ UTF-8 và đã commit |
