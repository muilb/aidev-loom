# Nhờ AI review một PR đang mở

PR (pull request) là đề nghị gộp phần code đã sửa vào nhánh chung. App cho AI đọc một PR đang mở và nêu nhận xét; bạn chọn nhận xét nào thì app mới đăng nhận xét đó lên PR. AI không sửa code và không tự đăng gì. Chữ **đậm** là chữ trên màn hình của app.

**Cần có:** project có remote ở GitHub, và máy bạn đã cài công cụ `gh` rồi đăng nhập GitHub. **Hiện chỉ dùng được Claude** cho việc này; session khác vẫn dùng Codex như thường.

## 1. Chọn PR

1. Bấm **Session mới**, chọn project.
2. Ở mục **Bắt đầu từ**, chọn **Một PR đang mở**, rồi bấm vào PR trong danh sách. Ô tìm nhận số, tiêu đề, tên người viết hoặc link PR. Chọn nhầm thì bấm **Chọn PR khác**.
3. Xem lại mục **Workflow**. Lần đầu app chọn sẵn **Review một PR**, các lần sau chọn workflow bạn dùng với PR gần nhất.
4. Ô **Yêu cầu** đã điền sẵn "Review PR #…". Muốn AI chú ý điều gì thì viết thêm vào đó.
5. Xem mục **Nội dung từ PR**: mô tả PR và các góp ý đã có, sẽ gửi cho AI cùng phần code thay đổi. Bỏ đánh dấu mục nào thì AI không nhận mục đó.
6. Bấm **Bắt đầu**.

App báo **Máy này chưa có GitHub CLI (gh).** hoặc **gh chưa đăng nhập GitHub.** thì cài, hoặc chạy `gh auth login`, rồi bấm **Đọc lại**.

Không thấy PR trong danh sách thì gõ số hoặc dán link, rồi bấm nút **Đọc …** hiện ra bên dưới. PR phải còn mở và thuộc đúng repo của project.

| Bạn thấy | Nghĩa là | Làm gì |
|---|---|---|
| Workflow bị khoá, ghi **Không dùng được với PR: …** | Workflow đó sửa file, tạo commit, tạo PR…, mà session từ PR chỉ được đọc | Chọn workflow khác |
| **PR từ bản fork không dùng được workflow có bước kiểm tra.** hoặc **PR này nhắm vào branch khác…** | App không chạy code của PR loại này | Chọn workflow chỉ đọc, như **Review một PR** |
| **Workflow này sẽ chạy code của PR này trên máy này.** | Workflow có bước kiểm tra, tức là chạy code người khác viết | Xem các file app nêu, nhất là file ghi **Cần xem kỹ**, rồi mới đánh dấu **Tôi đồng ý chạy code của PR này** |
| **PR vừa có commit mới nên chưa tạo session…** | PR đổi trong lúc bạn đang chọn | Xem lại bản mới rồi bấm **Bắt đầu** |
| **Có ký tự ẩn** ở một mục | Mục đó có chữ mắt thường không thấy, nên app không chọn sẵn | Chỉ chọn nếu bạn tin người viết |

## 2. Đọc kết quả

Chạy xong, bạn xem nhận xét ở tab **Kiểm tra**, theo từng file và dòng.

- **AI không có nhận xét nào** không có nghĩa là PR đã được duyệt. Bạn vẫn cần tự xem.
- **Phần thay đổi quá dài nên AI có thể chưa xem hết … file.** App nêu tên các file đó; bạn tự xem chúng.
- **PR có commit mới mà AI chưa xem.** Bấm **Chạy lại** để review bản mới. App chỉ hỏi GitHub lúc bạn mở màn hình; muốn hỏi lại thì bấm **Đọc lại**.
- Không đồng ý với nhận xét nào thì không chọn nó lúc đăng (mục 3).

Muốn tự dán đi chỗ khác thì bấm **Sao chép Markdown**. Bản chép có mọi nhận xét, nên xoá bớt chỗ bạn không đồng ý trước khi gửi.

## 3. Đăng nhận xét lên PR

1. Khi session đã kết thúc và có nhận xét, bấm **Đăng lên PR**.
2. Chọn nhận xét muốn đăng, sửa chữ nếu cần. Nhận xét chỉ để biết thêm (mức **thông tin**), đã bỏ qua hoặc đã đăng rồi thì không được chọn sẵn.
3. Đọc phần **Sẽ đăng đúng như sau**. Mọi người xem được PR đều đọc được phần này.
4. Bấm **Đăng … nhận xét**.

Nhận xét đứng tên tài khoản GitHub của bạn và ghi rõ là AI review. App chỉ đăng dạng bình luận, **không bao giờ** duyệt PR hay yêu cầu sửa thay bạn.

| Bạn thấy | Làm gì |
|---|---|
| **Nằm ở phần chung vì …** | Không cần làm gì. GitHub chỉ cho gắn vào dòng mà PR có đổi, nên nhận xét này nằm ở phần đầu, kèm tên file và số dòng |
| **Vẫn đăng, dù PR có … commit mới AI chưa xem** | Nhận xét có thể đã cũ. Đánh dấu nếu vẫn muốn đăng, hoặc **Chạy lại** để review bản mới |
| **Chưa biết GitHub đã nhận hay chưa…** | Đợi khoảng một phút rồi bấm **Kiểm tra lại**. App tìm trên PR trước, không thấy mới đăng, nên không bị đăng hai lần |
| **GitHub từ chối nên chưa đăng gì…** | Đọc lý do GitHub báo. Vẫn dùng được **Sao chép Markdown** để tự dán |

## 4. Nhờ từ thẻ trên bảng việc

Thẻ ở cột **Chờ review** và đã có link PR thì có nút **Nhờ AI review**. Ai trong nhóm cũng bấm được, kể cả người phụ trách thẻ.

- App mở **Session mới**, chọn sẵn PR đó và gửi kèm thẻ cùng bình luận trên thẻ, để AI đối chiếu PR với điều kiện xong.
- Việc review **không đổi gì trên thẻ**. Xem xong, bạn vẫn tự bấm **Xác nhận xong** hoặc **Cần sửa**.
- App báo **Chưa đọc được thẻ từ trạm**: bấm **Đọc lại**.
- App báo **Thẻ không còn "Chờ review" với PR này**, hoặc đọc lại vẫn không được: bấm **Chỉ dùng PR, bỏ nội dung thẻ** để vẫn review PR mà không đối chiếu với thẻ.

## 5. Đổi tiêu chí review

Vào **Workflows**, mở **Review một PR**, bấm **Nhân bản** rồi sửa bản sao: đổi tiêu chí, đổi vai trò hay thêm bước đều được, không cần sửa app. Cách sửa: [Nhờ AI soạn workflow](huong-dan-soan-workflow.md).

<!-- Người sửa sau: chữ đậm chép từ apps/ui/src/locales/vi (f01, f02, f03, f10, later/f10, f17) và `title` của workflows/review-pr.yaml. Đặc tả: F10 R17–R23, F17 R21b. -->
