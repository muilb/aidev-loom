# Thử tay "Đề xuất checks.yaml" trên ba repo thật (T-08-35)

Mục đích: biết bảng lệnh ở F08 R13 có đúng với repo thật không. Sai dòng nào thì sửa bảng bằng một PR nhỏ (Q-F08-7).

| | |
|---|---|
| Ai làm | Owner, hoặc người có repo và chạy được test của repo đó bằng tay |
| Cần có | Bản app có đủ T-08-26 đến T-08-33; ba repo: **Java**, **.NET**, **PHP** |
| Thời gian | Phần bấm khoảng 10 phút mỗi repo, cộng thời gian test của repo chạy |
| Trạng thái | chưa chạy |

**Cách đọc:** sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt.

## Chọn repo và chuẩn bị

1. Chọn repo **chưa có** `.aidev/checks.yaml` ở branch base. Nên chọn repo mà bạn đã biết lệnh test chạy được trên máy này.
2. Dùng **một bản clone riêng** để thử, không dùng thư mục đang làm việc. Chạy thử gọi lệnh build và test thật của repo; nếu test nối tới cơ sở dữ liệu hay dịch vụ thật thì chọn repo khác.
3. Mở PowerShell ở repo, tự chạy lệnh test một lần. Ghi lại lệnh và kết quả, để so với đề xuất của app.
4. Trong app: **Thêm project**, chọn bản clone đó.

Repo .NET: nên có một repo mà ở gốc vừa có `.sln` vừa có `.csproj`. Chưa rõ `dotnet build` có chạy được ở đó không.

## Các bước, làm lại cho từng repo

| Bước | Làm | Phải thấy |
|---|---|---|
| 1 | Mở **Projects**, chọn project, mở tab **Checks** | → Có thẻ **Đề xuất checks.yaml** và nút **Đề xuất từ repo** |
| 2 | Bấm **Đề xuất từ repo** | → Nội dung YAML, bảng **Lệnh sẽ chạy** có nguồn từng lệnh. Ghi lại các lệnh và phần **Ghi chú** nếu có |
| 3 | So với lệnh bạn đã tự chạy | → Trùng, hoặc chạy cùng bộ test. Khác thì ghi lại, chưa sửa vội |
| 4 | Bấm **Chạy thử** | → Hộp **Chạy thử bản nháp?** liệt kê đủ mọi lệnh. Lệnh gọi file hay script của repo có dòng ghi rõ |
| 5 | Bấm **Huỷ** | → Không lệnh nào chạy |
| 6 | Bấm **Chạy thử** lần nữa, rồi **Chạy thử** trong hộp | → Hộp hiện lại. Sau đó có **Đang chạy thử…** và nút **Dừng** |
| 7 | Khi đang chạy, bấm **Dừng** | → Dừng trong vài giây. Task Manager không còn tiến trình của lần chạy (`java`, `dotnet`, `php`) |
| 8 | Chạy thử lại, để chạy hết | → Kết quả từng check. Đạt hay không phải khớp với lần bạn tự chạy. Ghi thời lượng |
| 9 | Nếu lệnh sai: sửa trong ô YAML cho đúng rồi chạy thử lại | → Lệnh đã sửa có nguồn **bạn sửa**. Ghi lại câu lệnh đúng |
| 10 | Bấm **Lưu vào thư mục repo** | → Thẻ **Ba việc còn lại**. Không còn nút **Đề xuất từ repo** |
| 11 | Ở PowerShell, chạy `git status --short --untracked-files=all` | → Chỉ có thêm `?? .aidev/checks.yaml` |

Làm thêm **ở một repo** là đủ:

| Bước | Làm | Phải thấy |
|---|---|---|
| 12 | Tạo branch local, commit file vừa lưu. Không push | → Commit chỉ có một file |
| 13 | Tạo session mới với workflow có bước kiểm tra, base là branch local đó | → App hỏi tin cậy đúng các lệnh trong file. Tin cậy xong thì tạo được session |
| 14 | Để session chạy tới bước kiểm tra | → Tab **Kiểm tra** có đủ các check của file |

Bước 13 và 14 dùng lượt của Claude. Chọn yêu cầu nhỏ, ví dụ sửa một dòng trong README.

## Khi một bước không đúng

Ghi số bước, câu chữ trên màn hình, và lệnh đang có trong ô YAML. Dừng repo đó, sang repo khác.

**Không ghi vào file này và không đăng lên issue:** tên công ty, tên khách hàng, tên repo, đường dẫn, nội dung code, log. Repo này công khai. Gọi là "repo Java", "repo .NET", "repo PHP".

## Kết quả

| | Java | .NET | PHP |
|---|---|---|---|
| File nhận ra ở gốc repo | | | |
| Lệnh app đề xuất | | | |
| Lệnh đúng, nếu khác | | | |
| Kết quả chạy thử và thời lượng | | | |
| **Dừng** có dừng hết không | | | |
| Sau khi lưu, `git status` chỉ có một file mới | | | |
| Lỗi hoặc điều khó hiểu | | | |

Bước 12 đến 14 (một repo):

Dòng cần sửa ở bảng R13:
