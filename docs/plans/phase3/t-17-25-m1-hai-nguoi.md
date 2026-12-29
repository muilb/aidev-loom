# T-17-25: M1, thử tay trên một máy, hai người

> Mốc M1 (plan F17 §1): hai người dùng chung một bảng cho việc **tự làm**, chưa có agent.
> Trạng thái: **đã viết bước thử, chưa chạy**. Chạy khi các màn Bảng việc và phần nối trạm cùng có trên `int/p3-board`.
> Chữ trên nút ghi theo bản tiếng Việt. Màn hình khác chữ ở đây thì ghi lại, đừng đoán.

Hai người là hai cửa sổ app trên cùng một máy, mỗi app một `AIDEV_HOME`: **An** và **Bình**. Người giữ trạm là một cửa sổ PowerShell.

## 0. Chuẩn bị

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

4. Ghi commit đang thử (`git rev-parse --short HEAD`) và bản Windows vào bảng ở §9.

Không dùng tên thật, địa chỉ thật hay repo thật. Không commit ảnh màn hình, log, mã mời hay khoá.

## 1. Mở trạm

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

## 2. Mở hai app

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

## 3. Nối trạm (AC-17-20, AC-17-35)

12. App An, bấm `Ctrl+6` → màn Bảng việc hiện hướng dẫn "Nối app với trạm của nhóm". Bấm **Mở Settings › Trạm**.
13. Nhập địa chỉ `https://127.0.0.1:7443`, bấm **Đọc dấu nhận dạng** → app hiện dấu của trạm và **chưa** cho nhập mã mời.
14. Bấm **Không khớp** → app báo "Chưa nối và chưa gửi gì tới trạm…".
15. Đọc lại dấu, so từng nhóm với bước 6 (dòng lệnh in liền 64 ký tự), bấm **Khớp, xác nhận dấu này**. Nhập mã của An và tên máy "Máy An", bấm **Nối trạm** → trạng thái "Đã nối", tên trên trạm là An.
16. App Bình: nối trạm bằng **mã của An** → bị từ chối, "Mã mời sai, đã dùng hoặc đã hết hạn…". Nhập mã của Bình, tên máy "Máy Bình" → "Đã nối".
17. Thoát hẳn app An (kể cả ở khay hệ thống) rồi mở lại như bước 8 → tự nối, không hỏi lại dấu hay mã.

## 4. Ghép project (AC-17-24)

18. App An, Projects › Tổng quan của `web-shop`, ô "Bảng việc của nhóm": chọn **Tạo project mới trên trạm**, mã `WS`, tên `web-shop`, bấm **Tạo và ghép** → "Đã ghép với web-shop (WS) trên trạm."
19. App Bình, cùng chỗ đó → app **gợi ý** `web-shop (WS)` vì cùng địa chỉ repo, dù một bên là https và một bên là ssh, nhưng chưa ghép. Mở màn Bảng việc: vẫn báo project chưa ghép.
20. Bình bấm **Ghép** → mở được bảng. Thoát hẳn rồi mở lại app Bình → vẫn ghép, không hỏi lại.

## 5. Một thẻ tự làm, từ Backlog tới Xong

21. An bấm **Mở sprint…**, tên `Sprint 1`, chọn ngày, bấm **Mở sprint** → bên Bình thấy sprint này, không phải tải lại.
22. An bấm **+ Thêm việc**, tạo thẻ chỉ có tiêu đề "Thêm nút xuất CSV" → thẻ `WS-1` ở Backlog, bên Bình cũng thấy.
23. An chọn **Chuyển sang › Sẵn sàng** → bị từ chối, app liệt kê đúng các mục còn thiếu.
24. An sửa thẻ: thêm yêu cầu, hai điều kiện xong, cỡ S, cách làm **Tự làm**, người phụ trách **Bình**. Chuyển sang "Sẵn sàng" → được.
25. Ở app An, mở `WS-1` → không có nút **Bắt đầu**, vì An không phụ trách.
26. Bình mở `WS-1`, bấm **Bắt đầu** → thẻ sang "Đang làm", ghi Bình và "Máy Bình". Màn Sessions của Bình **không** có session mới.
27. Bình dán `https://git.example.test/nhom/web/pull/1` vào **Link PR**, bấm **Chuyển sang "Chờ review"** → thẻ sang "Chờ review". Bên Bình ghi cần thành viên khác xác nhận, không có nút **Xác nhận xong**.
28. An mở thẻ, bấm **Xác nhận xong** rồi xác nhận trong hộp → thẻ sang "Xong" ở cả hai app.
29. Mở **Lịch sử** của thẻ → đủ các lần tạo, sửa, chuyển, bắt đầu, gửi link PR, review; mỗi dòng có người và giờ.

