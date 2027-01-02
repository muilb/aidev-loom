# Quay lại bản aidev trước

Dùng khi vừa cập nhật aidev mà bản mới có lỗi khiến bạn không làm việc được. Lỗi nhỏ thì nên báo và chờ bản sửa, vì quay lại sẽ mất việc đã làm sau lúc cập nhật.

Khi bản mới cần đổi cấu trúc dữ liệu, app tự chép dữ liệu cũ vào thư mục `backup` trước khi đổi. Bản aidev trước không mở được dữ liệu đã đổi, nên phải đưa bản chép đó về.

## 1. Biết trước ba điều

- **Mất việc làm sau lúc cập nhật**: session, cài đặt, quyết định duyệt. Code trên đĩa, branch và PR vẫn còn, nhưng app không biết tới các session mới đó nữa.
- **Màn Audit có thể báo "Chuỗi bị cắt sau…" hoặc "Chuỗi bị gãy tại…"** khi bấm **Xác minh chuỗi**. App đối chiếu lịch sử với một mốc nằm ngoài bản chép, nên trong trường hợp này đó là do bạn quay lại. Đã làm việc tiếp sau khi quay lại thì thường gặp câu thứ hai. Không cần làm gì; các lần xác minh sau vẫn báo như vậy.
- **Bản chép còn giữ dữ liệu bạn đã xoá trong app.** App giữ tối đa ba bản và xoá bản quá 30 ngày mỗi lần mở. Muốn xoá sớm hơn thì tự xoá file trong thư mục `backup`.

## 2. Tìm bản chép

1. Thoát hẳn aidev, kể cả biểu tượng ở khay cạnh đồng hồ.
2. Mở PowerShell, tìm thư mục dữ liệu:

   ```powershell
   Get-ChildItem $env:APPDATA -Recurse -Depth 2 -Filter aidev.db -ErrorAction SilentlyContinue | ForEach-Object DirectoryName
   ```

   Bạn đã tự đặt biến `AIDEV_HOME` thì thư mục dữ liệu là thư mục đó.
3. Mở thư mục vừa tìm được, vào `backup`. Tên file cho biết bản chép từ lúc nào, ví dụ `aidev-v16-2027-01-01T03-52-03Z.db`: cấu trúc số 16, chép lúc 03:52 ngày 1/1/2027 giờ UTC (Việt Nam cộng 7 giờ, Nhật cộng 9 giờ).

**Có nhiều bản của cùng một lần cập nhật** (ví dụ app bị tắt giữa lúc cập nhật): chọn bản có **số cấu trúc nhỏ nhất**. Các số lớn hơn là dữ liệu đổi dở, bản aidev trước không mở được.

**Không có file nào đúng lúc bạn cập nhật** thì một trong hai:

- Lần cập nhật đó không đổi cấu trúc dữ liệu. Chỉ cần cài lại bản trước, bỏ qua mục 3.
- App đã báo không giữ được bản sao dữ liệu cũ. Khi đó không quay lại được; hãy báo lỗi và chờ bản sửa.

## 3. Đưa bản chép về

Vẫn để aidev tắt. Trong thư mục dữ liệu:

1. Đổi tên `aidev.db` thành `aidev-ban-moi.db`, để còn đường đi tiếp nếu bạn đổi ý.
2. Có `aidev.db-wal` và `aidev.db-shm` thì đổi tên tương tự: `aidev-ban-moi.db-wal`, `aidev-ban-moi.db-shm`. **Để lại hai file này thì dữ liệu có thể hỏng.**
3. Chép (không chuyển) file trong `backup` ra thư mục dữ liệu, đổi tên bản vừa chép thành `aidev.db`.

Không sửa hay xoá file nào khác trong thư mục này.

## 4. Cài lại bản trước

1. Cài file cài của bản trước như ở [Cài đặt aidev](huong-dan-cai-dat.md). Không còn file thì hỏi người đã đưa bạn bản cài.
2. Mở app, xem các session cũ còn đủ.
3. App vẫn không mở được dữ liệu: bản vừa cài chưa đúng bản bạn dùng lúc trước, hãy thử bản cũ hơn một chút.

Sau này cập nhật lại, app sẽ chép và đổi dữ liệu như lần đầu. Chạy ổn rồi thì xoá các file `aidev-ban-moi.db…`.
