# Ghi nhớ và bài học

Sau mỗi session, AI ghi lại vài điều đáng nhớ. Nhóm chọn điều nào đáng giữ, app đưa vào repo bằng một PR (đề nghị gộp vào nhánh chung). Từ đó AI của cả nhóm đọc được. Chữ **đậm** là chữ trên màn hình của app.

> Trang này viết trước, theo các màn đang làm. Bản app của bạn chưa có nút nào thì nút đó sẽ có ở bản sau.

- **Ghi nhớ** là bản nháp, chưa ai duyệt. AI khác không đọc ghi nhớ khi làm việc.
- **Bài học** là ghi nhớ đã được người chọn, nằm trong repo sau khi PR được gộp.

## 1. Ghi nhớ sinh ra lúc nào

| Lúc nào | Ai ghi | Tốn token |
|---|---|---|
| Session chạy tới cuối, workflow có bước ghi nhớ | AI, tối đa 3 ghi nhớ. Không có gì đáng ghi thì không có | Có |
| Session thất bại khi chưa tạo PR, workflow có bước ghi nhớ | App, một ghi nhớ: dừng ở bước nào, vì sao. Bạn điền phần còn lại | Không |
| Bạn bấm **Thêm ghi nhớ** ở màn ghi nhớ của sprint, hoặc ở màn **Memory** | Bạn | Không |

Hai workflow có sẵn để sửa code, **Thực hiện một thay đổi** và **Thực hiện một thay đổi, có review chéo**, có bước ghi nhớ ở cuối, sau khi đã tạo PR. Bước này hỏng thì session vẫn xong và PR vẫn còn. Workflow bạn tự viết hay đã nhân bản từ trước thì phải [tự thêm bước này](huong-dan-soan-workflow.md).

Session bắt đầu từ một PR đang mở thì không tạo ghi nhớ.

App che khoá và mật khẩu nhận ra được, và bỏ các khối code trước khi lưu. App có thể không nhận ra hết, nên vẫn cần đọc lại trước khi chia sẻ.

## 2. Tắt ghi nhớ

| Muốn tắt cho | Làm gì |
|---|---|
| Một session | Tắt **Ghi nhớ tạm sau khi xong** lúc tạo session |
| Một project, trên máy này | **Projects** › tab **Memory** › **Ghi nhớ tạm**: chọn **Tắt** |
| Một project, cho mọi người | Ghi `consolidate: off` trong `.aidev/memory.yaml` của repo. Ai đã chọn riêng trên máy mình thì theo lựa chọn đó |
| Cả nhóm, không ai bật lại được | Ghi `memory_proposals: deny` trong phần `restrict` của `.aidev/project.yaml` |

Đã tắt thì app không ghi và không tốn token cho việc này. AI vẫn đọc các bài học đã có trong repo. Khi một bước ghi nhớ bị bỏ qua, tab **Hội thoại** của session nói vì sao.

## 3. Ghi nhớ nằm ở đâu

Ghi nhớ của session nằm ở máy đã chạy session: màn **Memory**, tab **Ghi nhớ tạm**.

Nhóm có [trạm](huong-dan-tram.md) thì một số ghi nhớ **tự lên trạm** để cả nhóm xem. App chỉ tự gửi khi session làm một thẻ của sprint và AI không đọc thêm nội dung nào ngoài những gì app cho phép. Các trường hợp khác ở lại máy, và app nói vì sao:

