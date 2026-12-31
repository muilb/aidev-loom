# F01 — Sidebar session dạng cây
Trạng thái: approved (Owner duyệt 2026-12-09, gồm ngoại lệ chat ở R6; §7 chia AC theo phase theo kế hoạch Phase 1, Owner duyệt cùng ngày; R8 nhãn Huỷ, §6 `SessionNode` thêm `stateReason`, `resumable`, Owner duyệt 2026-12-10; R2 chat chỉ ở mục Chats, không trong cây project (B1 chạy thử Phase 1), Owner chốt 2026-12-14; R2 dòng gợi ý dưới thư mục project trống, Owner chốt chữ 2026-12-15; R6 lý do chờ cả cho `running` đang chờ lượt agent, Owner chốt 2026-12-18; R1, R7, §5 bộ lọc một dòng, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R1, R3b, R10, §5 nút "Session mới" và nút luôn hiện, Owner duyệt mẫu 2026-12-29; R7, AC-01-15 cột hẹp thì xuống dòng, chờ Owner duyệt khi merge PR)   Phase: 1   Liên quan: NFR-02, NFR-03, NFR-09, F02, F03, F10, F11, F12, F16

## 1. Mục tiêu
Một chỗ duy nhất để thấy mọi session, nhóm theo project, cha–con lồng nhau, biết ngay session nào cần mình. Bố cục theo ảnh tham khảo. Đây là sidebar của màn **Sessions** trong khung ứng dụng (F16).

## 2. Phạm vi
- Trong: cây session, thư mục project (thao tác nhanh, badge sức khoẻ), lọc, tìm, menu chuột phải, phím trong phạm vi cây, chỉ báo trạng thái.
- Ngoài: kéo-thả sắp xếp tuỳ ý, thư mục do người dùng tự tạo (v1 thư mục = project).

## 3. User story
- Là người dùng, tôi muốn thấy session theo project và session con nằm dưới session cha, để biết công việc điều phối đang tới đâu.
- Là người dùng, tôi muốn thấy ngay session nào đang chờ tôi, để không làm chậm agent.

## 4. Hành vi
- R1. Thứ tự từ trên xuống: tiêu đề **Sessions** (nút **Session mới**, cùng dòng) → bộ lọc (R7) → mục **Chats** → session không thuộc project (mới nhất trên cùng) → các thư mục project (theo tên) → dòng **"+ Thêm project"** (mở luồng thêm project, F12 R1).
- R2. Mục **Chats** mở danh sách chat (F04 R8) ở khung chính; không bung trong sidebar.
  - **Chat chỉ có ở mục Chats**, không bao giờ nằm trong cây: kể cả chat gắn project cũng không hiện dưới thư mục
    project hay trong nhóm session không thuộc project. `session.tree` chỉ trả số chat (`chats: count`, §6).
  - Thư mục project (R3, R4) chỉ chứa session workflow. Project chỉ có chat thì thư mục không có session con.
  - Thư mục project bung mà không có session nào (và không còn trang "Xem thêm") hiện một dòng mờ ngay dưới:
    "Chưa có session · chat ở mục Chats" (JA: "セッションはまだありません · チャットは「チャット」にあります"). Dòng này
    không bấm được, không có menu; `→` từ thư mục xuống dòng này, `←` quay về thư mục.
  - Thao tác trên chat (đổi tên, lưu trữ) làm ở danh sách Chats (F04 R8), không qua menu R8 của cây.
- R3. Thư mục project: bung/thu gọn, nhớ trạng thái giữa các lần mở app. Icon thư mục mở/đóng. Chọn thư mục → project đó thành project đang chọn (F16 R5).
- R3b. **Thao tác trên thư mục project**:
  - Nút luôn hiện, không đợi hover: `+` (Session mới cho project này), `⚙` (mở màn Projects ở project này).
  - **Badge ⚠** (luôn hiện khi có, F12 R22): cần tin cậy lại, cần cập nhật aidev (`requires`), base có thể cũ (fetch lỗi), thiếu danh tính git. Tooltip liệt kê lý do; bấm → màn Projects đúng tab.
  - Menu chuột phải: Session mới, Mở project trong cửa sổ mới (F16 R23), Cài đặt project, Mở Memory, Mở thư mục repo, Fetch lại, Gỡ project (F12 R4, có xác nhận).
