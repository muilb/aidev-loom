# Phase 2: checklist demo trên Windows (M3)

> Demo cuối phase theo [kế hoạch Phase 2](README.md) §3 và §6. Owner chạy trên máy Windows và quyết đạt hay không; Ra Soat chuẩn bị
> và ghi kết quả. Đi qua đúng 5 tiêu chí thoát, với Claude, Codex và Jev thật. Dự kiến 20 đến 30 phút, có tốn hạn mức.

## Kết quả demo (Owner, 2026-12-28)

**Owner chốt M3 đạt ngày 2026-12-28** (trong chat với Ra Soat): Phase 2 đạt tiêu chí thoát, phần Codex thử lại sau.

Owner tự chạy từ 16:11 đến 16:22 trên máy Windows, bản đóng gói từ `int/p2-2a` @ `25a759b0`, model mặc định của app, Jev thật
(`jev-1.14.0`), repo GitHub private dùng riêng cho demo. Ra Soat đối chiếu bằng cách đọc DB và log của app demo, không sửa gì.

| Tiêu chí | Kết quả | Căn cứ |
|---|---|---|
| 1. `implement` chạy tới PR | **đạt** | Đủ 8 bước qua lần đầu; Owner duyệt plan và thay đổi; PR thật được tạo, đúng 2 file, có nhãn `aidev`. Xong sau khoảng 2 phút |
| 2. Chat chọn Claude hoặc Codex | **Claude đạt; Codex chưa kiểm lại** | Đổi `sonnet` → `haiku` → `sonnet` trong một chat, mỗi lượt đúng model và nhớ nội dung trước. Codex dựa vào lần chạy thật ngày 23/12 ([T-06-34](t-06-34-codex-that.md)), trên bản cũ hơn |
| 3. Mọi INV có test | **đạt** | INV-01 đến INV-21 đều có test; `gates (windows-latest)` xanh trên `25a759b0` |
| 4. Fake agent và fake decision đi mọi nhánh | **đạt** | Cùng job trên; `e2e` của commit này xanh 63/63 ca |
| 5. `decide` với Jev thật và nhánh dự phòng | **đạt** cả bốn ca | Bảng dưới |

| Ca của tiêu chí 5 | Nguồn quyết định | Bước đã chạy |
|---|---|---|
| Jev tắt | dự phòng (`disabled`) | `do-feature` |
| Jev bật, yêu cầu sửa tài liệu | Jev, nhãn `docs` | `do-docs` |
| Jev bật, yêu cầu sửa lỗi | Jev, nhãn `bugfix` | `do-bugfix` |
| Jev bật nhưng thiếu khoá | dự phòng (`error`) | `do-feature` |

- Không gặp lỗi nào trong buổi demo.
- **Còn nợ:** thử lại chat với Codex thật trên bản mới, khi Codex dùng được trên máy Owner. Owner chốt M3 không chờ phần này.

## Kết quả chạy trước (Ra Soat, 2026-12-28)

Bản đóng gói từ `int/p2-2a` @ `953989d4` cộng bản sửa Jev của PR #683, Claude `haiku`, dữ liệu tạm.

| Tiêu chí | Kết quả chạy trước |
|---|---|
| 1. `implement` chạy tới PR | **đạt** với remote trên máy: đủ 8 bước, commit có trailer, branch đã đẩy. **Chưa thử** tạo PR thật trên GitHub |
| 2. Chat chọn Claude hoặc Codex | Claude **đạt**. Codex **chưa đạt**: 401, khoá đăng nhập trên máy đã bị vô hiệu |
| 3. Mọi INV có test | **đạt**: INV-01 đến INV-21 đều có test, `trace-check --phase 2` xanh |
| 4. Fake agent và fake decision đi mọi nhánh | **đạt**: 40 test của `implement` và `decide` xanh |
| 5. `decide` với Jev thật và nhánh dự phòng | **đạt** cả bốn ca: tài liệu, sửa lỗi, tắt Jev, thiếu khoá |

## 0. Chuẩn bị

- [ ] PR #683 đã vào `int/p2-2a`; CI Windows và `e2e` xanh trên commit đem demo; bản app đóng gói từ code của commit đó.
- [ ] Codex đăng nhập lại được. Thanh trạng thái hiện `codex ok` chỉ cho biết có đăng nhập, không cho biết khoá còn dùng được.
- [ ] Mở app với thư mục dữ liệu trống. Thanh dưới hiện `claude ok · codex ok`.
- [ ] `+ Thêm project` → chọn repo demo → đọc lệnh check → `Tin cậy project này`.
- [ ] Projects › Workflows: ở `phan-loai`, `Xem và tin cậy` → đọc → `Tin cậy workflow này`.
- [ ] Projects › Bảo mật: bật `Cho phép dùng provider không ép được phạm vi đọc (Codex)`. Khi bật, Codex đọc được cả file ngoài repo.

## 1. `implement` chạy tới PR

- [ ] Session mới → `Thực hiện một thay đổi`, bật `Duyệt plan trước khi code`. Yêu cầu: `Thêm hàm multiply(a, b) vào src/math.js,
      trả về a * b, và thêm assert cho multiply vào test/math.test.js.`
- [ ] Session dừng ở `Duyệt plan`: đọc plan, bấm `Duyệt`.
- [ ] Các bước `code`, `commit`, `test` qua; dừng ở `Duyệt thay đổi`. Bấm `Xem diff`, `Xem kiểm tra`, rồi `Duyệt`.
- [ ] Session `Hoàn thành`. Remote trên máy: màn hình ghi đã đẩy branch và không có PR vì remote không phải GitHub. Remote GitHub: có
      nút `Mở PR`, bấm vào thấy PR thật.

## 2. Chat chọn Claude hoặc Codex

- [ ] Chat mới trong project, chọn Claude, hỏi: `Repo này có những hàm nào?`
- [ ] Đổi sang Codex ngay trong chat, hỏi: `Tóm tắt trao đổi trên.` Codex trả lời, biết nội dung trước đó.
- [ ] Đổi lại Claude, hỏi: `Bạn là model nào, và tôi vừa hỏi gì?` Claude nhớ ngữ cảnh, không nhận nhầm câu trả lời của Codex.

## 3 và 4. INV có test, engine giả đi mọi nhánh

- [ ] Xem CI của commit đem demo: job `gates (windows-latest)` xanh (gồm `trace-check --phase 2` và toàn bộ test).

## 5. Jev rẽ nhánh

Dùng workflow `Demo: Jev phân loại yêu cầu`, ngưỡng 0,8, dự phòng là nhánh `feature`.

- [ ] Jev đang tắt, yêu cầu `Sửa lỗi chính tả trong README, không đổi code.` → chỉ `do-feature` chạy.
- [ ] Projects › Agent: `Bật Jev cho project này` (yêu cầu và diff của repo demo được gửi tới Jev). Chạy lại đúng yêu cầu đó → chỉ
      `do-docs` chạy.
- [ ] Yêu cầu `Hàm add trả sai kết quả khi truyền chuỗi "2" và "3": ra "23" thay vì 5. Sửa lại cho đúng.` → chỉ `do-bugfix` chạy.
- [ ] Thoát app, mở lại không có khoá Jev, chạy yêu cầu đầu tiên → chỉ `do-feature` chạy, session không lỗi.

## 6. Ghi kết quả

- [ ] Lỗi gặp phải: ghi tên session, bước, chữ trên màn hình; Ra Soat ghi vào file này.
- [ ] Owner quyết từng tiêu chí và M3; sau đó là buổi review phase (README của v2 §6.3).
