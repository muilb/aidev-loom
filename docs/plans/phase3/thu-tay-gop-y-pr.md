# Thử tay sửa theo góp ý trên PR (F10, T-10-42)

Thử với `gh` thật và repo thử trên GitHub. Phần tự động đã chạy với `gh` giả; bản này chỉ thử những gì `gh` giả không cho biết.

| Cần | |
|---|---|
| Máy | Một máy Windows có repo này, đã cài `gh` |
| Tài khoản | GitHub và Claude của **Owner**. Một tài khoản GitHub thứ hai thì thử thêm được phần D |
| Repo thử | Repo riêng tư `aidev-thu` đã tạo ở [phần B của F17](thu-tay-f17.md#phần-b). Xoá rồi thì làm lại bước B1 tới B3 ở đó |
| Bản app | Gói từ nhánh có đủ T-10-34 … T-10-45. Ghi commit vào bảng kết quả |
| Chi phí | Bốn session Claude ngắn, token thật |

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt.

**Agent không** tự tạo repo, đăng nhập, bấm giao hay bấm duyệt thay Owner. Bước không đúng thì dừng ở đó và ghi lại như mục "Khi một bước không đúng" của [bản thử F17](thu-tay-f17.md).

**Không ghi và không commit:** tên thật, tên máy, đường dẫn riêng, link của repo riêng tư, khoá, ảnh màn hình, log.

## A. Có một PR và ba góp ý

1. Mở **PowerShell** (bấm nút Start, gõ `PowerShell`), chạy `gh auth status`.
   → Báo đã đăng nhập. Chưa thì Owner tự chạy `gh auth login`.
2. Mở app, chọn project `aidev-thu`, tạo **Session mới** với yêu cầu: `Thêm hàm chia(a, b) vào gia.js và test cho hàm đó`. Duyệt tới khi session xong.
   → Đầu trang session có link PR. Mở link được trên trình duyệt.
3. Trên GitHub, mở PR đó và sửa mô tả: thêm dòng `Ghi chú trên` vào đầu và dòng `Ghi chú dưới` vào cuối. Lưu.
4. Vẫn trên GitHub, viết ba góp ý:
   - một bình luận chung: tab **Conversation**, ô ở cuối trang, ghi `Chia cho 0 thì báo lỗi rõ ràng.`, bấm **Comment**.
   - một góp ý ở đúng dòng khai báo hàm `chia`: tab **Files changed**, đưa chuột tới dòng đó, bấm dấu **+** cạnh số dòng, ghi `Đặt tên tham số là soBiChia và soChia.`, bấm **Add single comment**.
   - một góp ý ở dòng khác, làm như trên, rồi bấm **Resolve conversation** ở góp ý đó.
5. Trong app, ở trang session, bấm **Xem góp ý**, rồi **Đọc lại**.
   → Thấy cả ba góp ý. Góp ý theo dòng có đúng tên file và số dòng. Góp ý thứ ba có nhãn **Đã đánh dấu xong** và không được chọn sẵn.

## B. Sửa tiếp trong cùng PR

6. Chọn bình luận chung và góp ý theo dòng. Đọc phần **Agent sẽ nhận**.
   → Có yêu cầu ban đầu và đúng chữ của hai góp ý, đánh mã `G1`, `G2`. Không có góp ý thứ ba.
7. **Nơi sửa** để **Sửa tiếp trong PR này**. Bấm **Giao sửa**. Trong lúc chạy, mở lại trang session cũ.
   → Có session mới. Trang session cũ ghi **Đang sửa theo góp ý**.
8. Chờ xong, xem PR trên GitHub.
   → Vẫn là PR cũ, có thêm commit, không có PR thứ hai. App không viết bình luận nào và không đánh dấu xong góp ý nào.
9. Xem mô tả PR.
   → `Ghi chú trên` và `Ghi chú dưới` còn nguyên. Phần "Nguồn gốc (aidev)" chỉ có một, ghi mã của commit mới nhất.

## C. Người khác đẩy thêm commit

10. Trên GitHub, mở tab **Files changed** của PR, bấm dấu **+** cạnh số dòng của một câu báo lỗi trong `gia.js`, bấm nút **Add a suggestion** trong ô góp ý rồi sửa chữ trong khối vừa hiện ra. Bấm **Add single comment**, rồi **Commit suggestion** ở góp ý đó.
    → PR có thêm một commit do bạn viết trên web.
11. Trong app, mở session vừa đẩy, bấm **Xem góp ý**, **Đọc lại**.
    → Hiện **1 commit không do app đẩy**, tên người viết, file `gia.js`, và câu **Bước kiểm tra sẽ chạy cả code này trên máy bạn.** Hai góp ý của bước 6 có nhãn **Đã giao** và không được chọn sẵn.
12. **Để màn chọn đang mở.** Trên GitHub, sửa chữ của bình luận chung. Quay lại app, chọn bình luận đó và bấm **Giao sửa**.
    → App không giao, ghi **Góp ý hoặc commit của PR vừa đổi nên chưa giao. Xem lại rồi giao.** Không có session mới.
13. Xem lại rồi **Giao sửa**, **Sửa tiếp trong PR này**. Chờ xong, xem danh sách commit trên GitHub.
    → Commit ở bước 10 còn nguyên, commit mới nằm sau nó.
14. Trên GitHub, tạo file `.aidev/ghi-chu.md` ở **nhánh của PR**, nội dung bất kỳ. Trong app, **Đọc lại**.
    → **Sửa tiếp trong PR này** bị khoá, có lý do nhắc tới `.aidev/`. **Mở PR mới** vẫn chọn được. Không cần giao; xoá file đó trên GitHub.

## D. Cần tài khoản GitHub thứ hai (không có thì bỏ qua)

15. Owner mời tài khoản thứ hai vào repo thử. Tài khoản đó mở PR, chọn **Request changes** và viết một câu. Trong app, **Đọc lại**.
    → Góp ý có nhãn **Yêu cầu sửa**. Trang session ghi **1 người yêu cầu sửa**.
16. Tài khoản đó chọn **Approve**. Trong app, **Đọc lại**.
    → Người đó chỉ còn được đếm là đã duyệt.

## E. Mất mạng và PR đóng

17. Tắt mạng. Mở màn chọn góp ý, bấm **Đọc lại**.
    → Danh sách cũ vẫn hiện, có giờ đọc lần cuối và **Không kết nối được tới GitHub.** Không giao được. Bật mạng lại.
18. Mở sẵn PR trên trình duyệt ở tab **Conversation**. Viết thêm một bình luận mới, ví dụ `Thêm ghi chú cho hàm chia.`, vì các góp ý cũ đã giao hết. Trong app, **Đọc lại**, chọn bình luận đó, **Giao sửa** với **Sửa tiếp trong PR này**. Trong khoảng 30 giây đầu, quay sang trình duyệt bấm **Close pull request** ở cuối trang. Session ngắn, chậm tay thì nó kịp đẩy xong; khi đó mở lại PR (**Reopen pull request**) và làm lại bước này.
    → Session dừng ở bước tạo PR, ghi **PR không còn mở.** Trên GitHub không có commit mới. Thư mục làm việc của session vẫn còn phần đã sửa.

**Hai bước sau cần bản app có thêm #987 và #994.** Không thấy nút thì ghi "chưa có" và bỏ qua.

19. Ở session vừa dừng, xem khung **Chưa đẩy phần sửa lên PR**. Đóng hẳn app, mở lại, vào lại session đó. Khung vẫn còn thì bấm **Mở PR mới**.
    → Khung ghi **PR đã đóng hoặc đã gộp.** Bấm xong thì khung mất, session chạy tiếp và tạo một PR khác. PR cũ vẫn đóng, không có thêm commit.
20. Mở session đã xong ở bước 8, bấm **Sao chép tóm tắt**, dán vào Notepad.
    → Có phần trả lời của agent cho từng góp ý và mã commit. Trên GitHub không có bình luận nào mới.

## F. Dọn

21. Không dùng repo thử nữa: Owner xoá repo trên GitHub.
    Còn dùng thì trên GitHub: đóng các PR thử, xoá nhánh của chúng (nút **Delete branch** ở cuối mỗi PR), và gỡ tài khoản thứ hai ở **Settings › Collaborators** nếu đã làm phần D.
22. Hôm sau, vì app chỉ dọn session đã kết thúc quá một ngày: vào **Projects** › `aidev-thu` › **Repo lớn** › **Dọn dẹp**, đặt **Session đã kết thúc quá (ngày)** là `1`, bấm **Dọn worktree…** và chọn các session đã thử. App giữ lại thư mục còn thay đổi chưa commit; còn thư mục nào thì ghi lại, không tự xoá tay. Xong thì gỡ project khỏi app.

## Kết quả

| | |
|---|---|
| Ngày thử, commit của app | |
| Bản Windows, bản `gh` (`gh --version`) | |
| Lần đọc PR đầu tiên mất bao lâu (bước 5) | |

| Bước | Đạt? | Ghi lại |
|---|---|---|
| 1 – 5 | | |
| 6 – 9 | | |
| 10 – 14 | | |
| 15 – 16 | | |
| 17 – 18 | | |
| 19 – 20 | | |

Đạt cả A, B, C và E thì thêm một dòng cho mỗi tiêu chí đã thử vào [bảng thử tay](../../v2/manual-tests.md).

| Bước | Tiêu chí |
|---|---|
| 5, 15, 16 | AC-10-33 |
| 6, 14 | AC-10-38, AC-10-44 (một phần) |
| 8, 9 | AC-10-29, AC-10-32 |
| 10 – 13 | AC-10-40, AC-10-41, AC-10-43 |
| 17, 18, 19 | AC-10-37, AC-10-30 |
| 20 | AC-10-42 |

---

# Hướng dẫn ngắn cho người dùng

- **Ai chọn góp ý:** bạn chọn, app không tự giao. Đọc phần **Agent sẽ nhận** trước khi bấm **Giao sửa**; đó là đúng chữ agent nhận.
- **Trả lời người review:** app không viết gì lên PR và không đánh dấu xong. Bạn tự trả lời sau khi xem lại.
- **Có commit của người khác:** app liệt kê file họ đổi. Bước kiểm tra chạy cả code đó trên máy bạn, nên xem các file ở mục **Cần xem kỹ** trước.
- **Sửa mô tả PR:** cứ viết ngoài phần của app. Tránh lưu mô tả đúng lúc app vừa đẩy xong, vì hai bên cùng ghi thì bản của bạn có thể mất.
- **Session dừng vì git đang bị khoá** (thông báo có tên file `.lock`): đóng chương trình khác đang dùng repo đó, như Visual Studio, GitHub Desktop hay một lệnh git đang chạy, rồi chạy lại. App không tự xoá file này. Chỉ tự tay xoá khi chắc chắn không còn chương trình git nào chạy.
