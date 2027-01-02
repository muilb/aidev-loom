# Thử tay bắt đầu session từ một PR (F10 R17 – R20, T-10-62)

Thử với `gh` thật, PR thật và Claude thật. Phần tự động đã chạy với `gh` giả; bản này chỉ thử những gì `gh` giả không cho biết.

| Cần | |
|---|---|
| Máy | Một máy Windows đã cài `gh` và `git` |
| Tài khoản | GitHub và Claude của **Owner** |
| Repo | Phần A, B: một bản clone riêng của `aidev-loom`, chỉ để đọc. Phần C: repo thử riêng tư `aidev-thu` của [phần B, F17](thu-tay-f17.md#phần-b) |
| Bản app | Gói có đủ T-10-56, 57, 58, 59, 61 (cả màn kết quả), 67, 69, 70. Ghi commit vào bảng kết quả |

**Bước tốn lượt Claude** có dấu 💲. Tổng cộng **hai session ngắn**: bước 11 và bước 20. Mọi bước khác không gọi Claude.

**App không đăng gì lên GitHub** ở phần này: không commit, không đẩy, không bình luận. Bước 13 kiểm đúng điều đó. Ở phần C, bạn tự viết vài thứ lên repo thử của mình.

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt.

**Agent không** tự tạo repo, đăng nhập, bấm Bắt đầu hay bấm đồng ý thay Owner. Bước không đúng thì dừng ở đó và ghi lại như mục "Khi một bước không đúng" của [bản thử F17](thu-tay-f17.md).

**Không ghi và không commit:** tên thật, tên máy, đường dẫn riêng, link của repo riêng tư, khoá, ảnh màn hình, log.

## Chuẩn bị

1. Mở **PowerShell** (bấm nút Start, gõ `PowerShell`), chạy `gh auth status`.
   → Báo đã đăng nhập. Chưa thì Owner tự chạy `gh auth login`.
2. Vẫn ở đó, chép repo về một chỗ riêng:

   ```powershell
   git clone https://github.com/muilb/aidev-loom.git "$env:TEMP\aidev-xem-pr"
   ```

3. Chọn hai PR đang mở ở `https://github.com/muilb/aidev-loom/pulls`:
   - **PR nhỏ:** không quá 5 file, có ít nhất một bình luận.
   - **PR lớn:** trên 100 file, dưới 1 000. Lệnh sau liệt kê các PR đang mở kèm số file:

   ```powershell
   gh pr list --repo muilb/aidev-loom --limit 100 --json number,changedFiles --jq '.[] | select(.changedFiles > 100 or .changedFiles < 6) | [.number, .changedFiles] | @tsv'
   ```

   Không có PR trên 100 file thì ghi "không có" và bỏ qua bước 9.
4. Ghi lại trạng thái của **PR nhỏ** trước khi thử, thay `SO` bằng số PR:

   ```powershell
   gh api repos/muilb/aidev-loom/pulls/SO --jq '[.head.sha, .commits, .comments, .review_comments] | @tsv'
   ```

5. Trong app: thêm project, chọn thư mục `aidev-xem-pr` trong thư mục tạm. Vào **Workflows**, chọn một workflow có sẵn, bấm **Nhân bản**, thay toàn bộ nội dung bằng khối dưới rồi **Lưu**.

   ```yaml
   schema: aidev/workflow@1
   id: thu-xem-pr
   title: Thử xem PR
   input: { request: required }
   workspace: worktree
   budget: { tokens: 500000 }
   steps:
     - id: review
       uses: review
       with:
         reviewers:
           - agent: [{ provider: codex, model: default }, { provider: claude, model: default }]
         threshold: { max_critical: 1000, max_major: 1000 }
   ```

   → Không có lỗi, lưu được. App nhắc có file prompt không còn dùng thì đồng ý bỏ. Đây cũng là phép thử "người dùng tự làm bằng yml" (AC-10-54).

## A. Chọn PR và xem trước, chưa tốn lượt Claude

6. Bấm **Session mới**, chọn project đó. Ở ô **Bắt đầu từ**, chọn **Một PR đang mở**.
   → Có danh sách PR đang mở, mới cập nhật trước, và dòng nói review PR hiện chỉ dùng Claude. Ghi lại phải chờ bao lâu.
7. Gõ số của **PR nhỏ** vào ô tìm rồi chọn nó. So với trang PR trên trình duyệt.
   → Đúng tiêu đề, người viết, mã commit cuối, số commit, số file. Ô **Yêu cầu** có sẵn "Review PR #…". Khối **Nội dung từ PR** có mô tả và đủ các bình luận, mỗi mục ghi đúng người viết.
8. Chọn workflow **Thử xem PR**, xem phần **Xem trước**.
   → Mục Codex ghi bị bỏ qua, kèm "chưa dùng được với PR đang mở". Agent được chọn là Claude. Workflow có bước sửa file, như **Thực hiện một thay đổi**, bị khoá kèm lý do.
9. Bấm **Chọn PR khác**, chọn **PR lớn**.
   → Đọc được, số file khớp với trang PR. Ghi lại phải chờ bao lâu.
10. Thử link sai: bấm **Chọn PR khác**, dán link một PR của repo khác, ví dụ `https://github.com/cli/cli/pull/1`, rồi bấm nút **Đọc https://…** hiện ra (hoặc Enter).
    → **Link không phải PR của repo này.** Nút **Bắt đầu** khoá.

## B. Chạy thật trên PR nhỏ

11. 💲 Bấm **Chọn PR khác** để bỏ link sai. Chọn lại **PR nhỏ** và workflow **Thử xem PR**. Bỏ chọn một bình luận ở **Nội dung từ PR**. Ghi lại vài chữ của bình luận đó rồi bấm **Bắt đầu**.
    → Session chạy tới khi xong, bằng Claude. Dưới dải bước có dòng "PR #…, xem ở commit …" đúng mã commit cuối, và **PR chưa có commit mới.** Lúc chạy xong, app giữ nguyên tab đang mở. Bấm tab **Kiểm tra**: thẻ reviewer ghi số nhận xét theo mức, ví dụ "1 lớn · 2 nhỏ", hoặc **AI không có nhận xét nào**; thẻ không ghi "đạt" hay "không đạt".
    → Có nhận xét thì bấm **Sao chép Markdown**, dán vào Notepad: mỗi nhận xét có mức, file, dòng, chữ. Nhận xét chung cho cả PR thì không có file và dòng. Chỉ dán ở Notepad, đừng dán lên GitHub.
12. Xem file đính kèm của session, tên `pull-request-SO.txt` (`SO` là số PR).
    → Chữ trong file trùng với phần đã xem ở hộp Session mới. Không có bình luận đã bỏ chọn.
13. Chạy lại lệnh ở bước 4, rồi hai lệnh sau. Đường dẫn của thư mục session lấy ở lệnh đầu:

    ```powershell
    git -C "$env:TEMP\aidev-xem-pr" worktree list
    ```

    ```powershell
    git -C "DUONG_DAN_THU_MUC_SESSION" status --short
    ```

    → Kết quả bước 4 **không đổi một chữ nào** (trừ khi có người vừa làm việc trên PR đó). Mã commit của thư mục session đúng là commit cuối của PR. Lệnh `status` không in gì.
14. Bấm chọn một session hoặc chat khác ở danh sách bên trái (chưa có thì tắt hẳn app rồi mở lại), rồi mở lại session vừa xong. Xem xong kết quả thì bấm **Chạy lại**, xem rồi đóng hộp, **không bấm Bắt đầu**.
    → Mở lại thì vào thẳng tab **Kiểm tra**. **Chạy lại** thì hộp Session mới mở ra với đúng PR đó và đọc lại nội dung, không có thêm file đính kèm của lần trước.

## C. Repo thử: chạy `check`, và PR đổi giữa chừng

Phần này cần quyền ghi vào `aidev-thu`. Không có thì ghi "chưa thử".

15. Trên trang GitHub của `aidev-thu`, xem nhánh `main` đã có file `.aidev/checks.yaml` chưa. Có rồi thì bỏ qua bước này, ghi lại **tên và lệnh** của một check trong file (repo dựng theo phần B của F17 có check `unit`, lệnh `node test.js`). Chưa có thì bấm **Add file › Create new file**, đặt tên `.aidev/checks.yaml`, dán khối dưới và lưu vào `main`:

    ```yaml
    schema: aidev/checks@1
    checks:
      phien-ban: { run: node --version, timeout: 60 }
    ```

16. Vẫn trên GitHub, mở một PR: thêm một dòng **chú thích** vào `gia.js` (chỉ chú thích, vì sửa phần tính toán có thể làm check trượt và không tới bước review) và sửa một dòng trong `package.json` (không có thì tạo file đó với nội dung `{ "private": true }`), chọn tạo nhánh mới và mở PR. Ở tab **Files changed**, viết một góp ý theo dòng ở `gia.js`. Bấm **Review changes**, chọn **Comment**, viết một câu rồi gửi.
17. Trong app, làm ba việc:
    - **Thêm project:** chưa có `aidev-thu` thì thêm, chọn thư mục clone của repo đó trên máy.
    - **Tin cậy lệnh:** mở project, bấm **Fetch lại**, rồi **Xem và tin cậy**. Đọc các lệnh, đánh dấu **Tôi đã đọc hết các lệnh trên**, bấm **Tin cậy project này**. Đã tin cậy trước khi làm bước 15 thì vẫn phải tin cậy lại, vì lệnh vừa đổi. Bỏ việc này thì nút **Bắt đầu** ở bước 19 vẫn khoá.
    - **Tạo workflow** như bước 5 với khối dưới. Tên check khác `phien-ban` thì sửa cho khớp.

    ```yaml
    schema: aidev/workflow@1
    id: thu-xem-pr-check
    title: Thử xem PR có kiểm tra
    input: { request: required }
    workspace: worktree
    budget: { tokens: 500000 }
    steps:
      - id: kiem-tra
        uses: check
        with: { checks: [phien-ban] }
      - id: review
        uses: review
        with:
          threshold: { max_critical: 1000, max_major: 1000 }
    ```

18. **Session mới**, chọn PR vừa mở và workflow **Thử xem PR có kiểm tra**.
    → **Nội dung từ PR** có góp ý theo dòng, đúng file và số dòng, và câu của review. App ghi **Workflow này sẽ chạy code của PR này trên máy này.** `package.json` đứng đầu danh sách và có nhãn **Cần xem kỹ**. Chưa đánh dấu đồng ý thì không bấm **Bắt đầu** được.
19. Đánh dấu đồng ý. **Để hộp đang mở**, sang GitHub sửa thêm dòng chú thích của `gia.js` ở nhánh của PR và lưu. Quay lại app, bấm **Bắt đầu**.
    → **PR vừa có commit mới nên chưa tạo session.** Hộp hiện mã commit mới, và phải đồng ý lại.
20. 💲 Xem lại, đánh dấu đồng ý, bấm **Bắt đầu**.
    → Bước kiểm tra chạy đúng lệnh của check đã chọn ở bước 15 và đạt, rồi tới bước review. Trên GitHub, PR không có thêm commit hay bình luận nào.
    → Session xong thì sang GitHub sửa thêm một dòng chú thích nữa ở nhánh của PR và lưu, quay lại app bấm **Đọc lại** ở dòng "PR #…". Dòng đó đổi thành **PR có commit mới mà AI chưa xem. Bấm Chạy lại để review.**, còn kết quả vẫn ghi mã commit cũ.
21. Bấm **Session mới**, chọn lại PR đó. Tắt mạng rồi bấm **Đọc lại**.
    → Báo không kết nối được, không bấm **Bắt đầu** được. Bật mạng, bấm **Đọc lại** thì dùng được tiếp.

## D. Dọn

22. Trong app: xoá hai workflow đã tạo, gỡ project `aidev-xem-pr`. Thư mục tạm để lại tới khi đã ghi xong kết quả, sau đó Owner tự xoá.
23. Đóng PR thử ở `aidev-thu`.

## Không thử ở đây

- PR từ bản fork, PR có submodule hoặc file LFS, PR trên 1 000 file: đã có test tự động với `gh` giả, chưa có PR thật để thử.
- Dòng "AI có thể chưa xem hết … file" khi phần thay đổi quá dài: đã có test tự động. Thử thật thì tốn nhiều token nên không làm ở đây.
- Đăng nhận xét lên PR: có [bài riêng](thu-tay-dang-nhan-xet-pr.md), làm sau bài này.
- Workflow có sẵn **Review một PR**: nay đã hiện trong app, được thử ở bước 5 của [bài đăng nhận xét](thu-tay-dang-nhan-xet-pr.md).

## Kết quả

| | |
|---|---|
| Ngày thử, commit của app | |
| Bản Windows, bản `gh` (`gh --version`) | |
| Đọc danh sách PR mất bao lâu (bước 6) | |
| Đọc PR trên 100 file mất bao lâu, bao nhiêu file (bước 9) | |

| Bước | Đạt? | Ghi lại |
|---|---|---|
| 1 – 5 | | |
| 6 – 10 | | |
| 11 – 14 💲 | | |
| 15 – 19 | | |
| 20 – 21 💲 | | |

Đạt thì thêm một dòng cho mỗi tiêu chí đã thử vào [bảng thử tay](../../v2/manual-tests.md).

| Bước | Tiêu chí |
|---|---|
| 11, 13 | AC-10-45 (một phần), AC-10-53 |
| 10 | AC-10-47 (một phần) |
| 19, 20 | AC-10-48 (một phần) |
| 7, 12, 18 | AC-10-49 |
| 8, 18, 19 | AC-10-52 (một phần) |
| 5, 11 | AC-10-54 (một phần) |
| 11 | AC-10-55 (một phần) |
| 8, 11 | AC-10-63 (một phần) |
