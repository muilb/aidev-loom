# Thử tay quay lại bản aidev trước (F16 R29, R32)

Thử [hướng dẫn quay lại bản cũ](../../huong-dan-quay-lai-ban-cu.md) trên Windows, với đúng hai bản app sẽ phát. Phần tự động đã thử việc chép và nâng; bài này thử những gì người dùng phải làm bằng tay.

> **Phần A và B đã chạy ngày 2027-01-02: đạt** (bảng ở cuối bài). Phần C chưa chạy. Không tốn token, không cần GitHub.

| Phần | Thử gì | Cách làm |
|---|---|---|
| A | Nâng lên, đưa bản chép về, mở lại bằng bản cũ | Hai bản app chạy thẳng từ thư mục, dữ liệu thử riêng |
| B | Ổ đĩa không ghi được bản chép | Như phần A |
| C | Làm đúng từng chữ của hướng dẫn, với file cài thật | Một tài khoản Windows mới |

| Cần | |
|---|---|
| Máy | Một máy Windows 10 hoặc 11, có Git, Node và pnpm của repo này |
| Bản cũ | `b3a9cedc`: `main` ngay trước #1323 (cấu trúc dữ liệu số 12). Đừng lấy `main` hiện nay |
| Bản mới | `main` từ `07491cff` (#1323) trở đi (cấu trúc số 21) |
| Phần C | Hai file cài `.exe` của hai commit đó, và quyền tạo một tài khoản Windows |

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt. Bước không đúng thì dừng ở đó và ghi lại như mục "Khi một bước không đúng" của [bản thử F17](thu-tay-f17.md).

**Giữ dữ liệu thật an toàn:** phần A và B chỉ dùng thư mục thử, phần C dùng tài khoản riêng. Không bước nào đụng tới dữ liệu aidev bạn đang dùng. Cửa sổ PowerShell chưa đặt `AIDEV_HOME` thì đừng mở app từ đó.

**Không ghi và không commit:** tên thật, tên máy, đường dẫn riêng, ảnh màn hình, log.

## A. Nâng lên rồi quay lại

A1. Mở PowerShell ở gốc repo. Chép hai bản mã nguồn ra hai thư mục, thay hai chỗ `<…>` bằng mã commit:

```powershell
$t = "$env:TEMP\aidev-quay-lai"
git worktree add --detach "$t\cu" <commit bản cũ>
git worktree add --detach "$t\moi" <commit bản mới>
```

A2. Đóng gói từng bản:

```powershell
foreach ($b in 'cu', 'moi') { Push-Location "$t\$b"; pnpm install --frozen-lockfile; pnpm --filter @aidev/desktop pack:dir; Pop-Location }
```

→ Có `aidev.exe` ở `apps\desktop\release\prod\win-unpacked` của cả hai thư mục.

A3. Tạo repo mẫu, có sẵn một workflow chỉ chạy một lệnh, không gọi AI. Bản cũ chưa có màn soạn workflow nên phải đặt sẵn file:

```powershell
git init -b main "$t\repo"
New-Item -ItemType Directory "$t\repo\.aidev\workflows" | Out-Null
Set-Content "$t\repo\.aidev\checks.yaml" @'
schema: aidev/checks@1
checks:
  ok: { run: "node --version", timeout: 60 }
'@
Set-Content "$t\repo\.aidev\workflows\chi-kiem-tra.yaml" @'
schema: aidev/workflow@1
id: chi-kiem-tra
title: Only check
input: { request: required }
workspace: worktree
steps:
  - id: kiem-tra
    uses: check
    with: { checks: [ok] }
'@
git -C "$t\repo" add -A
git -C "$t\repo" commit -m "Khởi tạo"
```

A4. Đặt thư mục dữ liệu thử rồi mở **bản cũ**. Mọi lần mở app sau đó đều dùng chính cửa sổ này:

```powershell
$env:AIDEV_HOME = "$t\home"
& "$t\cu\apps\desktop\release\prod\win-unpacked\aidev.exe"
```

→ App mở như lần đầu cài, không có project nào. Thấy project của bạn thì **dừng ngay**: app đang mở dữ liệu thật.

A5. Ở **Settings › Chung**, đổi giao diện sang **Tối**. Thêm project là thư mục `repo`, xem rồi tin cậy. Mở hộp Session mới, chọn workflow **Only check**, bấm **Xem và tin cậy workflow** (chỉ lần đầu), rồi tạo session với yêu cầu `Việc cũ`.
→ Session xong, không gọi AI. Chờ ít nhất 15 giây rồi thoát hẳn app, kể cả biểu tượng ở khay.

A6. Mở **bản mới**:

```powershell
& "$t\moi\apps\desktop\release\prod\win-unpacked\aidev.exe"
```

→ Còn giao diện Tối, project và session `Việc cũ`. Thư mục `home\backup` có đúng một file tên `aidev-v12-….db`. Không có dòng báo **không giữ được bản sao dữ liệu cũ**.

A7. Tạo thêm một session bằng workflow đó, yêu cầu ghi `Việc mới`. Chờ xong, thoát hẳn app, rồi mở lại **bản mới** một lần nữa và thoát.
→ Thư mục `backup` vẫn chỉ có một file.

A8. Chưa đưa bản chép về, mở **bản cũ**:
→ App không vào được, hiện **Không chạy lại được engine.** Thoát app. Mở lại **bản mới** thì cả hai session còn nguyên: bản cũ không làm hỏng dữ liệu. Thoát hẳn.

A9. Làm đúng mục 3 của [hướng dẫn](../../huong-dan-quay-lai-ban-cu.md) trong thư mục `home`. Nếu không có file `-wal` và `-shm` thì ghi lại là không có.
→ Có `aidev-ban-moi.db`, và `aidev.db` là bản vừa chép. File trong `backup` vẫn còn.

A10. Mở **bản cũ**.
→ Còn giao diện Tối, project và session `Việc cũ`, mở xem được. **Không có** session `Việc mới`. Tạo một session nữa bằng workflow đó, yêu cầu ghi `Việc sau khi quay lại`: chạy xong bình thường.

A11. Mở màn **Audit**, bấm **Xác minh chuỗi**.
→ Báo **Chuỗi bị gãy tại…**, vì A10 đã tạo session mới sau khi quay lại. Bấm xác minh trước A10 thì có thể là **Chuỗi bị cắt sau…** hoặc không báo gì. Đó là điều hướng dẫn đã nói trước. Ghi lại đúng câu đã hiện.

A12. Thoát, mở lại **bản mới**.
→ App nâng dữ liệu lần nữa, có session `Việc cũ` và `Việc sau khi quay lại`. Thư mục `backup` có file `aidev-v12-…` với giờ mới.

**Sai thì ghi thêm:** tên và cỡ các file trong `home` và `home\backup`; số ở cuối tên bản chép.

## B. Không ghi được bản chép

B1. Thoát app. Xoá thư mục `home`, làm lại A4 và A5.

B2. Trước khi mở bản mới, tạo một **file** tên `backup` để app không tạo được thư mục cùng tên:

```powershell
Set-Content "$t\home\backup" "chan"
```

B3. Mở **bản mới**.
→ App vẫn nâng và vào được, session `Việc cũ` còn đủ. Có dòng báo lần cập nhật này không giữ được bản sao dữ liệu cũ. Bấm đóng dòng đó rồi mở lại app: không hiện nữa.

## C. Đúng như người dùng làm, với file cài

Phần này kiểm hai điều phần A không thử: lệnh tìm thư mục dữ liệu, và cài bản cũ đè lên bản mới.

C1. Tạo một tài khoản Windows mới tên `thu-aidev` rồi đăng nhập vào đó. Chép hai file cài vào **Downloads** của tài khoản này. Không đặt `AIDEV_HOME`.

C2. Cài **bản cũ** theo [Cài đặt aidev](../../huong-dan-cai-dat.md). Mở app, đổi giao diện sang **Tối**, chờ 15 giây, thoát hẳn.

C3. Cài **bản mới** đè lên. Mở app.
→ Còn giao diện Tối. Đổi ngôn ngữ sang tiếng Nhật, thoát hẳn.

C4. Từ đây chỉ đọc [hướng dẫn quay lại](../../huong-dan-quay-lai-ban-cu.md) và làm theo, không nhớ lại từ phần A.
→ Lệnh ở mục 2 in ra **đúng một** thư mục, và trong đó có `backup`. In ra nhiều thư mục hay không in gì thì ghi lại.

C5. Cài lại **bản cũ** như mục 4 của hướng dẫn, khi **bản mới vẫn đang cài**.
→ Cài được, không phải gỡ bản mới trước. Mở app: giao diện Tối, tiếng Việt như lúc ở C2.

C6. Ghi lại chỗ nào trong hướng dẫn khó hiểu, thiếu bước, hay khác với màn hình.

## Dọn dẹp

Thoát app, rồi ở cửa sổ PowerShell của phần A:

```powershell
Remove-Item Env:AIDEV_HOME
git worktree remove --force "$t\cu"
git worktree remove --force "$t\moi"
Remove-Item -Recurse -Force "$t"
```

Xoá tài khoản `thu-aidev` trong phần cài đặt của Windows.

## Kết quả

| | |
|---|---|
| Ngày | 2027-01-02, phiên Chuẩn bị |
| Commit bản cũ | `b3a9cedc` (cấu trúc 12) |
| Commit bản mới | `65a9480c` (cấu trúc 21) |
| Bản Windows | Windows 10 |
| Cách làm | Bấm bằng script trên bản đóng gói E2E của hai commit; bản phát hành dùng ở phần đo bên dưới |

| Bước | Kết quả | Ghi chú |
|---|---|---|
| A1 – A7 | Đạt | Đúng một bản chép `aidev-v12-…` |
| A8 | Đạt | Mở lại bản mới thì hai session còn nguyên |
| A9, A10 | Đạt | Không có file `-wal`, `-shm` |
| A11 | Đạt, khác câu dự kiến | "Chuỗi bị gãy tại #17"; đã sửa bài và hướng dẫn |
| A12 | Đạt | Có bản chép với giờ mới |
| B1 – B3 | Đạt | Dòng báo hiện một lần |
| C1 – C3 | Chưa chạy | Cần tài khoản Windows mới, Owner quyết |
| C4 – C6 | Chưa chạy | |

**Đo thời gian chép trước khi nâng** (bản phát hành, ổ SSD SATA, Core i3, dữ liệu đệm thêm vào bản cấu trúc 12):

| Dữ liệu | Chép | Mở app tới khi chạy được |
|---|---|---|
| 270 MB, sáu lần | 2,8 tới 11,4 giây | 5,8 tới 14,5 giây |
| 1,4 GB, ba lần | 22,8 tới 43,1 giây | 24,4 tới 46,2 giây |

Ở bản này, cỡ 270 MB có năm trên sáu lần không hiện câu báo đang chép dù chép quá 2 giây (F16 R32). #1322 đã sửa; đo lại 2027-01-02: cả tám lần chép quá 2 giây đều hiện sau 2,00 tới 2,03 giây.