- R4. Trong thư mục: session gốc (không có cha) sắp theo `updatedAt` giảm dần. Session con thụt vào một mức dưới cha, bullet nhỏ hơn, sắp theo `seq` tăng dần (thứ tự fanout).
- R5. Nhãn session = `title`.
  - Mặc định `title` = dòng đầu của yêu cầu (F02 R9), ví dụ "Thêm validate email".
  - Session con mặc định = phần tử fanout (`auth`).
  - Nhãn dài cắt bằng `…`. Tooltip hiện tiêu đề đầy đủ + tên workflow.
- R6. Chỉ báo trạng thái: **hình dạng** là chính, màu chỉ bổ trợ (NFR-09):

  | Trạng thái | Ký hiệu | Màu |
  |---|---|---|
  | `queued` | ◌ | xám |
  | `running` | ▶ (nhịp nhẹ) | xanh |
  | `waiting` (cần bạn) | ● | **cam** |
  | `paused` | ⏸ | xám |
  | `succeeded` | ✓ | xanh lá nhạt |
  | `failed` | ✕ | đỏ |
  | `cancelled` | ⊘ | xám |

  - **Ngoại lệ chat** (F04 R2b): chat ở `waiting(input)` giữa hai lượt là "rảnh" — ký hiệu `○` xám, không tính là cần bạn.
  - Session cha có con đang cần người → cha hiện thêm chấm cam nhỏ ở cuối dòng.
  - `queued`: tooltip hiện **lý do chờ** — hết slot (`maxParallel` / `maxPerProject`), giới hạn `max_parallel` của fanout (02 §14.1).
  - `running` mà bước đang chờ lượt agent (hàng `maxConcurrent` của provider hoặc chờ 429): tooltip hiện cùng chuỗi lý do "Chờ lượt <provider>" / giới hạn tốc độ, lấy từ `queueReason` (02 §5, §11; Owner chốt 2026-12-18). Được lượt → hết lý do.
  - `running` mà bước check đang chờ khoá `exclusive`: tooltip hiện "Chờ check `<tên>` của session #<seq>", Self-test của project đang giữ khoá thì "của lần Self-test" (02 §6.1, F08 R2b; T-08-17). Được khoá hoặc bị huỷ → hết lý do.
  - Trình đọc màn hình đọc tên trạng thái, không đọc ký hiệu.
- R7. Bộ lọc nằm trên một dòng: Tất cả, Cần tôi, Đang chạy; Lỗi và Đã lưu trữ ở nút "⋯". Cột hẹp không đủ chỗ cho chữ thì xuống dòng, không cắt chữ. Đang lọc theo mục trong "⋯" thì nút đó hiện tên mục. Ô tìm theo tiêu đề / yêu cầu / tên workflow (lọc phía engine, `session.tree({filter})`).
- R8. Menu chuột phải: Đổi tên, Ghim, Lưu trữ, Huỷ (khi chạy — `session.cancel`, hộp xác nhận như F03 R8), Chạy lại (mở hộp thoại Session mới điền sẵn cùng workflow + yêu cầu + tham số; có file đính kèm thì theo F18 R20), Mở trong cửa sổ mới (F16 R12), Mở thư mục worktree, **Mở PR** (khi đã có PR), **Sao chép tên branch** (`aidev/<user>/…`, F10 R1), Sao chép yêu cầu. Thao tác huỷ/lưu trữ có xác nhận nếu session đang chạy.
- R9. Session ghim: hiện đầu thư mục của nó.
- R10. Nút **Session mới** ở đầu cột: mở hộp thoại Session mới (F02) với project đang chọn. Cột hẹp thì nút chỉ còn icon, vẫn có tên cho trình đọc màn hình.
- R11. Cây phân trang: mỗi thư mục tải tối đa 50 session gốc, "Xem thêm" ở cuối.
- R12. Cập nhật realtime qua subscribe `sessions`; không poll.

