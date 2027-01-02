# Dựng trạm và nối máy vào trạm

Trạm giữ bảng việc chung của nhóm. Một người dựng trạm, mọi người nối app vào. Làm một mình thì không cần trạm. Chữ **đậm** là chữ trên màn hình của app.

## 1. Chọn máy đặt trạm

- Máy luôn bật, trong mạng nội bộ hoặc mạng riêng ảo của nhóm. Không mở trạm ra internet.
- Windows 10 trở lên, hoặc Linux 64-bit như Ubuntu 20.04, Debian 10 trở lên. Không phải cài thêm gì.
- Nên có ổ đĩa thứ hai để đặt bản sao lưu. Chỉ có một ổ vẫn dùng được.

## 2. Dựng trạm

Người giữ trạm làm theo **[Hướng dẫn người giữ trạm](../apps/station/install/HUONG-DAN.md)**. File đó có sẵn từng lệnh cho Windows và Linux, và cũng nằm trong bản cài trạm. Tóm tắt:

1. Giải nén bản cài.
2. Chạy `station init` để tạo trạm, chỉ chỗ đặt dữ liệu và bản sao lưu.
3. Cho trạm tự chạy khi bật máy, rồi mở tường lửa cho mạng nội bộ.
4. Chạy `station status --data <thư mục dữ liệu>`: thấy trạm đang chạy là xong.

Trong trang này, `<thư mục dữ liệu>` là thư mục đã chọn lúc tạo trạm, còn chữ `station` ở đầu lệnh gõ như sau:

- **Windows:** `.\station`, trong thư mục chương trình.
- **Linux:** `sudo -u aidev-station /opt/aidev-station/station`.

## 3. Mời một người

Người giữ trạm chạy:

```text
station invite "Tên người đó" --data <thư mục dữ liệu>
```

Lệnh in ra mã mời, địa chỉ trạm và dấu nhận dạng. Gửi cả ba qua kênh riêng của nhóm, không dán ở chỗ công khai. Mã dùng một lần và hết hạn sau 24 giờ.

## 4. Nối app vào trạm

Mỗi người làm một lần trên máy của mình:

1. Mở **Settings › Trạm**, nhập **Địa chỉ trạm**, bấm **Đọc dấu nhận dạng**.
2. So từng nhóm ký tự với dấu người giữ trạm đã gửi. Khớp hoàn toàn mới bấm **Khớp, xác nhận dấu này**. **Sai một nhóm cũng bấm Không khớp** và hỏi lại người giữ trạm.
3. Nhập **Mã mời** và **Tên máy này**, bấm **Nối trạm**. Trạng thái hiện **Đã nối**.
4. Vào **Projects**, mở **Tổng quan** của project. Ở phần **Bảng việc của nhóm**, chọn project có sẵn trên trạm rồi bấm **Ghép**, hoặc chọn **Tạo project mới trên trạm** rồi bấm **Tạo và ghép**.
5. Xem phần **Máy này nhận việc** ở **Settings › Trạm**. Nối xong, app để sẵn **Tự chạy lần lượt các việc tôi đã nhận**, **Cả ngày**: thẻ bạn bấm nhận sẽ tự chạy và tốn token. Có sẵn hai giới hạn, đổi được ở cùng chỗ: mỗi lúc một việc, tối đa 10 triệu token mỗi ngày. Chỉ muốn chạy khi tự bấm thì chọn **Chỉ chạy khi tôi bấm "Bắt đầu"**, rồi bấm **Lưu**.
6. Mở màn **Bảng việc** bằng `Ctrl+6`.

Chưa ghép thì app không gửi gì về project đó lên trạm.

## 5. Khi gặp lỗi

| Bạn thấy | Làm gì |
|---|---|
| **Không liên lạc được với trạm** | Kiểm tra đang ở đúng mạng của nhóm và đúng địa chỉ. Vẫn không được thì nhờ người giữ trạm chạy `station status --data <thư mục dữ liệu>` |
| **Mã mời sai, đã dùng hoặc đã hết hạn** | Xin mã mới |
| **Trạm đang dùng chứng chỉ khác…** | Chưa nối lại vội. Hỏi người giữ trạm có vừa chuyển máy hay tạo lại chứng chỉ không, rồi so dấu mới |
| **App và trạm lệch phiên bản** | Màn hình ghi rõ bên nào cần cập nhật |
| **Máy này đã bị thu hồi** | Bấm **Ngắt trạm**, rồi nối lại bằng mã mời mới |

<!-- Người sửa sau: chữ đậm chép từ apps/ui/src/locales/vi/f17.json. Lệnh của trạm chỉ sửa ở apps/station/install/HUONG-DAN.md; trang này không chép lại lệnh cài. -->
