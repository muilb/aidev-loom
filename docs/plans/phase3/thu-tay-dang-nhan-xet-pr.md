# Thử tay đăng nhận xét của AI lên PR (F10 R21 – R24, T-10-66)

Nối tiếp [thử tay bắt đầu session từ một PR](thu-tay-bat-dau-tu-pr.md): bài đó dừng ở chỗ AI review xong, bài này đi tiếp cả vòng **review → đăng → người viết đọc → giao sửa → đăng lần hai**. Phần tự động đã chạy với `gh` giả; bản này chỉ thử những gì `gh` giả không cho biết.

> **Chưa chạy lần nào. Chỉ chạy khi Owner cho phép**, vì bài này đăng thật lên GitHub.

| Cần | |
|---|---|
| Máy | Một máy Windows đã cài `gh` và `git` |
| Tài khoản | GitHub và Claude của **Owner**. Một tài khoản là đủ: Owner vừa là người viết PR, vừa là người review |
| Repo | **Chỉ dùng repo thử riêng tư `aidev-thu`** của [phần B, F17](thu-tay-f17.md#phần-b). Xoá rồi thì làm lại bước B1 tới B3 ở đó. Không dùng `aidev-loom` hay repo của công việc |
| Bản app | Gói từ `int/p3-board` có #1227 trở đi. Ghi commit vào bảng kết quả |
| Đã làm trước | Phần A của bài trước đạt, tức là app đọc được PR |

**Dấu ở đầu bước**

| Dấu | Nghĩa |
|---|---|
| 📤 | **Ghi thật lên GitHub**, trong `aidev-thu`. Owner tự bấm |
| 💲 | Tốn lượt Claude. Tổng cộng ba session ngắn: bước 2, 5 và 15 |

**Bản review đã đăng thì không xoá được** trên GitHub; chỉ sửa được chữ và xoá được từng bình luận theo dòng. Đó là lý do chỉ thử ở repo này.

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt.

**Agent không** tự tạo repo, đăng nhập, bấm Đăng, bấm giao hay bấm duyệt thay Owner. Bước không đúng thì dừng ở đó và ghi lại như mục "Khi một bước không đúng" của [bản thử F17](thu-tay-f17.md).

**Không ghi và không commit:** tên thật, tên tài khoản, tên máy, đường dẫn riêng, link của repo riêng tư, khoá, ảnh màn hình, log.

## A. Có một PR do app tạo, và một lần review

1. Mở **PowerShell**, vào thư mục `aidev-thu` trên máy, chạy `gh auth status`.
   → Báo đã đăng nhập. Chưa thì Owner tự chạy `gh auth login`.

   Chạy tiếp lệnh này để chắc là đúng repo thử:

   ```powershell
   gh repo view --json nameWithOwner,isPrivate
   ```

   → Tên repo kết thúc bằng `/aidev-thu`, và có `"isPrivate":true`. **Khác thì dừng, không làm tiếp bước nào.** Để yên cửa sổ này, các bước sau dùng lại.
2. 💲📤 Trong app, chọn project `aidev-thu`, tạo **Session mới** với workflow **Thực hiện một thay đổi**, yêu cầu: `Thêm hàm hieu(a, b) vào gia.js, trả về a trừ b, và test cho hàm đó`. Duyệt tới khi session xong.
   → Đầu trang session có link PR. Bài này gọi nó là **session viết**. Ghi lại số PR.
3. Trên trang PR, xem mục **Files changed**.
   → PR sửa `gia.js` và `test.js`, không sửa `.aidev/checks.yaml`. Có sửa file đó thì làm lại bước 2, vì bước 5 cần một file PR không đụng tới.
4. Xem PR đang có bao nhiêu bản review, thay `SO` bằng số PR:

   ```powershell
   gh api "repos/{owner}/{repo}/pulls/SO/reviews" --jq 'length'
   ```

   → `0`. Từ đây gọi lệnh này là **lệnh đếm**.
5. 💲 Trong app, bấm **Session mới**, ở **Bắt đầu từ** chọn **Một PR đang mở**, chọn PR đó và workflow **Review một PR**. Thay ô **Yêu cầu** bằng khối dưới rồi bấm **Bắt đầu**:

   ```text
   Đây là một lần thử màn hình. Hãy nêu đúng bốn nhận xét sau, không thêm và không bớt:
   1. Mức major, file gia.js, ở dòng khai báo hàm hieu: nên kiểm tra a và b là số.
   2. Mức minor, file test.js, ở một dòng test mới của hàm hieu: nên thử thêm số âm.
   3. Mức minor, file .aidev/checks.yaml, dòng 1: nên có thêm một check khác.
   4. Mức info, file gia.js, ở dòng khai báo hàm hieu: có thể ghi chú thích cho hàm.
   ```

   → Session xong, bằng Claude. Bài này gọi nó là **session review**. Tab **Kiểm tra** có bốn nhận xét, và có nút **Đăng lên PR**.

   AI không theo đúng bốn mục thì vẫn đi tiếp nếu có ít nhất một nhận xét ở dòng PR đổi và hai nhận xét khác. Ghi lại thiếu mục nào; bước nào cần mục đó thì ghi "chưa thử".
6. Chạy lệnh đếm.
   → Vẫn là `0`. AI review xong không tự đăng gì.

## B. Chọn, sửa và xem trước, chưa đăng

7. Ở session review, bấm **Đăng lên PR**.
   → Mục 1, 2, 3 được chọn sẵn, mục 4 (mức **thông tin**) thì không. Mục 3 ghi **Nằm ở phần chung vì PR không đổi dòng này.** Dưới **Sẽ đăng đúng như sau** có tên tài khoản GitHub của bạn và câu **Không tính là duyệt hay yêu cầu sửa.**
8. Bỏ chọn mục 2. Ở chữ của mục 1, thêm vào cuối một dòng, thay `TEN` bằng **tên tài khoản của chính bạn**:

   ```text
   Nhờ @TEN xem. Đề xuất viết ở C:\Users\TEN\ghi-chu.txt
   ```

   Ở ô **Lời của bạn ở đầu phần chung**, ghi `Lần thử thứ nhất.`
   → Phần xem trước đổi theo ngay. `@TEN` nằm trong dấu mã và có một ký tự ẩn sau `@`, màn hình hiện ký tự đó thành mã; đường dẫn rút thành `~\ghi-chu.txt`. Phần chung mở đầu bằng "AI review qua aidev", có lời của bạn, rồi tới mục 3 kèm `.aidev/checks.yaml:1`. Mục 1 nằm ở **Ở dòng**.
9. Xoá hết chữ của mục 3.
   → Báo nhận xét đó đang trống, không bấm Đăng được. Gõ lại chữ bất kỳ thì bấm được.
10. **Tắt mạng**, bấm **Đăng 2 nhận xét**.
    → **Không đọc được PR nên chưa đăng gì.** Chữ đã sửa và các mục đã chọn còn nguyên. Bật mạng lại, chạy lệnh đếm: vẫn `0`.

## C. Đăng thật, rồi so từng chữ

11. 📤 Làm đúng thứ tự này:
    - Mạng chạy lại rồi thì bấm **Đọc lại**. Phần **Sẽ đăng đúng như sau** ẩn đi sau bước 10 nay hiện lại.
    - Xem lại lần cuối, rồi sao chép toàn bộ phần đó vào Notepad. Từ đây không bấm **Đọc lại** nữa, vì mỗi lần đọc lại thì dòng mã ở cuối đổi.
    - Bấm **Đăng 2 nhận xét**.

    → **Đã đăng 2 nhận xét lên PR.** kèm link. Ghi lại phải chờ bao lâu. Lệnh đếm ra `1`.
12. Mở link đó, so với Notepad.
    → Đúng **một** bản review. Mục 1 gắn ở đúng dòng khai báo hàm `hieu`, mục 3 nằm ở phần chung. Chữ giống bản xem trước. Cách hiện thì khác, không phải lỗi: bản xem trước để nguyên dấu Markdown như `**major**`, trang PR hiện chữ đậm và ô mã; ký tự ẩn và dòng mã ở cuối thì trang không hiện. `@TEN` **không** thành link tới tài khoản. PR không có dấu duyệt hay yêu cầu sửa.
13. Chạy hai lệnh:

    ```powershell
    gh api "repos/{owner}/{repo}/pulls/SO/reviews" --jq '.[] | [.state, .commit_id[0:7]] | @tsv'
    ```

    ```powershell
    gh api "repos/{owner}/{repo}/pulls/SO/comments" --jq '.[] | [.path, .line, .body] | @tsv'
    ```

    → Lệnh đầu: một dòng, `COMMENTED`, đúng mã commit ghi ở dòng "PR #…, xem ở commit …" của session review. Lệnh sau: một dòng, `gia.js`.

## D. Người viết đọc và giao sửa

14. 📤 Trên trang PR, tab **Conversation**, tự viết một bình luận: `Nhớ kiểm cả số thập phân.`, bấm **Comment**. Trong app, mở **session viết**, bấm **Xem góp ý**, rồi **Đọc lại**.
    → Hai góp ý từ lần đăng ở bước 11 có nhãn **AI** và **không** được chọn sẵn. Bình luận bạn vừa tự viết không có nhãn đó và được chọn sẵn. Không thấy dòng mã `aidev-review` ở đâu.
15. 💲📤 Bỏ chọn bình luận của bạn. Chọn góp ý AI ở `gia.js`, đọc **Agent sẽ nhận**, để **Sửa tiếp trong PR này** rồi bấm **Giao sửa**. Duyệt tới khi session đó xong.
    → **Agent sẽ nhận** có đúng chữ của góp ý đã chọn, không có dòng mã. PR có thêm commit, vẫn là PR cũ. Lệnh đếm vẫn ra `1`: app không trả lời và không đánh dấu xong góp ý nào.

## E. Đăng lần hai: PR có commit mới, và app tắt giữa chừng

16. Mở lại **session review**, bấm **Đăng lên PR**.
    → Có **Lần đăng gần nhất:** kèm link. Mục 1 và 3 có nhãn **Đã đăng** và không được chọn sẵn; mục 2 được chọn sẵn. Có ô **Vẫn đăng, dù PR có … commit mới AI chưa xem**, đúng số commit; chưa đánh dấu thì không bấm Đăng được.
17. Chỉ để mục 2. Ghi `Lần thử thứ hai.` vào ô lời của bạn. Đánh dấu ô đồng ý, **chưa bấm Đăng**.

    Bước sau tắt ngang app, nên đóng hết các cửa sổ aidev khác và chờ các session khác xong trước.
18. 📤 Ở PowerShell, chạy lệnh dưới, rồi quay ngay sang app và bấm **Đăng 1 nhận xét** sau khoảng 6 giây, sao cho app bị tắt lúc đang ghi **Đang đăng…**

    ```powershell
    Start-Sleep 7; Stop-Process -Name aidev -Force
    ```

    Mở lại app, mở session review, bấm **Đăng lên PR**. Có một trong ba cảnh, cảnh nào cũng được, ghi lại là cảnh nào:

    | Bạn thấy | Làm gì |
    |---|---|
    | Mục 2 có nhãn **Đã đăng** | GitHub nhận xong trước khi app tắt. Không làm gì thêm |
    | **Chưa chắc lần đăng trước đã lên PR…** | Chọn lại mục 2 nếu chưa chọn, bấm **Kiểm tra lại**. App báo **Chưa biết GitHub đã nhận hay chưa…** thì đợi một phút rồi bấm lần nữa |
    | Như chưa từng bấm Đăng | App tắt trước khi gửi. Đánh dấu ô đồng ý rồi bấm **Đăng 1 nhận xét** |

    Kiểm tra lại xong, app có thể báo **Lần đăng trước đã lên PR…**, hoặc hỏi lại về commit mới rồi mới cho đăng.

    → Lệnh đếm ra đúng `2`, **không bao giờ là `3`**. Đây là điều quan trọng nhất của bước này.
19. Mở trang PR, xem bản review thứ hai.
    → Có nhận xét của mục 2 ở `test.js`. GitHub có thể ghi **Outdated** vì nhận xét gắn vào commit đã review, không phải commit mới nhất. Ghi lại nó hiện thế nào. Lời `Lần thử thứ hai.` có thể không có nếu rơi vào cảnh thứ hai hay thứ ba, vì app không giữ chữ đang gõ khi bị tắt.

## F. PR đã đóng

20. 📤 Trên GitHub, bấm **Close pull request**. Trong app, ở session review, bấm **Đăng lên PR** (đang mở thì bấm **Đọc lại**).
    → **PR đã đóng hoặc đã gộp nên không đăng được.** Nút Đăng khoá. Đóng hộp, ở tab **Kiểm tra** bấm **Sao chép Markdown** rồi dán vào Notepad: vẫn có đủ các nhận xét.

## G. Dọn

21. 📤 Trên trang PR vừa đóng, bấm **Delete branch**. Các bản review vẫn còn trong PR đã đóng; muốn mất hẳn thì Owner xoá cả repo `aidev-thu` khi không dùng nữa.
22. Xoá phần đã dán trong Notepad, không lưu.
23. Hôm sau, dọn các session đã thử như bước 22 của [bài sửa theo góp ý](thu-tay-gop-y-pr.md#f-dọn), vì app chỉ dọn session đã kết thúc quá một ngày.

## Không thử ở đây

- Trên 50 nhận xét, nhận xét trên 4 000 ký tự, cả lần đăng trên 60 000 ký tự: đã có test tự động.
- Che khoá trong chữ sẽ đăng: đã có test tự động. Đừng dán khoá thật vào để thử.
- GitHub từ chối vì tài khoản không có quyền: cần tài khoản thứ hai. Có dịp thì thử, app phải giữ nguyên chữ đã sửa.
- PR từ bản fork và PR đã bị đẩy đè lịch sử.

## Kết quả

| | |
|---|---|
| Ngày thử, commit của app | |
| Bản Windows, bản `gh` (`gh --version`) | |
| Đăng mất bao lâu (bước 11) | |
| Bước 18 rơi vào cảnh nào | |

| Bước | Đạt? | Ghi lại |
|---|---|---|
| 1 – 6 💲📤 | | |
| 7 – 10 | | |
| 11 – 13 📤 | | |
| 14 – 15 💲📤 | | |
| 16 – 19 📤 | | |
| 20 📤 | | |
| 21 📤 | | |

Đạt thì thêm một dòng cho mỗi tiêu chí đã thử vào [bảng thử tay](../../v2/manual-tests.md), và sửa dòng T-10-66 ở [việc còn lại](viec-con-lai.md).

| Bước | Tiêu chí |
|---|---|
| 6, 11, 12 | AC-10-56 (một phần) |
| 11 – 13 | AC-10-57 |
| 16, 18 | AC-10-58 (một phần) |
| 16, 20 | AC-10-59 (một phần) |
| 9 | AC-10-60 (một phần) |
| 14, 15 | AC-10-61 |
| 8, 12 | AC-10-62 (một phần) |
