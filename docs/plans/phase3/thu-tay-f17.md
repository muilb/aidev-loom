# Thử tay bảng việc của nhóm (F17)

Ba lần thử, làm theo thứ tự A → B → C. Người thử không cần đọc code.

| Phần | Task | Thử gì | Cần có | Trạng thái |
|---|---|---|---|---|
| [A](#phần-a) | T-17-25 | Một máy, hai người, việc **tự làm**, không dùng agent | Một máy Windows có repo này | **đã chạy 29/12, đạt M1**, có ba lỗi nhỏ (A.9) |
| [B](#phần-b) | T-17-34 | Claude thật làm một thẻ cỡ S và một thẻ cỡ M, tới PR thật | Tài khoản Claude, tài khoản GitHub, một repo thử | **đã chạy 30/12, đạt M2**; còn nợ B15 "Yêu cầu sửa" ở bước duyệt plan, thử ở bản app sau (B.5) |
| [C](#phần-c) | T-17-44 | Hai người, hai máy Windows, trạm từ bản cài | Hai máy cùng mạng, một tài khoản GitHub, một tài khoản Claude | **đã chạy 30/12, đạt M4**; C7 đạt ở lần hai (C.4) |

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên nút hoặc trên màn hình, theo bản tiếng Việt.

## Máy nào làm vai nào

| Lần | Máy | Vai |
|---|---|---|
| Phần A và B | Máy thứ nhất | An và Bình trên cùng một máy; phần B dùng tài khoản của Owner |
| Phần C | Máy thứ hai | **An**: giữ trạm, viết thẻ, xác nhận xong |
| Phần C | Máy thứ nhất | **Bình**: phụ trách thẻ, cho Claude làm. Đã có sẵn repo thử từ phần B |

## Khi một bước không đúng

Dừng ở bước đó, đừng sửa dữ liệu bằng tay để đi tiếp. Ghi vào bảng kết quả của phần đang thử:

1. Số bước, ví dụ `B12`, và giờ xảy ra.
2. Câu chữ đang hiện trên màn hình, chép đúng từng chữ, kể cả mã trong ngoặc.
3. Điều đáng lẽ phải thấy.
4. Làm lại bước đó một lần nữa thì có bị lại không.
5. Mục **Sai thì ghi thêm** ở cuối nhóm bước đó.

Màn hình đúng ý nhưng khác chữ so với hướng dẫn thì vẫn đi tiếp, và ghi lại chỗ khác. Mỗi lỗi thành một task mới.

**Không ghi và không commit:** tên thật, địa chỉ mạng, tên máy, đường dẫn riêng, mã mời, khoá, ảnh màn hình, log. Repo này công khai.

---

<a id="phần-a"></a>

# Phần A. Một máy, hai người (T-17-25, mốc M1)

> Mốc M1 (plan F17 §1): hai người dùng chung một bảng cho việc **tự làm**, chưa có agent.
> Chạy được khi các màn Bảng việc và phần nối trạm cùng có trên `int/p3-board`.

Hai người là hai cửa sổ app trên cùng một máy, mỗi app một `AIDEV_HOME`: **An** và **Bình**. Người giữ trạm là một cửa sổ PowerShell.

## A.0. Chuẩn bị

Thư mục thử nằm ngoài repo. Xoá cả thư mục này sau khi thử xong.

1. Lấy `int/p3-board` mới nhất, chạy `pnpm install`, rồi đóng gói bản thường:

   ```powershell
   pnpm --filter @aidev/desktop pack:dir
   ```

2. Mở **ba** cửa sổ PowerShell ở gốc repo. Ở **cả ba**, đặt thư mục thử:

   ```powershell
   $m1 = "$env:TEMP\aidev-m1"
   ```

3. Ở một cửa sổ, tạo repo mẫu và hai bản clone, mỗi người một bản:

   ```powershell
   git init --bare -b main "$m1\web-shop.git"
   git clone "$m1\web-shop.git" "$m1\an\web-shop"
   git -C "$m1\an\web-shop" commit --allow-empty -m "Khởi tạo"
   git -C "$m1\an\web-shop" push -u origin HEAD:main
   git clone "$m1\web-shop.git" "$m1\binh\web-shop"
   ```

   Rồi đổi địa chỉ của hai bản clone sang hai cách viết của cùng một repo giả, để thử phần gợi ý ghép. Địa chỉ này không có thật nên app báo không fetch được; bỏ qua.

   ```powershell
   git -C "$m1\an\web-shop" remote set-url origin https://git.example.test/nhom/web-shop.git
   git -C "$m1\binh\web-shop" remote set-url origin git@git.example.test:nhom/web-shop.git
   ```

4. Ghi commit đang thử (`git rev-parse --short HEAD`) và bản Windows vào bảng ở §A.9.

Không dùng tên thật, địa chỉ thật hay repo thật. Không commit ảnh màn hình, log, mã mời hay khoá.

## A.1. Mở trạm

5. Cửa sổ 1, tạo trạm chỉ nghe trên máy này:

   ```powershell
   pnpm --filter @aidev/station station init --name "Trạm thử" --host 127.0.0.1 --port 7443 --data "$m1\tram"
   ```

   → Thấy "Đã tạo trạm ở …".

6. Cửa sổ 1, chạy trạm và để yên cửa sổ này:

   ```powershell
   pnpm --filter @aidev/station station start --data "$m1\tram"
   ```

   → Thấy `Trạm "Trạm thử" đang chạy.`, địa chỉ `https://127.0.0.1:7443` và dấu nhận dạng.

7. Cửa sổ 2, tạo mã mời cho từng người. Chép lại hai mã:

   ```powershell
   pnpm --filter @aidev/station station invite An --data "$m1\tram"
   ```

   ```powershell
   pnpm --filter @aidev/station station invite Bình --data "$m1\tram"
   ```

   → Mỗi lần ra một mã 26 ký tự, hạn dùng, địa chỉ và dấu nhận dạng giống bước 6.

**Sai thì ghi thêm:** cả đoạn chữ cửa sổ 1 in ra (bỏ đường dẫn); cổng 7443 có đang bị chương trình khác dùng không.

## A.2. Mở hai app

8. Cửa sổ 2, mở app của An:

   ```powershell
   $env:AIDEV_HOME = "$m1\an\home"; & .\apps\desktop\release\prod\win-unpacked\aidev.exe
   ```

9. Cửa sổ 3, mở app của Bình:

   ```powershell
   $env:AIDEV_HOME = "$m1\binh\home"; & .\apps\desktop\release\prod\win-unpacked\aidev.exe
   ```

   → Hai cửa sổ app cùng mở, app sau không nhảy về app trước. Để cả hai mở ít nhất 15 giây trước khi đóng lần đầu.

10. Để dễ phân biệt, ở app của Bình chọn Settings › Chung › Giao diện › **Tối**.
11. Ở mỗi app, thêm project từ bản clone của người đó: `an\web-shop` cho An, `binh\web-shop` cho Bình. Xem và tin cậy project nếu app hỏi.

**Sai thì ghi thêm:** app nào không mở được, và có cửa sổ báo lỗi nào không.

## A.3. Nối trạm (AC-17-20, AC-17-35)

12. App An, bấm `Ctrl+6` → màn Bảng việc hiện hướng dẫn "Nối app với trạm của nhóm". Bấm **Mở Settings › Trạm**.
13. Nhập địa chỉ `https://127.0.0.1:7443`, bấm **Đọc dấu nhận dạng** → app hiện dấu của trạm và **chưa** cho nhập mã mời.
14. Bấm **Không khớp** → app báo "Chưa nối và chưa gửi gì tới trạm…".
15. Đọc lại dấu, so từng nhóm với dấu ở bước 6, bấm **Khớp, xác nhận dấu này**. Nhập mã của An và tên máy "Máy An", bấm **Nối trạm** → trạng thái "Đã nối", tên trên trạm là An.
16. App Bình: nối trạm bằng **mã của An** → bị từ chối, "Mã mời sai, đã dùng hoặc đã hết hạn…". Nhập mã của Bình, tên máy "Máy Bình" → "Đã nối".
17. Thoát hẳn app An (kể cả ở khay hệ thống) rồi mở lại như bước 8 → tự nối, không hỏi lại dấu hay mã.

**Sai thì ghi thêm:** dòng **Trạng thái** ở Settings › Trạm; dấu nhận dạng ở app và ở trạm giống hay khác nhau.

## A.4. Ghép project (AC-17-24)

18. App An, Projects › Tổng quan của `web-shop`, ô "Bảng việc của nhóm": chọn **Tạo project mới trên trạm**, mã `WS`, tên `web-shop`, bấm **Tạo và ghép** → "Đã ghép với web-shop (WS) trên trạm."
19. App Bình, cùng chỗ đó → app **gợi ý** `web-shop (WS)` vì cùng địa chỉ repo, dù một bên là https và một bên là ssh, nhưng chưa ghép. Chỉ thấy "Tạo project mới trên trạm" thì **đừng bấm Tạo**: mở tab **Checks** rồi quay lại **Tổng quan** (lỗi đã biết, mục A.9). Mở màn Bảng việc: vẫn báo project chưa ghép.
20. Bình bấm **Ghép** → mở được bảng. Thoát hẳn rồi mở lại app Bình → vẫn ghép, không hỏi lại.

**Sai thì ghi thêm:** câu app hiện ở ô "Bảng việc của nhóm"; app nào đang ghép, app nào chưa.

## A.5. Một thẻ tự làm, từ Backlog tới Xong

21. An bấm **Mở sprint…**, tên `Sprint 1`, chọn ngày, bấm **Mở sprint** → bên Bình thấy sprint này, không phải tải lại.
22. An bấm **+ Thêm việc**, tạo thẻ chỉ có tiêu đề "Thêm nút xuất CSV" → thẻ `WS-1` ở Backlog, bên Bình cũng thấy.
23. An chọn **Chuyển sang › Sẵn sàng** → mục này mờ, không bấm được, và app liệt kê đúng các mục còn thiếu.
24. An sửa thẻ: thêm yêu cầu, hai điều kiện xong, cỡ S, cách làm **Tự làm**, người phụ trách **Bình**. Chuyển sang "Sẵn sàng" → được.
25. Ở app An, mở `WS-1` → không có nút **Bắt đầu**, vì An không phụ trách.
26. Bình mở `WS-1`, bấm **Bắt đầu** → thẻ sang "Đang làm", ghi Bình và "Máy Bình". Màn Sessions của Bình **không** có session mới.
27. Bình dán `https://git.example.test/nhom/web/pull/1` vào **Link PR**, bấm **Chuyển sang "Chờ review"** → thẻ sang "Chờ review". Bên Bình ghi cần thành viên khác xác nhận, không có nút **Xác nhận xong**.
28. An mở thẻ, bấm **Xác nhận xong** rồi xác nhận trong hộp → thẻ sang "Xong" ở cả hai app.
29. Mở **Lịch sử** của thẻ → đủ các lần tạo, sửa, chuyển, bắt đầu, gửi link PR, review; mỗi dòng có người và giờ.

**Sai thì ghi thêm:** mã thẻ, cột thẻ đang đứng ở từng app, và dòng cuối trong **Lịch sử** của thẻ.

## A.6. Trả lại, cần sửa, sửa trùng, kéo thẻ (AC-17-29)

Tạo thêm ba thẻ đủ mục, cỡ S, **Tự làm**, đưa sang "Sẵn sàng": `WS-2` và `WS-3` do Bình phụ trách, `WS-4` do An phụ trách.

30. Bình bắt đầu `WS-2`, rồi bấm **Trả lại** và ghi lý do → thẻ về "Sẵn sàng", lý do có trong lịch sử.
31. Bình bắt đầu `WS-3`, dán link PR. An bấm **Cần sửa**, để trống lý do → không gửi được. Ghi lý do rồi gửi → thẻ về "Sẵn sàng", có mục "Phần cần sửa".
32. Hai người cùng mở form sửa `WS-4` và cùng sửa **Yêu cầu**. An lưu trước → form của Bình hiện ngay bản mới cạnh chữ Bình vừa viết, và chưa cho lưu; chữ của Bình không mất. Bình chọn một bản rồi lưu được.
33. Đổi thứ tự hai thẻ trong một cột: một lần bằng chuột, một lần chỉ bằng bàn phím, qua menu `⋯` của thẻ, mục **Lên một chỗ** hoặc **Xuống một chỗ** → bên kia thấy đúng thứ tự mới.
34. Bình viết một bình luận ở `WS-4` → An thấy, có tên Bình.

**Sai thì ghi thêm:** hai app hiện giống hay khác nhau, và chữ của ai bị mất nếu có.

## A.7. Mất kết nối và đổi chứng chỉ (AC-17-21, R24)

35. Cửa sổ 1, bấm `Ctrl+C` để dừng trạm → hai app hiện "Đang mất kết nối tới trạm.", bảng chỉ xem và có giờ cập nhật cuối. Các nút đổi thẻ không gửi được gì.
36. Khi trạm còn tắt, mở một chat trong app An → chat và các màn khác vẫn dùng được.
37. Chạy lại trạm như bước 6 → hai app tự nối lại, không phải bấm gì. Ghi số giây.
38. Dừng trạm, chạy lệnh dưới rồi chạy lại trạm:

    ```powershell
    pnpm --filter @aidev/station station cert renew --data "$m1\tram"
    ```

    → Hai app **không** nối, báo trạm dùng chứng chỉ khác, và không có nút bỏ qua.

39. App An, Settings › Trạm, bấm **Đọc dấu mới của trạm**, so với dấu mới rồi xác nhận → "Đã nối", không cần mã mời. Làm tương tự ở app Bình.

**Sai thì ghi thêm:** dải thông báo trên màn Bảng việc ở từng app, và phải chờ bao nhiêu giây.

## A.8. Đóng sprint, thu hồi máy, tiếng Nhật (AC-17-17, AC-17-25)

40. Bình bắt đầu `WS-2`. An bấm **Đóng sprint…** → thẻ "Đang làm" chỉ chọn được **Sang sprint sau**. Đưa `WS-3` về Backlog, `WS-4` sang sprint sau, mở luôn `Sprint 2` → từng thẻ ở đúng chỗ, `WS-2` vẫn do máy Bình giữ.
41. App An, Settings › Chung › Ngôn ngữ giao diện, chọn 日本語. Đi qua màn Bảng việc, chi tiết thẻ và Settings › Trạm → không còn chữ giao diện tiếng Việt, chữ không bị cắt. Nội dung do người dùng gõ giữ nguyên.
42. Cửa sổ 2 (đóng app An trước), xem mã máy của Bình rồi thu hồi:

    ```powershell
    pnpm --filter @aidev/station station devices --data "$m1\tram"
    ```

    ```powershell
    pnpm --filter @aidev/station station revoke <mã máy của Bình> --data "$m1\tram"
    ```

    → App Bình báo khoá đã bị thu hồi và không đọc, không ghi được bảng nữa. Phần còn lại của app vẫn chạy.

**Sai thì ghi thêm:** thẻ nào nằm sai chỗ; màn nào còn chữ tiếng Việt và chữ đó là gì.

**Dọn sau khi thử:** thoát hẳn hai app, dừng trạm, đóng ba cửa sổ PowerShell, rồi xoá thư mục `aidev-m1` trong `%TEMP%`.

## A.9. Kết quả

| Mục | Ghi |
|---|---|
| Ngày, người thử | 29/12/2026, Máy yếu (agent) |
| Commit | `17876b31`, cây của PR #830 |
| Windows | Windows 10 Pro, 64-bit |
| Cách chạy | Bấm qua giao diện của bản đóng gói E2E, cùng mã nguồn; bản thường khoá điều khiển từ ngoài nên chỉ kiểm mở hai app song song. Hộp chọn thư mục của Windows được thay bằng đường dẫn có sẵn. Trạm được dừng bằng cách tắt tiến trình, không bấm `Ctrl+C`. Chat ở bước 36 dùng agent giả |

| Bước | Tiêu chí | Kết quả |
|---|---|---|
| 5 – 11 | Trạm chạy, hai app song song | đạt |
| 12 – 17 | AC-17-20, AC-17-35 | đạt |
| 18 – 20 | AC-17-24 | **đạt một phần**, lỗi 1 |
| 21 – 29 | M1: thẻ tự làm tới "Xong" | đạt; bên kia thấy thay đổi sau dưới 0,3 giây |
| 30 – 34 | AC-17-29; R9, R22 | đạt |
| 35 – 39 | AC-17-21; R24 | đạt; bật lại trạm thì khoảng 6 giây sau hai app tự nối |
| 40 – 42 | AC-17-17, AC-17-25; NFR-10 | đạt, trừ lỗi 2; thu hồi máy thì khoảng 12 giây sau app báo |

**Lỗi và góp ý**

1. **Ô ghép project không tự cập nhật.** Bình mở Projects trước khi An tạo project trên trạm thì không thấy gợi ý, kể cả khi chuyển màn rồi quay lại. Dễ tạo nhầm project thứ hai.
2. **Dòng "Đã đổi thứ tự WS-4." nằm mãi trên bảng,** qua cả lúc mất kết nối và đóng sprint. Đổi sang tiếng Nhật thì dòng này vẫn là tiếng Việt.
3. **Máy bị thu hồi thì bảng ghi "Chưa tải được bảng lần nào."** dù trước đó đã xem bảng. App xoá bản sao là đúng ý, câu chữ thì sai.
4. Góp ý: thả thẻ lên nửa dưới của một thẻ khác vẫn chèn vào trước thẻ đó, và không có vạch chỉ chỗ sẽ chèn.

**Đạt M1** khi bước 21 – 29 đạt trọn, không phải sửa dữ liệu bằng tay hay khởi động lại.

## A.10. Không thử ở đây

- Việc giao cho agent, nhận việc, tự lấy việc: M2 (T-17-34) và M3.
- "Mất liên lạc" sau 30 phút (AC-17-28): có test tự động với đồng hồ giả.
- Hai máy thật và bản cài trạm: T-17-44 (AC-17-01).

---

<a id="phần-b"></a>

# Phần B. Claude thật, một thẻ S và một thẻ M (T-17-34, mốc M2)

> **Chỉ chạy khi Owner đã chọn lúc.** Phần này dùng tài khoản Claude thật, tốn token thật và tạo PR thật.
> Làm sau khi phần A đạt.

| Cần | |
|---|---|
| Máy | Một máy Windows có repo này; trạm chạy trên chính máy đó như phần A |
| Người | Một người, tên trên bảng là **An**, vừa giao vừa làm |
| Tài khoản | Claude và GitHub của người thử |
| Số bước | 17 |

**Ai làm bước nào**

| Ai | Bước | Vì sao |
|---|---|---|
| **Owner, trước khi thử** | B1 – B3 | Đăng nhập và tạo repo bằng tài khoản của mình. Khoảng 5 phút |
| Máy chuẩn bị trước | B4, và mở app ở B5 | Đóng gói app, tạo trạm, lấy mã mời |
| **Owner, trong lúc thử** | B5 – B16 | Đăng nhập Claude nếu app hỏi, tin cậy project, nhận việc, bấm duyệt |
| Máy làm sau | B17, điền bảng kết quả | Tìm chữ trong dữ liệu trạm |

Agent không tự tạo repo, không đăng nhập tài khoản nào và không bấm duyệt thay Owner.

## B.0. Chuẩn bị

B1. Mở PowerShell, xem máy đã đăng nhập GitHub chưa:

```powershell
gh auth status
```

→ Báo đã đăng nhập. Chưa thì tự chạy `gh auth login`; không đưa mật khẩu hay mã cho người khác hoặc cho agent.

B2. Tạo repo thử **riêng tư** và chép về máy. Đừng dùng repo của công việc. Chạy từng dòng, trong cùng một cửa sổ:

```powershell
$m1 = "$env:TEMP\aidev-m2"
New-Item -ItemType Directory -Force $m1 | Out-Null; Set-Location $m1
gh repo create aidev-thu --private --clone
Set-Location "$m1\aidev-thu"
```

→ Có thư mục `aidev-thu` trống. Mở được repo này trên trình duyệt và thấy chữ **Private**.

B3. Vẫn ở cửa sổ đó, dán cả khối này. Nó tạo ba file, chạy thử, rồi đẩy lên nhánh `main`:

```powershell
$files = @{
  'gia.js' = @'
// MOC-THU-KHONG-DUOC-GUI-LEN-TRAM
function tong(a, b) {
  return a + b;
}
module.exports = { tong };
'@
  'test.js' = @'
const assert = require('node:assert');
const { tong } = require('./gia.js');
assert.strictEqual(tong(2, 3), 5);
console.log('OK');
'@
  '.aidev\checks.yaml' = @'
schema: aidev/checks@1
checks:
  unit: { run: "node test.js", timeout: 60 }
'@
}
New-Item -ItemType Directory -Force .aidev | Out-Null
foreach ($name in $files.Keys) { [IO.File]::WriteAllText("$PWD\$name", $files[$name] + "`n") }
node test.js
git symbolic-ref HEAD refs/heads/main
git add -A
git commit -m "Repo thu"
git push -u origin main
```

→ In ra `OK`, rồi đẩy lên được. Trên GitHub có ba file ở nhánh `main`.

B4. Đóng gói app và mở trạm như bước 1, 5 và 6 của phần A, dùng `$m1` ở B2. Tạo mã mời cho An như bước 7.

→ Trạm đang chạy, có mã mời.

B5. Mở app của An như bước 8 của phần A. Vào Settings › Agent.

→ Claude hiện là đã đăng nhập. Hiện **Chưa đăng nhập** thì chủ tài khoản tự đăng nhập theo câu hướng dẫn trên màn hình, rồi mở lại app.

B6. Thêm project là thư mục `aidev-thu`, xem rồi tin cậy project. Nối trạm (bước 12 tới 15 của phần A) và ghép project (bước 18).

→ Mở được bảng, năm cột đều trống.

B7. Settings › Trạm, phần **Máy này nhận việc**: chọn **Tự chạy lần lượt các việc tôi đã nhận**, **Số việc cùng lúc** là 1, **Trần token mỗi ngày** là 3000000. Lưu.

→ Rời màn rồi quay lại, bốn giá trị vẫn đúng.

**Sai thì ghi thêm:** Settings › Agent hiện câu gì; app có tự thấy đăng nhập sẵn của máy hay phải đăng nhập lại.

## B.1. Hai thẻ và lần nhận

B8. Mở `Sprint 1`. Bấm **+ Thêm việc**, dán thẻ thứ nhất, rồi chuyển sang **Sẵn sàng**.

| Mục | Điền |
|---|---|
| Cỡ, cách làm, người phụ trách | **S**, **Agent làm**, An |

Tiêu đề:

```text
Thêm hàm nhân
```

Yêu cầu:

```text
Thêm hàm nhan(a, b) vào gia.js, trả về tích của hai số. Xuất hàm này cùng chỗ với hàm tong.
```

Điều kiện xong:

```text
test.js kiểm nhan(2, 3) bằng 6
```

→ Thẻ ở cột "Sẵn sàng".

B9. Làm như trên với thẻ thứ hai.

| Mục | Điền |
|---|---|
| Cỡ, cách làm, người phụ trách | **M**, **Agent làm**, An |

Tiêu đề:

```text
Thêm giảm giá
```

Yêu cầu:

```text
Thêm hàm giamGia(gia, phanTram) vào gia.js, trả về giá sau khi giảm. Phần trăm ngoài khoảng 0 tới 100 thì báo lỗi. Tạo README.md ghi cách dùng từng hàm có trong gia.js.
```

Điều kiện xong:

```text
test.js kiểm một giá trị đúng và hai giá trị ngoài khoảng
README.md có ví dụ cho từng hàm
```

→ Hai thẻ ở cột "Sẵn sàng", thẻ S ở trên. **Chưa có gì chạy**, vì chưa ai nhận.

B10. Bấm **Nhận các việc của tôi**, đọc khung chữ của từng thẻ, chọn cả hai rồi bấm **Nhận 2 việc**.

→ Khung chữ đúng với yêu cầu và điều kiện xong vừa viết. Nhận xong thì thẻ S **tự chạy** trong vài giây và sang "Đang làm"; thẻ M vẫn chờ.

**Sai thì ghi thêm:** dòng **Chờ: …** phía trên bảng.

## B.2. Thẻ cỡ S tới PR thật

B11. Mở thẻ S, bấm **Mở session**.

→ Session đang chạy, trần token của session là 500 000. Trên thẻ, bước đang làm đổi theo session.

B12. Chờ tới bước **Duyệt thay đổi**, không bấm gì trong lúc chờ. Ghi số phút. Rồi bấm **Xem diff** và **Xem kiểm tra**.

→ Thẻ hiện "đang chờ duyệt". Chỉ có hàm `nhan` và phần test của nó đổi; kiểm tra `unit` đạt.

B13. Bấm **Duyệt**.

→ Trên GitHub có một PR mới. Thẻ sang "Chờ review", link trên thẻ mở đúng PR đó. PR **chưa** bị gộp.

**Sai thì ghi thêm:** tên bước đang đứng, câu lỗi trong session, số token đã dùng.

## B.3. Thẻ cỡ M tới PR thật

B14. Xem thẻ M sau khi thẻ S dừng chờ duyệt. Chờ thẻ M tới bước **Duyệt plan**, bấm **Xem plan** và đọc.

→ Thẻ M tự chạy, không phải bấm; trần token của session là 2 000 000. Có bước duyệt plan (thẻ S không có), và plan nói đúng việc trên thẻ.

B15. Bấm **Yêu cầu sửa**, ghi "Giữ nguyên hàm `tong`, không đổi tên file." Chờ plan mới rồi bấm **Duyệt**.

→ Plan mới có nhắc điều vừa ghi. Claude bắt đầu viết code.

B16. Chờ tới **Duyệt thay đổi**, xem như bước B12 rồi bấm **Duyệt**.

→ PR thứ hai trên GitHub, tách riêng với PR thứ nhất. Thẻ M sang "Chờ review" kèm link.

**Sai thì ghi thêm:** như B.2, và thẻ M đã chạy lúc nào so với thẻ S.

## B.4. Trạm không giữ mã nguồn

B17. Thoát app, dừng trạm bằng `Ctrl+C`, rồi tìm chữ đánh dấu của file code trong dữ liệu trạm:

```powershell
Get-ChildItem "$m1\tram" -Recurse -File | Select-String -SimpleMatch "MOC-THU-KHONG-DUOC-GUI-LEN-TRAM" -List
```

→ Không ra dòng nào. Rồi chạy lại với chữ có trên thẻ, để chắc là lệnh tìm được:

```powershell
Get-ChildItem "$m1\tram" -Recurse -File | Select-String -SimpleMatch "Phần trăm ngoài khoảng" -Encoding utf8 -List
```

→ Có ít nhất một dòng. Không có thì kết quả tìm lần đầu chưa dùng được, ghi lại.

**Sai thì ghi thêm:** tên file trong thư mục trạm có chữ đó. Không chép nội dung file.

**Dọn sau khi thử:** đóng hai PR trên GitHub, xoá repo thử nếu không dùng nữa, rồi xoá thư mục `aidev-m2` trong `%TEMP%`.

## B.5. Kết quả

| Mục | Ghi |
|---|---|
| Ngày, người thử | 30/12/2026, Owner |
| Commit `int/p3-board` | `6f447cd6` |
| Windows | Windows 10 Pro, 10.0.19045 |
| Model Claude | `opus` (theo dữ liệu app) |

| | Thẻ S | Thẻ M |
|---|---|---|
| Số phút tới bước duyệt thay đổi | 43 giây | 4 phút 21 giây, gồm 3 phút 27 giây chờ duyệt plan |
| Token đã dùng / trần | 30 289 / 500 000 | 25 418 / 2 000 000 |
| Số lần yêu cầu sửa | 0 | 0 |
| PR tạo được (có / không, không ghi link) | có | có |

| Bước | Tiêu chí | Kết quả |
|---|---|---|
| B1 – B7 | Chuẩn bị, đăng nhập Claude và GitHub | đạt |
| B8 – B10 | Nhận việc, máy tự chạy | đạt |
| B11 – B13 | M2: thẻ S tới PR thật | đạt |
| B14 – B16 | M2: thẻ M có duyệt plan, tới PR thật; AC-17-22 một phần | đạt, trừ B15: chưa thử "Yêu cầu sửa" ở bước plan |
| B17 | AC-17-15 một phần | đạt: 0 file có mã nguồn, lệnh tìm thấy chữ trên thẻ |

**Thử thêm (demo):** thẻ S "Thêm hàm chia", chạy sau khi trạm và app tắt rồi bật lại: 44 giây tới bước duyệt, 22 965 / 500 000 token, có PR. Cả ngày dùng 78 672 / 3 000 000 token.

**Ghi nhận:**

- Bước "Duyệt thay đổi" chỉ có **Duyệt** và **Từ chối**. Owner chọn thêm nút **Yêu cầu sửa**, tối đa 3 lần; làm ở task riêng của F09.
- B15 thử cùng lúc với nút mới, ở bản app sau.

**Đạt M2** khi cả hai thẻ có PR thật, không phải sửa dữ liệu bằng tay hay khởi động lại.

---

<a id="phần-c"></a>

# Phần C. Hai người, hai máy, trạm từ bản cài (T-17-44, mốc M4)

> **Chỉ chạy khi Owner đã chọn lúc.** Phần này dùng hai máy, tài khoản thật và tạo PR thật.
> Làm sau khi phần A và phần B đạt.

| Cần | |
|---|---|
| Máy | Hai máy Windows, cùng mạng nội bộ. Máy 1 vừa giữ trạm vừa mở app |
| Người | **An** ở máy 1: giữ trạm, viết thẻ, review. **Bình** ở máy 2: phụ trách thẻ, cho Claude làm |
| Tài khoản | **Một tài khoản GitHub là đủ cho cả hai máy**, và một tài khoản Claude ở máy của Bình. Trên trạm vẫn phải là hai thành viên khác nhau. Quyền quản trị Windows: chỉ cần ở máy của An |
| Số bước | 17 |

Hai người ngồi cạnh nhau hoặc gọi điện được cho nhau. Bước nào ghi tên ai thì người đó làm.

## C.0. Chuẩn bị

C1. Cả hai: máy Windows 10 trở lên, cùng một mạng nội bộ. An xem kiểu mạng của máy mình:

```powershell
Get-NetConnectionProfile | Format-List Name, NetworkCategory
```

| Hiện | Kiểu mạng | Làm gì |
|---|---|---|
| `Private` | Riêng tư | Dùng được |
| `DomainAuthenticated` | Miền công ty | Dùng được, Windows không cho đổi kiểu này |
| `Public` | Công cộng | **Máy Bình sẽ không nối được.** Mạng tin được thì đổi sang Riêng tư: Cài đặt › Mạng và Internet › thuộc tính của mạng đang nối. Mạng quán, khách sạn thì đừng đổi; dùng mạng khác |

→ Máy An hiện `Private` hoặc `DomainAuthenticated` ở mạng dùng chung với máy Bình. Không cần đổi gì ở máy Bình.

C2. Các file cài đã để sẵn trong thư mục `aidev-thu-tay` ở Downloads của mỗi máy, làm từ cùng một commit; tên file có mã commit ngắn.

| Máy | Có |
|---|---|
| Máy của An | Bản cài app, bản cài trạm, `SHA256.txt` |
| Máy của Bình | Bản cài app, `SHA256.txt` giống hệt máy của An |

Trước khi mở, mỗi người so mã:

```powershell
Set-Location "$HOME\Downloads\aidev-thu-tay"
Get-Content .\SHA256.txt
Get-ChildItem *.exe, *.zip | Get-FileHash | Format-List
```

→ Mã của từng file giống hệt dòng của nó trong `SHA256.txt`; mã commit ở hai máy giống nhau. Khác một ký tự thì dừng, không cài, và báo lại.

C3. Cả hai cài app rồi mở lên. Windows có thể hỏi vì app chưa ký tên; chỉ đồng ý khi mã ở C2 đã khớp.

→ App mở được trên cả hai máy.

C4. Cả hai chép về cùng repo thử của phần B. Bình đăng nhập Claude và GitHub trên máy mình như B1 và B5. Hai người dùng hai tài khoản GitHub thì An mời Bình vào repo đó trước.

→ Bình `git push` được vào repo thử; Settings › Agent ở máy Bình hiện Claude đã đăng nhập.

**Sai thì ghi thêm:** câu Windows hoặc app báo khi cài.

## C.1. Cài trạm trên máy của An

C5. An làm mục **Windows** trong `HUONG-DAN.md`, nằm trong bản cài trạm, đủ bốn bước. Ở bước 1, sửa đường dẫn trong lệnh `Expand-Archive` thành file `.zip` trong `aidev-thu-tay`. Chọn thư mục dữ liệu và thư mục sao lưu mới.

→ Từng lệnh chạy xong không báo lỗi.

C6. An xem trạm, vẫn trong thư mục chương trình của trạm:

```powershell
.\station status --data C:\aidev-station-data
```

→ Báo trạm đang chạy, có địa chỉ và dấu nhận dạng.

C7. An khởi động lại máy, đăng nhập, chờ hai phút rồi chạy lại lệnh ở C6.

→ Trạm đang chạy mà không ai phải mở.

C8. An tạo mã mời cho mình và cho Bình bằng `.\station invite`, gửi cho Bình đủ ba dòng in ra. Đọc dấu nhận dạng qua điện thoại hoặc nói trực tiếp.

→ Mỗi người có một mã riêng.

**Sai thì ghi thêm:** bước nào trong `HUONG-DAN.md`, và dòng cuối của `station.log` sau khi bỏ địa chỉ và đường dẫn.

## C.2. Nối hai máy

C9. Trước hết, Bình thử cổng của trạm. Thay `<địa chỉ>` bằng tên hoặc số trong địa chỉ An gửi, bỏ `https://` và `:7443`:

```powershell
Test-NetConnection <địa chỉ> -Port 7443 | Format-List TcpTestSucceeded
```

→ Hiện `True`. Hiện `False` thì xem bảng ở cuối mục này trước khi làm tiếp.

Rồi cả hai: bấm `Ctrl+6`, **Mở Settings › Trạm**, nhập địa chỉ trạm, bấm **Đọc dấu nhận dạng**, so với dấu An đọc, rồi bấm **Khớp, xác nhận dấu này**. Nhập mã mời của mình và tên máy "Máy An" hoặc "Máy Bình".

→ Cả hai hiện **Đã nối**.

C10. Cả hai thêm repo thử làm project và tin cậy project. An chọn **Tạo project mới trên trạm**, mã `THU`, rồi bấm **Tạo và ghép**. Bình bấm **Ghép** ở project được gợi ý; không thấy gợi ý thì làm như bước 19 của phần A, đừng tạo project thứ hai.

→ Hai người thấy cùng một bảng.

**Sai thì ghi thêm:** máy nào không nối được; máy của An có tự nối được với trạm không. Không ghi địa chỉ hay tên máy thật.

Máy An nối được mà C9 ở máy Bình hiện `False`, xem lần lượt:

| Xem gì, ở máy An | Nếu đúng vậy |
|---|---|
| Kiểu mạng là `Public` (C1) | Đổi như C1. Đừng mở luật tường lửa cho mạng Công cộng |
| Chưa chạy bước 4 của mục Windows trong `HUONG-DAN.md`, hoặc chạy ở PowerShell không phải **Run as administrator** | Chạy lại bước đó |
| Trạm giải nén ở chỗ khác `C:\Program Files` | Sửa đường dẫn `node.exe` trong lệnh ở bước 4 cho đúng chỗ |
| Đủ cả ba mà vẫn `False` | Công ty có thể đang chặn: luật tường lửa của máy bị bỏ qua, phần mềm bảo mật khác, hoặc Wi-Fi không cho các máy thấy nhau. Hỏi người quản trị mạng; **không tắt tường lửa** để thử |

## C.3. Một thẻ từ Backlog tới Xong (AC-17-01)

C11. An mở `Sprint 1`, bấm **+ Thêm việc**, chỉ nhập tiêu đề "Thêm hàm trừ".

→ Bình thấy thẻ ở "Backlog" trong vài giây, không phải tải lại.

C12. An sửa thẻ: yêu cầu "Thêm hàm `tru(a, b)` vào `gia.js`, trả về hiệu của hai số.", điều kiện xong "`test.js` kiểm `tru(5, 3)` bằng 2", cỡ **S**, **Agent làm**, người phụ trách **Bình**. Chuyển sang **Sẵn sàng**.

→ Thẻ sang "Sẵn sàng" ở cả hai máy. Trên máy Bình **chưa có gì tự chạy**.

C13. Bình bấm **Nhận các việc của tôi**, đọc khung chữ, chọn thẻ rồi bấm **Nhận 1 việc**.

→ Máy Bình tự chạy thẻ. An thấy thẻ sang "Đang làm", ghi Bình và "Máy Bình", và thấy bước đang làm đổi dần.

C14. Khi thẻ hiện "đang chờ duyệt", Bình mở session, xem diff và kết quả kiểm tra, rồi bấm **Duyệt**.

→ Có PR thật trên GitHub. Thẻ sang "Chờ review" ở cả hai máy, kèm link PR.

C15. Bình mở thẻ.

→ Ghi cần thành viên khác xác nhận; Bình không có nút **Xác nhận xong**.

C16. An mở link PR, xem thay đổi trên GitHub, rồi về thẻ bấm **Xác nhận xong** và xác nhận trong hộp.

→ Thẻ sang "Xong" ở cả hai máy. PR trên GitHub vẫn mở: app không tự gộp.

C17. Một người mở **Lịch sử** của thẻ.

→ Đủ các lần tạo, sửa, chuyển, bắt đầu làm, gửi link PR, review; mỗi dòng có đúng người và giờ.

**Sai thì ghi thêm:** hai máy hiện khác nhau ở đâu, và số giây một máy chờ mới thấy thay đổi của máy kia.

**Dọn sau khi thử:** cả hai bấm **Ngắt trạm** ở Settings › Trạm. An gỡ trạm theo `HUONG-DAN.md`, bỏ luật tường lửa đã thêm, rồi xoá thư mục dữ liệu và thư mục sao lưu của lần thử. Đóng PR thử.

## C.4. Kết quả

| Mục | Ghi |
|---|---|
| Ngày, người thử | 30/12/2026, Owner thao tác ở cả hai máy |
| Commit của app và của trạm | app cả hai máy: `6f447cd6`; trạm: `6f447cd6` từ C5 tới C17, `b77f2198` (T-17-72, #853) ở C7 lần hai |
| Windows máy 1, máy 2 | máy 1: Windows 11 Pro, 10.0.26300, tài khoản miền công ty; máy 2: Windows 10 Pro, 10.0.19045 |
| Số phút từ lúc máy Bình bắt đầu làm tới lúc có PR | 2 phút 19 giây (09:40:11 tới 09:42:30): 39 giây tới bước duyệt, 1 phút 24 giây chờ người duyệt, 16 giây tạo PR |
| Token đã dùng / trần | 28 537 / 500 000 |

| Bước | Tiêu chí | Kết quả |
|---|---|---|
| C1 – C4 | Chuẩn bị, cài app | đạt ở cả hai máy; mạng của máy 1 kiểu miền công ty |
| C5 – C8 | Trạm từ bản cài, tự chạy sau khi bật máy | đạt; C7 đạt ở lần hai, sau khi sửa ở T-17-72 |
| C9 – C10 | Hai máy nối và ghép | đạt |
| C11 – C17 | **AC-17-01** | đạt |

**C7, tự chạy sau khi bật máy (máy 1):**

- **Lần một, bản `6f447cd6`: không đạt.** Windows gọi trạm 8 giây sau khi bật máy, lúc chưa liên lạc được máy chủ miền, và không gọi lại. Phải bật trạm bằng tay để làm tiếp C8 – C17.
- **Lần hai, bản `b77f2198`: đạt.** Trạm tự chạy **1 phút 10 giây** sau khi bật máy, ngay lần gọi đầu. Thành viên, máy, thẻ và lịch sử còn đủ như trước khi khởi động lại; máy 2 tự nối lại.
- Lên bản mới bằng mục "Lên bản mới" của `HUONG-DAN.md`: dữ liệu còn đủ, dấu nhận dạng không đổi, app hai máy tự nối lại.
- Dừng trạm bằng hai lệnh trong hướng dẫn rồi chờ hơn 6 phút: trạm không tự bật lại.
- Máy 1 chỉ có ổ C nên bản sao lưu đặt cùng ổ với dữ liệu, chỉ dùng cho lần thử.

**Ghi nhận ở máy 2:**

- App cài đè lên dữ liệu cũ từ giữa tháng 12: dữ liệu được nâng lên bản mới, hai project cũ vẫn còn.
- PR chỉ sửa `gia.js` và `test.js`, đúng yêu cầu của thẻ.
- Thẻ ở "Chờ review" vẫn ghi "đang ở bước pr". Sửa ở T-17-74.

**Đạt M4** khi C11 – C17 đạt trọn, không phải sửa dữ liệu bằng tay hay khởi động lại.
