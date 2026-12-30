# Cài đặt aidev

Dành cho người nhận bản cài đầu tiên. Làm lần lượt từ mục 1 tới mục 4; mục 5 dùng khi gặp lỗi. Chữ **đậm** là chữ trên màn hình của app.

## 1. Chuẩn bị máy

Cần Windows 10 hoặc 11, bản 64-bit. Cài trước ba thứ sau:

| Cần có | Tải ở | Kiểm bằng lệnh | Đúng thì thấy |
|---|---|---|---|
| Git | https://git-scm.com | `git --version` | số phiên bản |
| GitHub CLI, để tạo PR | https://cli.github.com | `gh auth status` | đã đăng nhập đúng tài khoản |
| Claude Code hoặc Codex | trang chính thức của hãng | `claude` hoặc `codex login` | đăng nhập xong, không báo lỗi |

Lần đầu dùng Git thì đặt tên và email của bạn. Thiếu hai mục này, app vẫn chat được nhưng chưa cho agent viết code:

```powershell
git config --global user.name "Tên của bạn"
git config --global user.email "email của bạn"
```

Chưa đăng nhập GitHub CLI thì chạy `gh auth login` rồi làm theo câu hỏi trên màn hình.

## 2. Tải và kiểm file cài

1. Tải file cài từ nơi người phát bản cài gửi cho bạn. Không lấy file từ nguồn khác.
2. Mở PowerShell, kiểm mã của file:

   ```powershell
   Get-FileHash "$HOME\Downloads\TÊN-FILE.exe"
   ```

3. So với mã SHA256 được gửi kèm. **Khác dù một ký tự thì dừng lại, xoá file và báo người gửi.**

## 3. Cài

1. Mở file cài. App tự cài cho riêng tài khoản Windows của bạn, không hỏi gì thêm.
2. Windows có thể hiện bảng "Windows protected your PC", vì bản này chưa ký tên. Mã ở bước 2 đã khớp thì bấm **More info**, rồi **Run anyway**. Mã chưa khớp thì không bấm.

   <!-- Ảnh 1: bảng cảnh báo của Windows, khoanh "More info" và "Run anyway" -->

3. Không thấy nút **Run anyway**, hoặc phần mềm diệt virus chặn: máy của bạn có quy định riêng. Đừng tắt phần mềm bảo vệ, hãy báo người quản trị máy.
4. Lần mở đầu tiên, đợi khoảng 15 giây rồi mới đóng app, để app lưu xong khoá của nó.

## 4. Mở project đầu tiên

1. Vào **Settings › Agent**. Claude hoặc Codex phải ghi **Đã đăng nhập**. Chưa thì chạy lệnh ghi ngay trên màn hình đó ở PowerShell, xong mở lại app.

   <!-- Ảnh 2: Settings › Agent, trạng thái "Đã đăng nhập" -->

2. Vào **Projects**, bấm **+ Thêm project**, **Chọn thư mục…**, rồi chọn thư mục gốc của repo đã có trên máy. Repo phải có ít nhất một commit. Lần đầu nên dùng một repo thử.
3. App hiện **Lệnh sẽ chạy trên máy**. Đọc hết danh sách. Hiểu và đồng ý thì bấm **Tin cậy project này**; chưa chắc thì bấm **Để sau** và hỏi người phụ trách repo.

   <!-- Ảnh 3: màn xác nhận project, danh sách lệnh và nút "Tin cậy project này" -->

4. Bấm **Session mới**, chọn project vừa thêm và workflow **Chat**, rồi hỏi: "Repo này dùng để làm gì?". Có câu trả lời đúng là đã cài xong.

Agent dùng hạn mức của chính tài khoản bạn đăng nhập ở bước 1.

## 5. Khi gặp lỗi

| Bạn thấy | Làm gì |
|---|---|
| **Chưa đăng nhập** ở Settings › Agent | Đăng nhập lại bằng lệnh trên màn hình đó, rồi mở lại app |
| **Thiếu danh tính git** | Đặt tên và email như ở mục 1 |
| **Thư mục này không phải thư mục gốc repo git.** | Bấm **Dùng thư mục gốc** nếu có, hoặc chọn lại thư mục |
| **Máy này chưa có GitHub CLI (gh).** | Cài GitHub CLI, rồi mở lại app |

Lỗi khác thì gửi cho người đã đưa bạn bản cài, gồm:

1. Bạn đang làm gì, lúc mấy giờ, và làm lại thì có bị lại không.
2. Câu chữ trên màn hình, chép đúng từng chữ, kể cả mã trong ngoặc.
3. File từ **Settings › Bảo mật › Xuất gói chẩn đoán**. Gói này không có mã nguồn và đã che khoá. Đừng bật **Kèm transcript** nếu bạn không muốn gửi nội dung đã trao đổi với agent.

Đừng gửi mật khẩu hay khoá, và đừng xoá dữ liệu của app trước khi được hướng dẫn.
