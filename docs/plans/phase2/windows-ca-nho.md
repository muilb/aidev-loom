# Các ca nhỏ còn sót trên Windows thật

> Ra Soat chạy 2026-12-28 trên máy Windows của Owner. Mã: `int/p2-2a` @ `f1a03518` (bản đóng gói); `d1945ecd` chỉ thêm tài liệu.
> Claude thật (`haiku`), Jev thật (`jev-1.14.0`), dữ liệu tạm. Nối tiếp mục "Chưa kiểm" của
> [đợt 2](claude-that-windows-dot-2.md) và [T-16-31](t-16-31-khung-app-windows.md).

## Kết quả

| Ca | Kết quả |
|---|---|
| Engine chết 4 lần liên tiếp, ba cửa sổ (chính, project, phụ) (AC-16-26) | **đạt**: dòng báo ở cả ba cửa sổ sau 12 đến 171 ms (yêu cầu ≤ 2 giây); lần 4 thôi mở lại; bấm "Thử lại" ở một cửa sổ thì cả ba hết báo; chat bị ngắt chạy tiếp được |
| Lời gọi đang chờ lúc engine chết (AC-16-26) | **đạt**: nhận `engine_unavailable` sau 0,3 giây |
| Đóng cửa sổ khi engine đã chết hẳn (AC-16-26) | **đạt**: app thoát, không hỏi, kể cả khi trước đó có lượt đang chạy |
| Đóng cửa sổ ngay sau khi engine vừa chết | **lệch nhỏ**, xem mục 3 |
| Thoát ở menu khay, "Thoát ngay" khi Claude đang viết | **đạt**: thoát sau 0,6 giây, không còn tiến trình con; mở lại thì `interrupted`, chạy tiếp được |
| Một chat mở ở hai cửa sổ | **đạt**: cả hai cùng thấy chữ hiện dần; nháp không mất; gửi ở cửa sổ này, dừng ở cửa sổ kia được; gửi cùng lúc thì một tin chạy, tin kia về ô nhập kèm báo lỗi |
| Chat chạm trần budget (AC-04-10) | **đạt**: có hộp hỏi, không có dòng lỗi đỏ; tăng rồi chat tiếp được; nhập thấp hơn hoặc vượt trần thì không cho tăng |
| Token giả nằm trong diff gửi Jev | **đạt**: file có token thô, state gửi đi là `[REDACTED]` |
| State khoảng 63 000 ký tự, tiếng Việt | **đạt**: cắt còn 60 000, có dấu `[đã cắt]`, thẻ báo đã cắt, xem được đủ trên màn |
| State dài hơn 65 536 ký tự | **không đạt**, mục 1 |
| State tiếng Nhật dài | **không đạt**, mục 2 |

## Cần xem

### 1. State của bước `decide` dài hơn 65 536 ký tự thì bước hỏng, không được cắt

F14 R10 yêu cầu cắt state cho vừa giới hạn. Thử state 79 600 ký tự: bước `failed`, session "Thất bại · lỗi cấu hình", không hỏi Jev,
màn hình và sự kiện không nói vì sao.

- **Tái hiện:** workflow có bước `decide`, `state` lặp `{{session.request}}` bốn lần, yêu cầu 19 900 ký tự.
- **Nguyên nhân (đọc mã):** `DecideWithSchema` giới hạn `state` ở `DECIDE_LIMITS.maxStateTemplate` (64 × 1024). Runner kiểm schema này
  trên cấu hình **đã điền nội dung**, nên giới hạn dành cho mẫu áp luôn lên state thật, trước khi tới chỗ cắt.
- Có thể gặp khi `state` lấy output dài của bước trước. Gợi ý trên thẻ duyệt của `implement` không đi đường này.

### 2. State tiếng Nhật từ khoảng 33 000 ký tự bị Jev từ chối

App ước tính tiếng Nhật 2,14 ký tự mỗi token nên cho gửi tới 59 920 ký tự. Đo với văn xuôi tiếng Nhật (bảy câu mẫu xếp ngẫu nhiên):

| Ký tự gửi | Token Jev báo | Ký tự / token |
|---|---|---|
| 18 072 | 18 358 | 0,98 |
| 27 072 | 27 360 | 0,99 |
| 33 073; 39 369; 48 369; 59 920 | không có | HTTP 400 `max_tokens_exceeded` |

- Hậu quả: app chuyển sang hỏi người (đúng R7), không sai dữ liệu, nhưng Jev không giúp được khi state dài.
- Hệ số 2,14 lấy từ spike S10, đo trên dữ liệu dạng JSON. Tiếng Việt đo cùng cách được 3,82 ký tự mỗi token, an toàn so với hệ số
  3,24 đang dùng.

### 3. Vừa mất engine mà đóng cửa sổ thì app xuống khay dù cài đặt là "thoát app"

Gặp khi đóng cửa sổ trong khoảng 1 giây trước lúc engine tự mở lại, đang có lượt chạy (thử một lần). `closeAction` đọc từ engine; engine
không trả lời thì app lấy mặc định "xuống khay". Số session đang chạy lúc đó cũng còn giữ giá trị cũ. App không treo: engine mở lại
bình thường, nhưng app còn ở khay trong khi người dùng tưởng đã thoát.

## Chưa kiểm

- Engine cũ bị buộc dừng mà vẫn sống (AC-16-26): không tạo được trên máy thật, chỉ có test đơn vị.
- Đổi Codex → Claude với câu trả lời thật của Codex: Owner để sau.