## 5. Giao diện
```
┌ Sessions    [+ Session mới] ┐
│ Tất cả  Cần tôi  Đang chạy ⋯│
│ [Chats]                     │
│ ○ Hỏi về cấu trúc repo      │
│ ▾ web-shop        ⚠  ⚙  +   │  ← ⚠: cần tin cậy lại; ⚙ + luôn hiện
│   ✓ Thêm validate email     │
│   ▶ Viết unit test        ● │  ← chấm cam: có con đang cần bạn
│      ✓ auth                 │
│      ● billing              │
│      ◌ report               │  ← tooltip: "Chờ slot (2/2 đang chạy)"
│   ✕ Sửa lỗi ABC-123         │
│ ▸ api-server                │
│ + Thêm project              │
└─────────────────────────────┘
```
Bàn phím trong cây (khi cây có focus): `↑/↓` di chuyển, `←/→` thu gọn/bung, `Enter` mở, `F2` đổi tên, `Shift+F10` hoặc phím Menu mở menu chuột phải. Phím toàn cục (`Ctrl+N`, `Ctrl+Shift+N`, `Ctrl+F`…) theo F16 R13.

## 6. Dữ liệu và API
- Query `session.tree({filter, projectId?, cursor})` → `{chats: count, loose: SessionNode[], projects: [{project, roots: SessionNode[], nextCursor}]}`. `SessionNode = {id, title, workflowTitle, state, stateReason?, resumable, waitingFor, queueReason?, childCount, needsYouDescendant, pinned, updatedAt, branch?, prUrl?, children?}`; mỗi project kèm `health = {trustRequired, requiresUpdate, fetchStale, identityMissing}` (F12 R22).
- Command: `session.rename / pin / archive / cancel`, `session.create` (chạy lại).
- Subscribe `sessions`.

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01, 05, 06, 08, 09, 11, 12, 14; một phần AC 07 (Đổi tên, Ghim, Lưu trữ, Huỷ, Mở trong cửa sổ mới, Sao chép yêu cầu — các mục còn lại Phase 2). Phase 2: AC 03, 04, 07 (đủ), 10, 13. Phase 3: AC 15. Phase 4: AC 02.

- AC-01-01: Given 2 project và 1 session không có project, When mở app, Then sidebar hiển thị đúng thứ tự R1.
- AC-01-02: Given session cha có 3 con, Then 3 con hiện thụt một mức dưới cha theo `seq` tăng dần.
- AC-01-03: Given một con chuyển `waiting`, When không reload, Then trong ≤ 1 s chấm của con và chấm phụ của cha chuyển cam.
- AC-01-04: Given lọc "Cần tôi", Then chỉ hiện session `waiting` và cha của chúng (để giữ ngữ cảnh cây).
- AC-01-05: Given thư mục có 120 session gốc, Then tải 50, "Xem thêm" tải 50 tiếp; không request nào trả quá 50 gốc.
- AC-01-06: Given session đang chạy, When chọn Lưu trữ, Then hỏi xác nhận; đồng ý → session bị huỷ rồi lưu trữ.
- AC-01-07: Toàn bộ thao tác R8 làm được chỉ bằng bàn phím.
- AC-01-08: Thu gọn thư mục, khởi động lại app → vẫn thu gọn.
- AC-01-09 (NFR-02): 1 000 session → lọc theo từ khoá trả kết quả < 100 ms.
- AC-01-10: Project cần tin cậy lại → thư mục hiện ⚠, tooltip nêu lý do; bấm ⚠ → màn Projects, tab Tổng quan của project đó.
- AC-01-11: `maxParallel` 2 đang đầy, tạo session thứ 3 → ký hiệu ◌, tooltip "Chờ slot (2/2 đang chạy)"; khi được chạy → ▶ trong ≤ 1 s.
- AC-01-12: Chế độ thang xám (giả lập mù màu trong E2E) → vẫn phân biệt được 7 trạng thái bằng ký hiệu.
- AC-01-13: Session đã có PR → menu có "Mở PR" (mở trình duyệt mặc định với URL `https://`) và "Sao chép tên branch" chép đúng `aidev/<user>/<seq>-<slug>`.
- AC-01-14: "+ Thêm project" ở cuối cây mở luồng thêm project; thêm xong, thư mục mới xuất hiện theo thứ tự tên và thành project đang chọn.
- AC-01-15 (R7): Cột rộng 200 px, tiếng Việt và tiếng Nhật → đọc được trọn chữ của "Tất cả", "Cần tôi", "Đang chạy"; không đủ chỗ thì nút xuống dòng.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Thư mục tự tạo gom nhiều project: không có ở v1.