| Bạn thấy | Nghĩa là | Làm gì |
|---|---|---|
| **Đang chờ gửi lên trạm.** | Máy đang mất kết nối, hoặc chưa tới lượt | Đợi, app tự gửi |
| **Trạm cần cập nhật mới nhận được ghi nhớ…** | Trạm là bản cũ | Nhờ người giữ trạm cập nhật. Xong thì app tự gửi |
| **Session không làm thẻ nào trong sprint…** | Session bạn tự mở, không từ thẻ | Đọc lại, thấy cần thì bấm **Đưa lên trạm** |
| **Agent đã đọc thêm nội dung khác ngoài thẻ…** | Ghi nhớ có thể chứa điều không nên chia sẻ | Đọc kỹ rồi mới bấm **Đưa lên trạm** |
| **Chữ do người viết hoặc sửa…** | App không tự gửi chữ của bạn | Bấm **Đưa lên trạm** nếu muốn |
| **App không rõ agent đã đọc những gì…** | App thiếu thông tin để tự quyết | Đọc kỹ rồi mới bấm **Đưa lên trạm** |
| **Project đã tắt ghi nhớ tạm…** | Đã tắt ở mục 2 | Vẫn tự bấm **Đưa lên trạm** được |
| **Sprint hoặc thẻ này đã đủ số ghi nhớ…** | Trạm giữ tối đa 20 ghi nhớ mỗi thẻ, 500 mỗi sprint | Ghi nhớ vẫn ở máy bạn |
| **Sprint đã đóng quá lâu…** | Trạm không nhận thêm cho sprint đó, bấm gửi lại cũng vậy | Ghi nhớ vẫn ở máy bạn. Chọn nó ở màn **Memory** như [mục 5](#5-chọn-bài-học-khi-không-có-trạm) |
| **Trạm không nhận ghi nhớ này.** | Trạm đã từ chối | Ghi nhớ vẫn ở máy bạn, cũng chọn được ở màn **Memory** |

Bấm **Đưa lên trạm** mà session không thuộc thẻ nào thì ghi nhớ vào sprint đang mở. Không có sprint nào đang mở thì app báo **Trạm chưa có sprint nào đang mở…**, và ghi nhớ ở lại máy.

## 4. Chọn bài học khi có trạm

**Trong sprint:** mở màn **Bảng việc**, bấm **Ghi nhớ (…)** ở thanh trên. Ai cũng xem, thêm và sửa được. Thấy ghi nhớ nào hay thì bấm **Muốn giữ**.

**Lúc đóng sprint:** bấm **Đóng sprint…** ở thanh bên. Màn này có ba phần:

1. **Thẻ chưa xong:** chọn chỗ cho từng thẻ.
2. **Bài học:** ghi nhớ có người **Muốn giữ** đã được đánh dấu sẵn. Đánh dấu thêm, bỏ bớt, sửa chữ, hoặc gộp các ghi nhớ giống nhau. Nên có cả điều làm tốt và điều đã hỏng; thiếu thì app chỉ nhắc.
3. **Xem trước:** đúng từng file sẽ vào repo. Đọc xong thì bấm **Đóng sprint và tạo PR**.

Người đóng sprint là người chốt, và tên người đó được ghi vào bài học. Nhóm không phải bỏ phiếu. Nếu tên trên trạm là địa chỉ email thì app chỉ ghi phần trước dấu `@`.

**Chưa kịp chọn** thì bấm **Đóng sprint, chọn sau** hoặc **Đóng sprint, tạo PR sau**. Trong 30 ngày, ai trong nhóm cũng mở lại sprint đó, bấm **Ghi nhớ** rồi làm tiếp được. Người khác bấm **Tạo PR bài học** thay cũng được; tên trong bài học vẫn là người đã chốt.

Ghi nhớ còn thiếu **Vì sao** hay **Lần sau làm gì** vẫn chọn được, nhưng chưa vào PR cho tới khi điền đủ.

## 5. Chọn bài học khi không có trạm

1. Mở màn **Memory**, tab **Ghi nhớ tạm**, bấm **Chọn bài học**.
2. Đánh dấu các ghi nhớ muốn giữ. Sửa hoặc gộp nếu cần.
3. Bấm **Xem trước**, đọc từng file, rồi bấm **Tạo PR**. Chưa muốn tạo thì bấm **Tạo PR sau**, phần đã sửa được giữ lại.

Làm lúc nào cũng được, không cần sprint. Ghi nhớ đã lên trạm thì chọn ở màn đóng sprint, không chọn ở đây.

## 6. Nhờ AI gom nhóm

Có nhiều ghi nhớ giống nhau thì bấm **Nhờ AI gom nhóm** ở màn chọn bài học. Việc này **tốn token** và chỉ chạy khi bạn bấm.

- Trên nút có ghi gửi gì và cho AI nào. App gửi loại, tiêu đề và ba ô chữ của các ghi nhớ đang hiện; không gửi tên người, thẻ hay đường dẫn.
- AI chỉ gợi ý. Đọc từng gợi ý rồi bấm **Nhận** hoặc **Bỏ qua**.
- Sang màn khác thì lượt gom vẫn chạy tiếp và vẫn tốn token. Muốn thôi thì bấm **Dừng**.
- Nhận nhầm thì bấm **Tách ra**, chữ cũ trở lại. Bấm **Thôi chọn**, **Tạo PR sau**, đổi project hoặc đóng app thì không lấy lại chữ cũ được nữa.

## 7. PR bài học

- PR chỉ có file trong `.aidev/memory/`, không đụng tới code hay thư mục bạn đang mở.
- Bài học có hiệu lực **sau khi PR được gộp**. Nhóm review PR này như mọi PR khác.
- Commit trong PR **không có chữ ký** và app **không chạy hook của repo**. Repo bắt buộc chữ ký thì phải ký lại commit mới gộp được.
- Muốn app tự tạo PR thì cần công cụ `gh` đã đăng nhập, hoặc [lệnh tạo PR của project](huong-dan-tao-pr.md). Không có thì app đẩy branch lên và đưa link để bạn tự tạo. Repo không có remote thì app chỉ tạo commit ở một branch trên máy.

| Bạn thấy | Làm gì |
|---|---|
| **Ghi nhớ hoặc kho memory đã đổi từ lúc xem trước…** | Không phải lỗi. Nội dung file đã đổi, đọc lại rồi bấm tạo lần nữa. Cũng gặp câu này khi: chọn bài học trên máy mà để bản xem trước quá **24 giờ**; hoặc xem trước bài học của sprint hôm nay mà sang ngày mới mới chốt, vì trong file có ngày chốt |
| **Chưa đẩy được branch…** | Kiểm tra mạng và quyền ghi vào repo, rồi bấm **Tạo PR lại** trước khi rời màn này. App làm tiếp, không tạo PR thứ hai |
| **Đã đẩy branch … nhưng chưa có PR…** | Mở link trên màn hình để tạo |
| **Bài học đã có trong một commit ở branch …, chưa có PR…** | Repo không có remote, hoặc app không biết trang tạo PR của nơi chứa repo. Màn hình không có link: tự đẩy branch đó lên nếu cần, rồi tự tạo PR |
| **Cần thêm nguồn** (thường gặp ở ghi nhớ bạn tự thêm) | Thêm link một PR của repo này, hoặc đường dẫn một file trong repo |
| App báo máy khác đang tạo PR | Đợi. Máy đó không tạo được thì app nhường ngay; máy đó tắt giữa chừng thì 15 phút sau máy khác tạo được |
| App báo bài học đã có PR | Mở link đó, không cần tạo nữa |

## 8. Bài học được dùng lại ra sao

Khi bắt đầu một việc mới, app tìm trong repo các bài học liên quan tới yêu cầu và các file của việc đó, rồi đưa cho AI đọc. Bạn không phải làm gì thêm.

- Project phải đang bật memory (**Projects** › tab **Memory**).
- App đọc bản đã gộp vào nhánh chung, lấy về gần nhất. PR còn mở thì chưa có tác dụng.
- Xem các bài học đang có ở màn **Memory**, tab **Mục trong kho**.
- Bài học cũ không còn đúng: ở phần **Xem trước**, mục **Ghi thế nào**, chọn cập nhật, thay thế hoặc đánh dấu bỏ mục đã có.

## 9. Ghi nhớ bị xoá khi nào

| Ghi nhớ | Giữ tới khi |
|---|---|
| Trên máy, chưa chọn | Còn mãi, tới khi bạn chọn hoặc bấm **Bỏ** |
| Trên máy, đã bấm **Bỏ** | 30 ngày. Trong lúc đó bấm **Lấy lại** được |
| Trên trạm, sprint đã đóng mà không được chọn | 30 ngày từ lúc đóng sprint |
| Đã thành bài học | Còn trong danh sách. Nội dung nằm trong repo |

Bản sao lưu của trạm còn giữ ghi nhớ cũ cho tới khi bị thay bằng bản mới.

<!--
Người sửa sau: chữ đậm chép từ apps/ui/src/locales/vi (f02, f12, f15, f17) và `label` trong workflows/implement.yaml. Đặc tả: F15 R34–R41, F17 R50–R52.

CẦN SOÁT LẠI khi các màn vào `int` (chữ trên nút, chỗ đặt nút), rồi bỏ khối "Trang này viết trước…" ở đầu trang:
- Mục 1, 2: công tắc "Ghi nhớ tạm sau khi xong" (T-15-41, #1279).
- Mục 2, 3, 5, 7, 9: tab "Ghi nhớ tạm", "Chọn bài học", "Tạo PR" (T-15-39, #1278); câu về chữ ký và hook ở màn xem trước, và nút thêm ghi nhớ ở màn Memory (T-15-43, chưa có PR).
- Mục 4, phần trong sprint: "Ghi nhớ (n)", "Muốn giữ", "Thêm ghi nhớ" (T-17-101, #1276).
- Mục 5, câu cuối (ghi nhớ đã lên trạm không chọn ở màn Memory): engine ở #1280, câu trên màn ở #1286.
- Mục 7, dòng "Chưa đẩy được branch…": màn có hiện lại lần tạo PR còn dở (`memory.lessons.unfinished`, #1280) thì bỏ chữ "trước khi rời màn này".
- Mục 4, phần đóng sprint, và hai dòng cuối bảng mục 7: màn ba phần, "Tạo PR bài học" (T-17-102, chưa có PR, chép từ ảnh mẫu đã duyệt); engine ở T-17-103, #1280.
- Mục 6: "Nhờ AI gom nhóm", "Nhận", "Bỏ qua" (T-15-44, chưa có PR, chép từ bảng chữ đã gửi duyệt).
-->
