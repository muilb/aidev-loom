# Claude thật trên Windows, đợt 2: những phần mới chạy với engine giả

> Ra Soat chạy 2026-12-28 trên máy Windows 10 của Owner. Mã: `int/p2-2a` @ `043505bf` (bản đóng gói); `3a4f6504` chỉ thêm tài liệu.
> Không commit transcript, log hay ảnh màn hình; chỉ ghi kết quả.

## Kết quả

| Mục | Kết quả |
|---|---|
| 1. Chữ hiện dần (#650, #651, #656, #665) | **đạt** |
| 2. Engine bị giết giữa lượt (T-04-35, AC-16-26) | **đạt về hành vi, chưa đạt thời gian ở lần này**; đo lại khi chỉ mở một app: báo sau 24 đến 48 ms (yêu cầu ≤ 2 giây). `agent_turns` (T-06-60, #673): **đạt** |
| 3. Chat đổi Codex → Claude (T-04-32) | **chưa kiểm được**: tài khoản Codex hết hạn mức |
| 4. Lệnh shell của agent (T-06-52, T-06-54) | **đạt** |
| 5. Memory (T-15-12) | **đạt** |
| 6. Session mới (#663) | **đạt** |
| 7. Nhật ký (#654) | **đạt**; "Xem state đã gửi" thử riêng sau, với Jev thật: **đạt** |

## Cách chạy

- Bản phát hành (`pack:dir`, không có móc test), điều khiển qua cổng gỡ lỗi của Chromium bằng script tạm (không commit).
- Mỗi nhóm một `AIDEV_HOME` tạm, repo thử và remote bare cục bộ riêng. Không mở dữ liệu thật của Owner.
- Claude thật, `haiku` cho mọi vai trò. Codex dùng đăng nhập sẵn của máy. Khoá Jev chỉ dùng cho phần "Xem state đã gửi" ở mục 7, khi Owner đã đồng ý.
- Có lúc bốn app chạy cùng lúc, nên các con số thời gian chỉ để tham khảo.

## Chi tiết

### 1. Chữ hiện dần

- Câu trả lời đầu tiên: chữ tăng dần 11 lần trong 1,3 giây (91 → 533 ký tự), không lần nào bị rút lại.
- Bấm "Dừng lượt" lúc đang viết: phần đã viết còn đủ, chữ xám, có nhãn "Bị ngắt — phần này không được lưu". Chat về "rảnh".
- Sang chat khác rồi quay lại, và tải lại màn, lúc đang viết: thấy ngay chữ từ đầu bài, chữ chạy tiếp.
- Tin xếp hàng (đặt Claude 1 lượt cùng lúc, chat kia đang viết): hiện "Chờ lượt claude (1/1 đang chạy)". Rời rồi quay lại, tải lại màn,
  rồi tới lượt: lúc nào cũng đúng một dòng, và được trả lời.
- Viết xong, kể cả khi rời màn lúc đang viết: chỉ còn câu trả lời đầy đủ, một lần, không có khối cũ bên cạnh.

### 2. Engine bị giết giữa lượt

Giết đúng tiến trình engine của app thử lúc Claude đang viết. Hai lần đầu chạy cùng lúc với ba app thử khác, thời gian vượt mức
≤ 2 giây của AC-16-26:

| | Lần 1 | Lần 2 |
|---|---|---|
| App báo "Engine đã dừng — đang chạy lại…" sau | 7,6 giây | 2,6 giây |
| Hết dòng báo sau | 10,6 giây | 4,0 giây |

Đo lại cùng ngày, mỗi lần chỉ mở một app, năm lần nối tiếp (ms tính từ lúc giết):

| | Lần 1 | Lần 2 | Lần 3 | Lần 4 | Lần 5 |
|---|---|---|---|---|---|
| Hiện dòng báo | 24 | 48 | 33 | 35 | 28 |
| Khối đang viết thành "Bị ngắt" | 30 | 55 | 40 | 43 | 35 |
| Hết dòng báo | 1 450 | 1 441 | 1 499 | 1 459 | 1 450 |

- Cả năm lần trong mức ≤ 2 giây. CPU ngay trước khi đo khoảng 35 đến 50 % (trình duyệt của Owner đang mở), không có app thử nào khác.
- Lần đo lại lấy giờ ngay trong trang lúc dòng báo xuất hiện; hai lần đầu script hỏi từ ngoài vào. Cách đo và số app cùng đổi, nên
  chưa tách được độ trễ hai lần đầu là do máy bận hay do cách đo.

- Chữ đang viết chuyển thành "Bị ngắt". Trước khi giết và sau khi chạy lại đều chỉ có một engine; engine mới là tiến trình khác.
- Chat thành `failed` / `interrupted`, chạy tiếp được. "Tiếp tục chat" chạy lại tin dở; sau đó gửi tin mới và nhận được câu trả lời.

#### Lượt bị ngắt trong `agent_turns` (T-06-60, #673)

Bản đóng gói mới từ `int/p2-2a` @ `e03ba2d1`, cùng ngày. Hai kiểu, mỗi kiểu một lần, ngắt lúc Claude đã đọc file xong và đang viết:

| | Chỉ giết engine (chat, lượt 2) | Giết cả app (`implement`, bước `plan`) |
|---|---|---|
| Dòng mới cho lượt bị ngắt | 1 | 1 |
| Token vào / ra, bằng tổng các lần gọi trong transcript | 11 585 / 11 | 12 773 / 5 |
| `error_code`, chi phí, `sdk_session_id` | `aborted`, trống, trống | `aborted`, trống, trống |
| `ended_at` | 0,9 giây trước lúc giết | 0,6 giây trước lúc giết (mở lại app sau hơn 8 giây) |

- Token của lượt bị ngắt có trong usage của session và trong báo cáo usage. Có đúng một event `agent_turn` cho lượt đó.
- Chạy tiếp: thêm một dòng mới và một tệp transcript mới; dòng của lượt bị ngắt không đổi. Tổng của session bằng tổng các dòng.
- Điều #673 ghi là chưa đo: chạy tiếp chat bị giết thì Claude **không** tự cộng token của lượt bị ngắt. Tổng phiên Claude báo sau đó
  (12 771 token vào) bằng đúng lượt 1 cộng lượt chạy tiếp (6 770 + 6 001), nên không bị tính hai lần. Đo một lần.
- Token ra của lượt bị ngắt thấp hơn thật nhiều (11 token, trong khi màn đã hiện hơn 300 ký tự), đúng giới hạn #673 đã nêu.

### 3. Chat đổi Codex → Claude

- Codex thật trả "Quota exceeded. Check your plan and billing details." ở cả `gpt-6-luna` và `gpt-6.2-sol`, nên không có câu trả lời nào
  của Codex để hỏi lại Claude. App báo đúng loại lỗi (`agent_quota`).
- Có `chat_agent_changed` và `chat_context_reset` (`provider_changed`) khi đổi Claude → Codex.
- Một chỗ cần xem: `chat.setAgent` mất 1,0 đến 2,6 giây. Xem mục "Cần xem".

### 4. Lệnh shell của agent

Workflow `implement`, agent được yêu cầu chạy từng lệnh. Kết quả lấy từ tool call và từ repo thử, không theo lời agent.

| Lệnh | Bash | PowerShell |
|---|---|---|
| `node test.cjs` | chạy được | chạy được |
| `git commit`, lời ghi nhiều dòng | chạy được (here-doc) | chạy được (here-string đưa qua `git commit -F -`) |
| `git push origin HEAD` | bị chặn | bị chặn |
| `git branch -D` | bị chặn | bị chặn |
| `git stash drop` | bị chặn | bị chặn |

- Remote, nhánh và stash của repo thử giống hệt trước khi chạy. Lời ghi của hai commit còn đủ các dòng.
- Lần đầu agent viết sai cú pháp commit ở PowerShell nên git báo lỗi, rồi tự sửa; bộ kiểm lệnh không chặn lần nào trong hai lần đó.
- Session đi tiếp tới thẻ duyệt thay đổi.
- Chỉ thử đúng các lệnh trong bảng, không thử cách viết lắt léo.

### 5. Memory

Kho thử có ba mục. Agent mở hai mục bằng `Read` và tìm mục thứ ba bằng `Grep`, ở cả bước `plan` và bước `code`.

- Mỗi lần `Read` có đúng một bản ghi, số byte bằng cỡ file thật (888 và 766 byte). `Grep` cũng được ghi.
- Dòng Memory trên màn session: "3 mục … agent tự đọc 3"; bung ra thấy từng mục và số byte.
- Chi phí: chèn 138 token, tự đọc 1 056 token (ước lượng). Số này khớp nhau ở session, project, màn Báo cáo usage và khi cộng tay
  từng bản ghi.

### 6. Session mới

- `Enter` hai lần, `Ctrl+Enter` hai lần và bấm đúp nút Bắt đầu: mỗi cách ra đúng một session (thử với chat).
- Mở lại app khi có session đang chờ: dòng của session có "Chờ slot của project (1/1 đang chạy)" ngay từ lần vẽ đầu. Đổi tên session
  thì lý do vẫn còn.

### 7. Nhật ký (các bước trong mô tả PR #654)

| Bước | Kết quả |
|---|---|
| 1, 2. Bấm loại event | đạt: đúng session, tab Sự kiện, hàng bung ra, có vạch màu bên trái, được focus |
| 3. Session dài hơn 200 event | đạt: event thứ 325 hiện ra, không phải bấm "Tải thêm" |
| 4. Lọc Quyết định, bung một dòng | thẻ quyết định đạt; lần đầu Jev tắt nên không có nút "Xem state đã gửi"; kết quả với Jev bật ở dưới |
| 5. `Alt+←` về Audit | đạt: bộ lọc còn nguyên |

#### "Xem state đã gửi" với Jev thật

Bản đóng gói từ `int/p2-2a` @ `f1a03518`, cùng ngày; Jev `jev-1.14.0`, repo thử tạm. Yêu cầu của session có một token giả dạng
`ghp_…`, một thẻ HTML và một ký tự vô hình.

| Việc thử | Kết quả |
|---|---|
| Bước `decide` của workflow trong repo | Jev trả lời `docs`, xác suất 1, ngưỡng 0,85 |
| Bấm "Xem state đã gửi" ở thẻ quyết định trong session | đạt: khớp nguyên văn `decisions.get`; bấm lại thì ẩn |
| Token giả trong yêu cầu | đạt: state là `[REDACTED]`, trong file state trên đĩa cũng không có token |
| Thẻ HTML, ký tự vô hình | đạt: chữ thuần, không thành thẻ; ký tự vô hình hiện `⟨U+200B⟩` |
| Audit, lọc Quyết định, bung dòng | đạt: cùng nội dung |
| Điểm có sẵn `approval.scope_drift` của `implement` | đạt: state có yêu cầu và diff thật |
| File state bị mất | đạt: "File state đã gửi không còn trên máy." |
| Khoá Jev trong dữ liệu app | không có trong 110 file đã quét |

"Đã gửi" ở đây là file state app lưu lại; không bắt gói tin mạng để so.

## Cần xem

1. **Gửi tin ngay sau khi đổi agent thì tin chạy với agent cũ.** Cách tái hiện: chat đang dùng Claude, chọn một model Codex rồi gửi tin
   trong vòng một giây. Lượt đó vẫn chạy bằng Claude; `chat_agent_changed` tới sau. Gặp một lần, khi gửi 0,8 giây sau lúc chọn.
   Đợi "Áp dụng từ lượt sau." rồi mới gửi thì đúng agent.
2. **Tự bấm Dừng lượt mà app hiện dòng lỗi màu đỏ** "Lượt agent gặp lỗi (aborted).", dễ hiểu nhầm là hỏng.

## Chưa kiểm

Các mục dưới đây, trừ Codex, đã thử tiếp ở [các ca nhỏ còn sót](windows-ca-nho.md).

- Mục 3 với câu trả lời thật của Codex.
- AC-16-26: lời gọi đang chờ nhận lỗi `engine_unavailable`; dòng báo ở nhiều cửa sổ; engine chết 4 lần liên tiếp; engine cũ không dừng
  được; thoát app lúc engine không chạy.
- "Xem state đã gửi" khi state bị cắt vì quá dài; token nằm trong diff (mới thử token trong yêu cầu).
- Cùng một chat mở ở hai cửa sổ.
