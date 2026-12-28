# T-16-31: khung app trên Windows thật với bản đóng gói

> Ra Soat chạy 2026-12-28 trên máy Windows của Owner. Mã: `int/p2-2a` @ `043505bf`.
> Không commit transcript, log hay ảnh màn hình; chỉ ghi kết quả.

## Kết quả

| AC | Kết quả |
|---|---|
| AC-16-04: số trên taskbar khớp số Cần bạn | **đạt** |
| AC-16-05: bấm `codex chưa đăng nhập` | **đạt**, với `CODEX_HOME` trỏ vào thư mục trống |
| AC-16-13: Thoát › Dừng ở ranh giới bước, session thật | **đạt** |
| AC-16-14: Thoát ngay khi check đang chạy | **đạt** |
| AC-16-15: chỉ còn session `waiting` | **đạt** |

## Cách chạy

- Windows 10 Pro 10.0.19045. Bản phát hành (`pack:dir`, không phải bản E2E), không có móc test.
- Mỗi nhóm AC dùng một `AIDEV_HOME` tạm, repo thử và remote bare cục bộ riêng. Không mở dữ liệu thật của Owner.
- Claude thật (`haiku`, đăng nhập sẵn của máy), workflow `implement`.
- Script tạm (không commit) gọi app qua cổng gỡ lỗi của Chromium. Hộp thoại Thoát là hộp thật của Windows, bấm bằng lệnh
  gửi tới đúng nút.
- Settings › Chung › Khi đóng cửa sổ đặt là "thoát app", rồi đóng cửa sổ chính (R17 dẫn sang R18).

## Chi tiết

### AC-16-04

Hai session `implement` có duyệt plan, lần lượt dừng ở `approve-plan`.

| Lúc | Badge trong app | Số trên icon taskbar (nhìn ảnh chụp) |
|---|---|---|
| Chưa có việc | không có | không có |
| Việc thứ nhất | 1 | 1 |
| Việc thứ hai | 2 | 2 |
| Thoát rồi mở lại app | 2 | 2 |

- Badge đổi trong 80 đến 343 ms sau khi approval được tạo (4 lần đo ở 2 lượt chạy, đọc cách nhau khoảng 300 ms).
- Ảnh taskbar chụp khoảng 1,5 giây sau khi badge đổi, nên chưa đo được overlay có đổi trong ≤ 1 s hay không.
- `Ctrl+Shift+N` từ màn Workflows mở session cũ nhất, focus ở thẻ "Cần bạn · Duyệt plan".

### AC-16-05

Máy đang đăng nhập Codex và không đăng xuất. Theo lời Owner, chạy app thử với `CODEX_HOME` trỏ vào một thư mục trống để app thấy
Codex chưa đăng nhập. File đăng nhập Codex thật không đổi (so giờ sửa và cỡ file, không đọc nội dung).

- Thanh trạng thái hiện `codex chưa đăng nhập`. Bấm từ màn Workflows → Settings › Agent, focus ở mục Codex, có "Chưa đăng nhập"
  và lệnh `codex login`.
- Mục Codex nằm trọn trong khung nhìn ở cả hai cỡ đã thử: 1280×800 và 1120×480 (cỡ thấp phải cuộn).

### AC-16-13

Thoát khi hai session cùng đang ở bước `plan` với Claude thật.

- Hộp "Thoát aidev" liệt kê đủ hai session, có ba nút. Chọn "Dừng ở ranh giới bước rồi thoát" thì hiện "Đang chờ 2 bước kết thúc…".
- App tự thoát sau 15,9 giây, khi cả hai bước `plan` xong. Log: `pause_then_quit`, rồi `paused`.
- Mở lại: cả hai `paused` (`app_quit`), `plan` đạt ở lần chạy 1, `code` chưa chạy. Banner "2 session tạm dừng khi thoát app".
- "Tiếp tục tất cả": cả hai chạy tiếp từ `code`, không chạy lại `plan`.

### AC-16-14

Thoát khi bước `test` đang chạy một check thật: script node đẻ thêm một tiến trình con.

- Trước khi thoát, cây tiến trình của app (đọc bằng `Win32_Process`) có 8 tiến trình con cháu, gồm script check và con của nó.
- Chọn "Thoát ngay": app thoát sau 0,32 giây. Đếm lại sau 1,3 giây: không còn tiến trình nào trong 8 tiến trình đó
  (so cả PID và lúc tạo).
- Mở lại: session `failed`, lý do `interrupted`, chạy tiếp được. Banner "1 session bị gián đoạn khi thoát app".
- "Chạy tiếp tất cả": check chạy lại từ đầu (lần 2) và đạt, `code` không chạy lại, session tới thẻ duyệt.

### AC-16-15

Hai session chờ duyệt, không có session nào chạy. Đóng cửa sổ chính: app thoát, không hỏi, không xuống khay
(`window_closed_idle`). Mở lại: hai session vẫn `waiting`, hai approval còn nguyên (cùng id).

## Chưa kiểm

- Lệnh Thoát trong menu khay. Lần này đi vào hộp Thoát bằng cách đóng cửa sổ.
- "Thoát ngay" khi agent Claude đang giữa lượt (lần này đang chạy check).

## Ghi nhận thêm

Bản đóng gói vẫn dùng icon mặc định của Electron trên taskbar, chưa có icon riêng của aidev.