## 6. Trả lại, cần sửa, sửa trùng, kéo thẻ (AC-17-29)

Tạo thêm ba thẻ đủ mục, cỡ S, **Tự làm**, đưa sang "Sẵn sàng": `WS-2` và `WS-3` do Bình phụ trách, `WS-4` do An phụ trách.

30. Bình bắt đầu `WS-2`, rồi bấm **Trả lại** và ghi lý do → thẻ về "Sẵn sàng", lý do có trong lịch sử.
31. Bình bắt đầu `WS-3`, dán link PR. An bấm **Cần sửa**, để trống lý do → không gửi được. Ghi lý do rồi gửi → thẻ về "Sẵn sàng", có mục "Phần cần sửa".
32. Hai người cùng mở form sửa `WS-4` và cùng sửa **Yêu cầu**. An lưu trước, Bình lưu sau → Bình bị từ chối, thấy bản mới cạnh chữ mình vừa viết; chữ của Bình không mất. Chọn một bản rồi lưu được.
33. Đổi thứ tự hai thẻ trong một cột: một lần bằng chuột, một lần chỉ bằng bàn phím qua menu **Chuyển sang** → bên kia thấy đúng thứ tự mới.
34. Bình viết một bình luận ở `WS-4` → An thấy, có tên Bình.

## 7. Mất kết nối và đổi chứng chỉ (AC-17-21, R24)

35. Cửa sổ 1, bấm `Ctrl+C` để dừng trạm → hai app hiện "Đang mất kết nối tới trạm.", bảng chỉ xem và có giờ cập nhật cuối. Các nút đổi thẻ không gửi được gì.
36. Khi trạm còn tắt, mở một chat trong app An → chat và các màn khác vẫn dùng được.
37. Chạy lại trạm như bước 6 → hai app tự nối lại, không phải bấm gì. Ghi số giây.
38. Dừng trạm, chạy lệnh dưới rồi chạy lại trạm:

    ```powershell
    pnpm --filter @aidev/station station cert renew --data "$m1\tram"
    ```

    → Hai app **không** nối, báo trạm dùng chứng chỉ khác, và không có nút bỏ qua.

39. App An, Settings › Trạm, bấm **Đọc dấu mới của trạm**, so với dấu mới rồi xác nhận → "Đã nối", không cần mã mời. Làm tương tự ở app Bình.

## 8. Đóng sprint, thu hồi máy, tiếng Nhật (AC-17-17, AC-17-25)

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

**Dọn sau khi thử:** thoát hẳn hai app, dừng trạm, đóng ba cửa sổ PowerShell, rồi xoá thư mục `aidev-m1` trong `%TEMP%`.

## 9. Kết quả

| Mục | Ghi |
|---|---|
| Ngày, người thử | |
| Commit `int/p3-board` | |
| Windows | |

| Bước | Tiêu chí | Kết quả |
|---|---|---|
| 5 – 11 | Trạm chạy, hai app song song | chưa thử |
| 12 – 17 | AC-17-20, AC-17-35 | chưa thử |
| 18 – 20 | AC-17-24 | chưa thử |
| 21 – 29 | M1: thẻ tự làm tới "Xong" | chưa thử |
| 30 – 34 | AC-17-29; R9, R22 | chưa thử |
| 35 – 39 | AC-17-21; R24 | chưa thử |
| 40 – 42 | AC-17-17, AC-17-25; NFR-10 | chưa thử |

**Đạt M1** khi bước 21 – 29 đạt trọn, không phải sửa dữ liệu bằng tay hay khởi động lại. Bước khác không đạt thì ghi số bước, điều đã thấy và điều mong đợi; mỗi lỗi thành một task mới.

## 10. Không thử ở đây

- Việc giao cho agent, nhận việc, tự lấy việc: M2 (T-17-34) và M3.
- "Mất liên lạc" sau 30 phút (AC-17-28): có test tự động với đồng hồ giả.
- Hai máy thật và bản cài trạm: T-17-44 (AC-17-01).
