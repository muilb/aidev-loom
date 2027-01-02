# F16 — Khung ứng dụng và điều hướng
Trạng thái: approved (Owner duyệt 2026-12-09, gồm §4.8; §7 chia AC theo phase theo kế hoạch Phase 1, Owner duyệt cùng ngày; bảng màn Memory sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R20 ghi nguồn đếm của banner, R17 số session ở khay, Owner duyệt 2026-12-10; R22, AC-16-17, AC-16-18 theo T-16-38, Owner đồng ý 2026-12-25, duyệt khi merge PR; §4.9 cửa sổ theo project (R23–R28, AC-16-19 … AC-16-25), Owner duyệt 2026-12-25; §4.10 R29, AC-16-26 engine dừng giữa chừng (T-04-35), Owner chốt 2026-12-27, duyệt khi merge PR; R2 sidebar của Memory, thêm R31, AC-16-28 bề rộng nội dung, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR; R29, AC-16-26 thêm trường hợp engine cũ không dừng được (T-16-44), Owner giao 2026-12-27, duyệt khi merge PR; R30, AC-16-27 mở cửa sổ phóng to (T-16-46), Owner giao 2026-12-28, duyệt khi merge PR; R18 ghi câu hỏi về bản nháp thuộc Phase 3, theo review PR #680, chờ Owner duyệt khi merge PR; §2, R2, R5, R13, R24 màn Bảng việc theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, chờ Owner duyệt câu chữ khi merge PR; R5 thanh trạng thái hiện project của bảng đang xem, Owner chốt 2026-12-29; R31 thêm màn nhận việc và khung chi tiết thẻ của Bảng việc, Owner chốt 2026-12-29 sau khi xem ảnh; câu về chat ở AC-16-26 sửa cho khớp app, chờ Owner duyệt khi merge PR; R29, AC-16-29 dữ liệu do bản app mới hơn ghi (T-16-72), Owner duyệt câu chữ 2027-01-02; §4.11 R32, AC-16-30 … AC-16-32 chép dữ liệu trước khi nâng cấu trúc (T-16-73), Owner đồng ý 2027-01-01, duyệt câu chữ 2027-01-02; R32 câu báo đang chép tính cả lúc nâng (T-16-89), Owner duyệt câu chữ 2027-01-02; R6, R17, R19, R21, §4.12 (R33), AC-16-33 … AC-16-35 app trên Ubuntu (ADR-049), Owner chốt hướng và duyệt câu chữ 2027-01-02 (chat Claude Duet))   Phase: 1   Liên quan: NFR-03, NFR-04, NFR-05, NFR-06, NFR-09, NFR-10, F01, F03, F04, F05, F09, F12, F13, F15

## 1. Mục tiêu
Một khung cố định cho mọi màn của app: biết mình đang ở đâu, vào được mọi màn từ một chỗ, thấy ngay việc đang chờ mình và tình trạng hệ thống (slot, provider, Jev, mức cô lập). Phím tắt toàn cục khai báo ở một nơi duy nhất để không trùng nhau.

## 2. Phạm vi
- Trong: thanh icon, sidebar, khung chính, thanh trạng thái; 6 màn + hàng "Cần bạn" (Phase 3 thêm màn Bảng việc, F17); project đang chọn; phím tắt toàn cục; lùi/tiến; khôi phục bố cục; cửa sổ hẹp; cửa sổ phụ cho một session; cửa sổ riêng cho một project; điều hướng từ thông báo OS; đóng cửa sổ / thoát app khi còn session đang chạy, khay hệ thống.
- Ngoài: nhớ vị trí và kích thước cửa sổ trên màn hình, một cửa sổ cho nhiều project tự chọn, nhiều tab session trong một cửa sổ, chia đôi màn hình, kéo thả tuỳ biến bố cục, command palette (`Ctrl+K`) — để sau v1.

## 3. User story
- Là người dùng, tôi muốn chuyển giữa Sessions, Workflows, Projects, Memory, Audit, Settings bằng một cú bấm hoặc một phím.
- Là người dùng, tôi muốn luôn thấy có bao nhiêu việc đang chờ tôi và nhảy tới việc cũ nhất.
- Là người dùng, tôi muốn liếc thanh dưới cùng là biết có bao nhiêu session đang chạy, provider nào chưa đăng nhập, Jev có bật không.
- Là người dùng làm hai project cùng lúc, tôi muốn mỗi project một cửa sổ để đặt cạnh nhau, không phải chuyển qua lại trong cây.

## 4. Hành vi

### 4.1 Bố cục
- R1. Bốn vùng: **thanh icon** (trái, cố định 48 px) · **sidebar** (nội dung theo màn) · **khung chính** · **thanh trạng thái** (dưới cùng, một dòng).
- R2. **Thanh icon** từ trên xuống, mỗi icon có tooltip (VI/JA) và dấu màn đang mở. Mặc định chỉ icon; Settings › Chung có tuỳ chọn "Hiện nhãn dưới icon" (F12 R13):

  | Icon | Màn | Sidebar | Khung chính |
  |---|---|---|---|
  | Sessions (mặc định) | Sessions | Cây session (F01) | Session đang mở (F03), danh sách chat (F04), trang trống có nút "Session mới" |
  | Workflows | Workflows | Danh sách workflow theo nguồn (F05 R1) | Editor + xem trước + dry-run (F05) |
  | Projects | Projects | Danh sách project kèm badge (F12 R22) | Chi tiết project theo tab (F12 R23) |
  | Memory | Memory | Danh sách mục, kèm ô tìm và bộ lọc: loại, tag, trạng thái, "cần xác minh", "mâu thuẫn", "có thể bỏ", "mồ côi" (F15 R55) | Mục đang chọn / ghi nhớ tạm / thử truy xuất / chất lượng & chi phí (F15) |
  | Audit | Audit | Bộ lọc: project, session, loại event, actor, thời gian (F13 R5) | Event, usage, xác minh chuỗi (F13) |
  | Bảng việc (Phase 3) | Bảng việc | Project, sprint, bộ lọc "Việc của tôi" (F17 §5) | Bảng năm cột, chi tiết thẻ; chưa nối trạm thì hướng dẫn nối (F17) |
  | *(dưới cùng)* **Cần bạn** + badge số | Cần bạn | — (ẩn sidebar) | Hàng approval / input / quyết định chờ người, cũ nhất trước (R6) |
  | *(dưới cùng)* Settings | Settings | Danh mục: Chung · Agent · Jev · Giới hạn · Bảo mật · Trạm (Phase 3) | Cài đặt **cấp app** (F12 §4.2–4.6) |

- R3. Sidebar kéo rộng 200–480 px, ẩn/hiện được; nhớ độ rộng và trạng thái ẩn theo từng màn.
- R4. Mỗi màn nhớ vị trí của nó (session đang mở, workflow đang sửa, tab project, bộ lọc) khi chuyển qua màn khác rồi quay lại.

### 4.2 Project đang chọn
- R5. Chọn một thư mục project hoặc một session trong cây (F01) → project đó thành **project đang chọn**.
  - Workflows, Projects, Memory, Audit, Bảng việc mở theo project đang chọn; mỗi màn có ô đổi project riêng (đổi ở đó không đổi project đang chọn).
  - Hộp thoại Session mới dùng project đang chọn (F02 R1).
  - Thanh trạng thái hiện tên project đang chọn. Riêng khi đang mở màn Bảng việc thì hiện project của bảng đang xem.
  - Không có project nào → các màn theo project hiện trang trống có nút "Thêm project".

### 4.3 Cần bạn
- R6. Badge = số approval + input + quyết định `on_uncertain: human` đang `pending` (subscribe `approvals`), cập nhật ≤ 1 s.
  - Màn Cần bạn: mỗi dòng gồm loại (duyệt plan / duyệt thay đổi / override policy / input / quyết định), session, project, thời gian chờ, hạn (nếu có). Bấm → mở session ở màn Sessions, cuộn tới đúng thẻ.
  - Cùng số đếm hiện trên icon app: taskbar Windows (overlay badge), thanh Dock của Ubuntu. Màn hình nền không hỗ trợ số trên icon thì bỏ qua, số ở thanh icon vẫn đủ.

### 4.4 Thanh trạng thái
- R7. Từ trái qua phải; mỗi mục bấm được, mở đúng nơi liên quan:

  | Mục | Ví dụ | Bấm → |
  |---|---|---|
  | Slot | `▶ 2/2 chạy · 3 chờ` | Sessions, lọc "Đang chạy" (tooltip: lý do chờ của từng session) |
  | Provider | `claude ok · codex chưa đăng nhập` | Settings › Agent |
  | Giới hạn tốc độ | `claude chờ 429 (40 s)` (chỉ khi có) | Settings › Giới hạn |
  | Jev | `Jev tắt` / `Jev bật · 12 lần hôm nay` / `Jev shadow` | Settings › Jev hoặc Projects › tab Agent |
  | Mức cô lập | `Mức A` (⚠ khi engine đang dừng tiến trình bằng cách dự phòng, F12 R10; cửa sổ hẹp chỉ còn ⚠) | Settings › Bảo mật |
  | Project đang chọn | `web-shop · origin/main 2 phút trước` (⚠ nếu có badge) | Projects › project đó |

- R8. Thanh trạng thái gộp cập nhật tối đa 10 lần/giây (NFR-03); không poll, chỉ subscribe.

### 4.5 Điều hướng
- R9. Lùi / tiến giữa các vị trí đã mở (màn + đối tượng), tối đa 50 mục lịch sử.
- R10. Mở lại app → về đúng màn, session, project đang chọn của lần đóng trước (nếu còn tồn tại).
- R11. Bấm thông báo OS (F09) → đưa app lên trước, mở đúng session và thẻ.
- R12. **Cửa sổ phụ**: menu "Mở trong cửa sổ mới" của một session (F01 R8) → cửa sổ chỉ có khung chính của session đó + thanh trạng thái. Dùng chung kết nối subscribe của app (NFR-03). Hai cửa sổ cùng quyết định một approval → cái sau nhận `conflict` (F09 R9).

### 4.6 Phím tắt toàn cục
- R13. Bảng dưới là nguồn **duy nhất** của phím tắt toàn cục. Feature spec chỉ được khai báo phím **trong phạm vi một vùng đang focus** (ví dụ `A`/`C`/`R` trên thẻ duyệt, F09) và không được dùng các tổ hợp dưới đây.

  | Phím | Hành động |
  |---|---|
  | `Ctrl+N` | Session mới (F02) |
  | `Ctrl+Shift+N` | Mở việc "Cần bạn" cũ nhất (F09 R7) |
  | `Ctrl+1` … `Ctrl+5` | Sessions · Workflows · Projects · Memory · Audit |
  | `Ctrl+6` | Bảng việc (Phase 3, F17) |
  | `Ctrl+,` | Settings |
  | `Ctrl+Shift+U` | Màn Cần bạn |
  | `Ctrl+B` | Ẩn / hiện sidebar |
  | `Ctrl+F` | Tìm trong sidebar của màn hiện tại |
  | `Alt+←` / `Alt+→` | Lùi / tiến (R9) |
  | `F6` / `Shift+F6` | Chuyển focus giữa thanh icon → sidebar → khung chính → thanh trạng thái |

  Đang mở hộp thoại thì các phím này không chạy, để không mở hộp khác hay đổi màn phía sau hộp (T-05-63).

- R14. Danh sách phím tắt nằm trong `contracts` (một bảng dùng chung); test kiểm tra không có tổ hợp nào bị khai báo hai lần, kể cả phím trong phạm vi vùng trùng với phím toàn cục.

### 4.7 Kích thước và truy cập
- R15. Cửa sổ tối thiểu 720 × 480.
  - Rộng < 1 100 px: sidebar chuyển thành lớp phủ, mở bằng `Ctrl+B` hoặc icon màn.
  - Rộng < 800 px: thanh trạng thái chỉ hiện Slot, Cần bạn và ⚠.
- R30. **Mở phóng to**: cửa sổ chính và cửa sổ project (R23) lần nào mở cũng phóng to, kể cả khi mở lại lúc khởi động (R25). Cửa sổ hiện ra đã phóng to, không hiện ở cỡ nhỏ trước.
  - Bỏ phóng to → 1 280 × 800; màn hình nhỏ hơn thì vừa vùng làm việc.
  - Đang phóng to mà thu nhỏ hoặc ẩn đi (R17, R27) rồi hiện lại → vẫn phóng to.
  - Cửa sổ phụ của session (R12) không phóng to, giữ 960 × 720.
- R31. **Bề rộng nội dung** trong khung chính, để màn hình rộng không bỏ trống mà chữ vẫn dễ đọc:

  | Loại nội dung | Bề rộng | Màn |
  |---|---|---|
  | Bảng dữ liệu | Hết khung chính, cột cuối nhận phần rộng thêm | Tab Kiểm tra và Sự kiện (F03), Audit |
  | Bảng số liệu | Hết khung chính, phần rộng thêm chia cho mọi cột theo nội dung; bảng chỉ có ba cột ngắn thì tối đa 700 px | Báo cáo usage |
  | Hai cột | Hết khung chính, tối đa 1 600 px rồi căn giữa | Workflows xem trước (bảng bước, chi tiết bước), Memory (nội dung mục, thông tin mục), các nhóm của Settings |
  | Một cột, căn giữa | Tối đa 1 000 px | Chưa chọn session, Cần bạn; hội thoại theo F03 R15 |
  | Một cột, sát danh mục | Tối đa 1 000 px, đặt ngay cạnh danh mục tab | Projects |
  | Khung chữ phải đọc hết trước khi đồng ý | Tối đa 1 100 px; đoạn hướng dẫn phía trên vẫn ≤ 760 px | Màn nhận việc của Bảng việc (F17 R10) |

  - Chỉ chia hai cột khi cả hai cột có nội dung đáng kể. Settings chia hai cột khi khung chính từ 1 200 px (đo như F03 R3b; ở 1 100 px bảng vai trò của nhóm Agent không đủ chỗ), hẹp hơn thì một cột. Mọi nhóm của Settings cùng một mép trái.
  - Trong cột rộng vẫn giới hạn theo loại: đoạn văn ≤ 760 px; hàng nhãn và điều khiển ≤ 640 px; bảng bước của Workflows ≤ 720 px, phần còn lại cho khung chi tiết; ô nhập số rộng cố định, không giãn theo cột.
  - Khung chi tiết thẻ của Bảng việc (F17 §5) nằm đè lên bảng: rộng 380 px, 480 px khi khung chính từ 1 400 px, 640 px khi so hai bản cạnh nhau.
  - Không áp cho tab Thay đổi (diff dùng hết phần còn lại cạnh cột duyệt) và hộp Session mới.
- R16. Điều khiển hoàn toàn bằng bàn phím, có vòng focus thấy rõ; icon có nhãn cho trình đọc màn hình; mọi trạng thái có hình dạng hoặc chữ đi kèm màu (NFR-09). Mọi nhãn qua i18n (NFR-10); nhãn tiếng Nhật dài hơn không làm vỡ bố cục (kiểm bằng ảnh chụp ở cả hai ngôn ngữ).

### 4.8 Đóng cửa sổ, thoát app
Engine là process con của app (01 §2): app thoát thì engine dừng theo. Các quy tắc dưới giữ cho session không bị dừng ngoài ý muốn.

- R17. **Đóng cửa sổ chính** (nút ✕, `Alt+F4`):
  - Không còn session `running` / `queued` → thoát app như bình thường.
  - Còn session `running` / `queued` → mặc định **thu xuống khay hệ thống**; engine chạy tiếp. Lần đầu xảy ra, hiện thông báo OS một lần: "aidev vẫn chạy N session ở khay hệ thống".
  - Icon khay không có badge hay overlay số (Windows không hỗ trợ; Ubuntu theo cùng cách). Tooltip: "aidev — N đang chạy · M đang chờ" (N = `running`, M = `queued`); dòng đầu menu khay hiện cùng nội dung, không bấm được. Cập nhật khi số đổi, gộp tối đa 1 lần/giây. Session cần người dùng xử lý đã có thông báo OS (F09).
  - Settings › Chung có tuỳ chọn "Khi đóng cửa sổ: thu xuống khay (mặc định) / thoát app" (F12 R13). Chọn "thoát app" thì đi theo R18.
  - Đóng cửa sổ phụ (R12) chỉ đóng cửa sổ đó.
- R18. **Thoát hẳn** (menu khay › Thoát, hoặc R17 khi chọn "thoát app"):
  - Không còn session `running` / `queued` → thoát ngay.
  - Còn → hộp xác nhận liệt kê từng session đang chạy (tiêu đề, bước đang chạy), 3 nút:
    - **Dừng ở ranh giới bước rồi thoát**: mọi session đang chạy được tạm dừng sau khi bước hiện tại xong (như Tạm dừng, F03 R1) → `paused`; session `queued` → `paused` ngay. Trong lúc chờ, hộp hiện "Đang chờ N bước kết thúc…" và vẫn bấm được Thoát ngay.
    - **Thoát ngay**: engine dừng cả cây tiến trình (≤ 10 s, NFR-05); session đang chạy → `interrupted` (state `failed`, `resumable = true`, 01 §7.2; chỉ còn bước phụ thì session vẫn xong, 02 §3.7), session `queued` vẫn `queued`.
    - **Huỷ**: không thoát.
  - Session `waiting` / `paused` không có tiến trình nào đang chạy → giữ nguyên qua lần khởi động sau, không cần xử lý.
  - Phase 3 (F12 R25): còn bản nháp chưa lưu → hỏi về bản nháp trước. "Ở lại" → không thoát. "Bỏ thay đổi" → đi tiếp theo các quy tắc trên; bấm "Huỷ" ở hộp session → không thoát và bản nháp vẫn còn.
- R19. **Tắt máy, đăng xuất, khởi động lại máy**: xử lý như Thoát ngay (R18), không hiện hộp xác nhận. Engine ghi trạng thái trước khi tắt nếu kịp; không kịp thì `recover()` ở lần mở sau làm việc đó (NFR-06).
- R20. **Mở lại app** khi có session `interrupted` từ lần trước: banner trên khung chính "N session bị gián đoạn khi thoát app — [Chạy tiếp tất cả] [Xem]". Không tự chạy lại (01 §7.2). "Chạy tiếp tất cả" = Chạy tiếp từ bước đang dở của từng session (F03 R1), qua scheduler như bình thường. Session `paused` do R18 hiện trong cùng banner với nút "Tiếp tục tất cả".
  - Banner đếm từ cây session đã tải (`SessionNode.stateReason = interrupted`, `resumable`, F01 §6), không gọi `session.get` từng session. Cây phân trang 50 session gốc mỗi thư mục (F01 R11), nên N có thể thiếu khi session gián đoạn nằm ngoài trang đã tải.
- R21. **Khay hệ thống** (chỉ hiện khi cửa sổ chính đã đóng mà app còn chạy):
  - Icon kèm số session đang chạy và badge Cần bạn (cùng số với R6).
  - Bấm icon → mở lại cửa sổ chính đúng vị trí cũ (R10).
  - Menu: Mở aidev · Cần bạn (N) · Session mới (`Ctrl+N` khi đã mở) · Thoát.
  - Thông báo OS (F09) vẫn hoạt động khi app ở khay.
  - Ubuntu: khay có trên màn hình nền mặc định. Màn hình nền không có khay thì app vẫn chạy nền; mở app lần nữa từ danh sách ứng dụng thì cửa sổ cũ hiện lại (R22).

- R22. **Một app, một engine mỗi thư mục dữ liệu** (`AIDEV_HOME`): engine khởi động coi mọi session `running` là của engine đã chết (01 §7.2), nên hai engine trên cùng thư mục làm hỏng session của nhau.
  - Mở exe khi app đã chạy trên cùng `AIDEV_HOME` → lần mở sau thoát ngay, app đang chạy hiện lại cửa sổ chính (kể cả đang ở khay); khi có cửa sổ project thì theo R23. `AIDEV_HOME` khác nhau vẫn chạy song song.
  - Engine giữ khoá `engine.lock` từ trước khi mở DB tới khi đóng; engine khác trên cùng thư mục (kể cả CLI) chờ tối đa 5 s rồi báo lỗi `engine_already_running`, không đụng dữ liệu. Tiến trình chết thì hệ điều hành nhả khoá.

### 4.9 Cửa sổ theo project
Cửa sổ chính vẫn làm được mọi project như cũ. Cửa sổ project chỉ để nhìn và thao tác hai project cạnh nhau: vẫn một app, một engine, một kết nối subscribe (R22, NFR-03), nên không làm session chạy nhanh hơn hay thêm slot.

- R23. **Mở**: menu chuột phải của thư mục project trong cây (F01 R3b) và nút ở chi tiết project (F12 R23) có "Mở project trong cửa sổ mới".
  - Mỗi project tối đa một cửa sổ; đã mở thì đưa cửa sổ đó lên trước.
  - Tiêu đề `web-shop — aidev` (cửa sổ chính: `aidev`), để phân biệt ở taskbar và `Alt+Tab`. Project đổi tên → tiêu đề đổi theo.
  - Mở exe lần nữa (R22) → hiện cửa sổ dùng gần nhất, không tạo cửa sổ mới.
- R24. **Nội dung**: cùng bố cục 4 vùng, project của cửa sổ là project đang chọn (R5) và không đổi được.
  - Sessions: cây chỉ có project đó; mục Chats chỉ có chat của project đó. Workflows, Projects, Memory, Audit, Bảng việc mở theo project đó, không có ô đổi project.
  - Session mới chọn sẵn project đó, không đổi được; session tạo ra mở ngay trong cửa sổ này.
  - Cần bạn: số trên icon và danh sách vẫn của **cả app** (R6), để không bỏ sót việc của project khác. Bấm một mục → mở theo R26.
  - Settings là cài đặt cấp app: bấm icon hoặc `Ctrl+,` → cửa sổ chính hiện lên ở màn Settings. Banner gián đoạn (R20) chỉ có ở cửa sổ chính.
  - Phím tắt (R13) tác động lên cửa sổ đang focus.
- R25. **Vị trí và cài đặt**:
  - Mỗi cửa sổ project nhớ riêng màn, session đang mở, sidebar, tab project và workflow đang xem; không ghi vào vị trí của cửa sổ chính (R4, R10) và ngược lại.
  - Thoát app rồi mở lại → cửa sổ chính luôn mở, kèm các cửa sổ project đang mở lúc thoát, đúng vị trí cũ trong app. Cửa sổ người dùng đã tự đóng thì không mở lại, nhưng lần sau mở project đó vẫn về vị trí cũ. Cửa sổ project đóng sau cùng (R27: đóng là thoát app hoặc xuống khay) tính là đang mở lúc thoát.
  - Đổi cài đặt (ngôn ngữ, giao diện, giới hạn…) hoặc đổi dữ liệu dùng chung (thêm / gỡ / đổi tên project, tin cậy) ở một cửa sổ → các cửa sổ khác cập nhật trong ≤ 1 s, không cần mở lại.
- R26. **Mở đúng cửa sổ**: bấm thông báo OS (R11), mục Cần bạn, `Ctrl+Shift+N`, hoặc liên kết từ cửa sổ phụ của session (R12) → project của session có cửa sổ riêng đang mở thì dùng cửa sổ đó, không thì cửa sổ chính.
  - Cửa sổ chính vẫn xem được session của project đang có cửa sổ riêng. Hai cửa sổ cùng quyết định một approval → cái sau nhận `conflict` (F09 R9).
- R27. **Đóng**: cửa sổ làm việc = cửa sổ chính và cửa sổ project.
  - Còn cửa sổ làm việc khác đang hiện → chỉ đóng cửa sổ đó, không hỏi, không dừng session. Với cửa sổ chính là ẩn đi; nó hiện lại khi cần (R24 Settings, R26, icon "Cửa sổ chính" trên thanh icon của cửa sổ project).
  - Đóng cửa sổ làm việc cuối cùng → theo R17 (thu xuống khay, hoặc thoát). Cửa sổ phụ của session không tính, như R17.
  - Thoát hẳn (R18) và tắt máy (R19) áp cho cả app. Bấm icon khay (R21) → hiện cửa sổ làm việc đóng sau cùng.
  - Overlay số Cần bạn (R6) đặt trên mọi cửa sổ làm việc.
- R28. **Gỡ project** (F12 R4) khi cửa sổ của nó đang mở → cửa sổ đó đóng. Nếu là cửa sổ làm việc duy nhất đang hiện → cửa sổ chính hiện lên trước khi đóng, app không thoát.
### 4.10 Engine dừng giữa chừng

- R29. **Engine thoát hoặc lỗi giữa chừng** (T-04-35, Owner chốt 2026-12-27; 01 §2 ý 2, 02 §11 "Mất kết nối engine"):
  - Main tự mở lại engine: chờ 1 s / 3 s / 10 s, tối đa 3 lần liên tiếp (tính cả lỗi lúc khởi động); engine chạy đủ 60 s thì bộ đếm về 0.
  - Tiến trình engine cũ bị buộc dừng mà vẫn không thoát (rất hiếm) → main không mở engine mới, báo như hết lượt. Bấm "Thử lại" → main thử dừng nó lần nữa, thoát được rồi mới mở engine mới.
  - Trong lúc engine không chạy, **mọi cửa sổ** (chính, project, cửa sổ phụ session) có một dòng báo ở khung: "Engine đã dừng — đang chạy lại…"; hết lượt: "Không chạy lại được engine." kèm nút "Thử lại". Không có thông báo của hệ điều hành. Engine chạy lại → dòng báo tự mất, không báo gì thêm.
  - Dữ liệu trên máy do bản app mới hơn ghi (cấu trúc dữ liệu mới hơn bản đang chạy) → engine không đổi gì trong DB, main không thử lại. Dòng báo nói rõ: cần cập nhật app, dữ liệu không bị thay đổi; không có nút "Thử lại", vì mở lại cũng vẫn vậy. Chỉ có từ bản đầu tiên có T-16-72: các bản trước đó vẫn hiện "Không chạy lại được engine.".
  - Dòng "đang làm gì" của session (F03 R4b) đổi chữ thành engine đã dừng / đang chạy lại, không spinner, không đồng hồ; khối chữ đang viết thành bị ngắt (F03 R4c).
  - Engine chạy lại → các màn tự đọc lại dữ liệu, push (`sessions`, `slots`, `approvals`, `session:<id>`) tới lại mà không cần mở lại cửa sổ; session `running` cũ thành `failed: interrupted` (F03 R4d).
  - Lời gọi lúc engine không chạy nhận lỗi `internal` / `engine_unavailable` (02 §13); từng màn hiện lỗi như lỗi `internal` hiện nay, không có cách báo riêng.
  - Đóng cửa sổ, thoát app (R17, R18) không bị chặn khi engine không chạy; app đang thoát thì không mở lại engine.

### 4.11 Giữ dữ liệu cũ khi cập nhật app

- R32. **Chép dữ liệu trước khi nâng cấu trúc** (T-16-73, Owner chốt 2027-01-01): bản app mới cần cấu trúc dữ liệu mới → app chép `aidev.db` xong rồi mới nâng. Không cần nâng thì không chép.
  - Bản chép nằm ở `<AIDEV_HOME>/backup/`, tên `aidev-v<số cấu trúc cũ>-<giờ UTC>.db`, cùng quyền truy cập như `aidev.db`. Chép bằng cách sao lưu của SQLite, gồm cả phần chưa gộp vào file chính. Bản chép dở thì bị xoá, không bao giờ mang tên thật.
  - Chỉ chép `aidev.db`. Không chép khoá, hội thoại, worktree, hay dữ liệu của trạm (trạm có sao lưu riêng, F17 R32).
  - Giữ bản mới nhất của hai số cấu trúc gần nhất, và của **số thấp nhất**: app bị tắt giữa lúc nâng thì để lại số trung gian mà không bản app nào đã phát mở được, nên bản thấp nhất mới là bản để quay lại. Mỗi lần mở app thì xoá bản quá 30 ngày.
  - Chép và nâng lâu hơn 2 giây, tính từ lúc bắt đầu chép tới lúc app chạy được → khung chờ lúc mở app đổi sang câu báo đang chép và không mời tải lại; app chạy được thì vào app như thường. Không chép được (hết chỗ hay không ghi được) mà nâng lâu thì câu này cũng hiện. Không cần nâng thì không có câu này.
  - Ổ đĩa không còn chỗ cho bản chép và cho việc nâng, hoặc không ghi được → **vẫn nâng và mở app**. Cửa sổ chính có một dòng báo chưa giữ được bản cũ; đóng rồi thì không hiện lại.
  - Quay lại bản trước là việc làm bằng tay theo `docs/huong-dan-quay-lai-ban-cu.md`; app chưa có nút. Quay lại thì mất việc làm sau lúc nâng, và màn Audit có thể báo lịch sử bị cắt (mốc đối chiếu nằm ngoài DB). Bản chép còn giữ dữ liệu đã xoá trong app, tới khi bản chép bị xoá; hộp "Dọn ngay" ở Settings nói rõ điều này và rằng việc dọn không đụng tới bản chép.
  - `aidev-cli` không chép: nó không chạy trên thư mục dữ liệu của app.

### 4.12 Cài và gỡ trên Ubuntu (Phase 5)
- R33. File `.deb` (ADR-049):
  - Cài bằng `apt` hoặc bấm đúp; gói tự kéo các gói hệ thống cần có. App có icon và tên ở danh sách ứng dụng.
  - App luôn chạy với hộp cát của Electron bật (01 §6.4). Gói cài kèm hồ sơ AppArmor cần cho việc đó; hộp cát không bật được thì app không mở, không tự mở với hộp cát tắt. Hướng dẫn cài có mục cho trường hợp này.
  - Cài bản mới đè lên bản cũ giữ nguyên dữ liệu. Gỡ app xoá mọi file do gói cài, **không** xoá dữ liệu của người dùng, như bản Windows.
  - Máy chưa có kho khoá: app vẫn mở, báo theo F12 R12b kèm cách cài.
  - Thư mục dữ liệu ở quyền `0700` (01 §5.1), kiểm mỗi lần mở app.

## 5. Giao diện
```
┌────┬─────────────────────────────┬──────────────────────────────────────────┐
│ ▣  │ Sessions          [lọc] [+] │ Viết unit test › billing     ● Cần bạn   │
│Ses │ [Chats]                     │ plan ✓ › code ✓ › check ✓ › duyệt ●      │
│ ⧉  │ ○ Hỏi về cấu trúc repo      │──────────────────────────────────────────│
│Wf  │ ▾ web-shop        ⚠  ⚙  +   │ Hội thoại · Thay đổi · Kiểm tra · Sự kiện│
│ ◈  │   ✓ Thêm validate email     │                                          │
│Prj │   ▶ Viết unit test        ● │            (nội dung F03)                │
│ ✦  │      ✓ auth                 │                                          │
│Mem │      ● billing              │                                          │
│ ≡  │      ◌ report               │                                          │
│Aud │   ✕ Sửa lỗi ABC-123         │                                          │
│    │ ▸ api-server                │                                          │
│    │ + Thêm project              │                                          │
│ ●3 │                             │                                          │
│ ⚙  │                             │                                          │
├────┴─────────────────────────────┴──────────────────────────────────────────┤
│ ▶ 2/2 chạy · 3 chờ │ claude ok · codex chưa đăng nhập │ Jev tắt │ Mức A │ web-shop · origin/main 2 phút trước ⚠ │
└─────────────────────────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- Trạng thái bố cục (màn cuối, độ rộng sidebar, project đang chọn, thư mục thu gọn, vị trí từng màn) lưu bằng `settings.update` với nhóm khoá `ui.*` (schema `.strict()`).
- Subscribe: `sessions`, `approvals`, `slots`; query `approvals.pending({cursor})`, `providers.status`, `decisions.status`, `isolation.status`, `projects.health({projectId?})` (badge F12 R22).
- Bảng phím tắt: `contracts/shortcuts.ts`.
- `ui.projectWindows` (R25): theo `projectId`, `open` và vị trí cùng dạng với phần `ui.*` của cửa sổ chính; gỡ project → xoá mục đó. Vắng ở dữ liệu cũ = không có cửa sổ project.
- Cửa sổ project nạp cùng trang `aidev://app` với `?window=project&projectId=<id>`, cùng hardening và bridge; bridge `window.openProject(projectId)`, `window.onChanged(cb)` nhận `settings` hoặc `projects`.
- R25 cập nhật chéo: main báo cho các cửa sổ khác sau mỗi command thành công đi qua bridge làm đổi cài đặt hoặc project; không thêm kết nối, không poll.
- Kết nối engine (R29): bridge `window.aidev.engine` (`state`, `onState`, `restart`; kiểu `EngineConnection` trong `contracts`, 01 §4).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01, 02, 07, 08, 09, 10, 11, 12, 16. Phase 2: AC 03, 04, 05, 13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27. Phase 3: AC 06, 28 (R31), 29 (R29). Phase 5: AC 33, 34, 35. Ở Phase 1, AC-16-10 chụp 6 màn; Workflows / Memory / Audit là trang trống ghi "có ở phase sau".

- AC-16-01: Mở app lần đầu → màn Sessions, thanh icon có đủ 5 màn trên + Cần bạn + Settings, mỗi icon có tooltip VI/JA.
- AC-16-02: `Ctrl+1`…`Ctrl+5`, `Ctrl+,`, `Ctrl+Shift+U` mở đúng màn; `F6` đi vòng qua 4 vùng.
- AC-16-03: Chọn session trong project `web-shop` rồi mở Memory → Memory hiện kho của `web-shop`; đổi project trong màn Memory không đổi project đang chọn ở thanh trạng thái.
- AC-16-04: Một session con chuyển `waiting(approval)` → badge Cần bạn tăng 1 trong ≤ 1 s, overlay trên icon taskbar cùng số; `Ctrl+Shift+N` mở đúng thẻ của approval cũ nhất.
- AC-16-05: Bấm `codex chưa đăng nhập` trên thanh trạng thái → Settings › Agent, cuộn tới provider Codex.
- AC-16-06: Đang sửa workflow ở màn Workflows, chuyển sang Sessions rồi quay lại → editor còn nguyên nội dung chưa lưu và vị trí con trỏ.
- AC-16-07: Đóng app khi đang mở session X ở màn Sessions → mở lại thấy session X; X đã bị xoá khỏi DB → về trang trống, không lỗi.
- AC-16-08: Test bảng phím tắt: không có tổ hợp trùng giữa phím toàn cục và phím theo vùng của mọi feature.
- AC-16-09: Cửa sổ rộng 1 000 px → sidebar là lớp phủ; 760 px → thanh trạng thái chỉ còn Slot, Cần bạn, ⚠.
- AC-16-10: Ảnh chụp màn hình ở VI và JA cho 6 màn: không có chữ tràn hay bị cắt mất ý (so sánh ảnh trong E2E).
- AC-16-11: "Mở trong cửa sổ mới" một session → cửa sổ phụ cập nhật realtime; app chỉ có một kết nối subscribe tới engine.
- AC-16-12: Có 1 session `running`, đóng cửa sổ chính → app ở khay, session vẫn `running` và tiếp tục có event; bấm icon khay → cửa sổ mở lại đúng session đang xem. Tooltip và dòng đầu menu khay hiện "1 đang chạy · 0 đang chờ"; session kết thúc → cập nhật trong ≤ 1 s.
- AC-16-13: Có 2 session `running`, Thoát › Dừng ở ranh giới bước → mỗi session chuyển `paused` sau khi bước hiện tại xong, rồi app thoát; mở lại app → 2 session `paused`, banner có "Tiếp tục tất cả".
- AC-16-14: Có 1 session `running` với check đang chạy, Thoát › Thoát ngay → app thoát trong ≤ 10 s, không còn tiến trình con; mở lại → session `failed` reason `interrupted`, `resumable`; banner "1 session bị gián đoạn"; "Chạy tiếp tất cả" chạy lại từ đầu bước đang dở.
- AC-16-15: Chỉ có session `waiting` → đóng cửa sổ chính thoát app không hỏi (theo R17); mở lại → session vẫn `waiting`, approval còn nguyên.
- AC-16-16: Giả lập tắt máy (`session-end` của Electron) khi có session `running` → không hiện hộp xác nhận; lần mở sau session là `interrupted`.
- AC-16-17: App đang chạy (cửa sổ mở hoặc ở khay), mở exe lần nữa với cùng `AIDEV_HOME` → lần mở sau tự thoát, cửa sổ dùng gần nhất của app đang chạy hiện lên (không có cửa sổ project thì là cửa sổ chính, R23); vẫn chỉ có một engine.
- AC-16-18: Engine thứ hai trên cùng `AIDEV_HOME` → lỗi `engine_already_running`; session `running` và lease của engine đầu không đổi. Engine đầu đóng → mở được.
- AC-16-19: "Mở project trong cửa sổ mới" ở `web-shop` → cửa sổ mới có tiêu đề chứa `web-shop`, cây chỉ có `web-shop`, Memory và Workflows theo `web-shop`; làm lại lần nữa → cửa sổ đó lên trước, không có cửa sổ thứ hai; app vẫn một engine, một kết nối subscribe.
- AC-16-20: Cửa sổ `web-shop` mở session X, cửa sổ chính mở session Y của `api-server` → chuyển màn ở cửa sổ này không đổi vị trí cửa sổ kia; thoát app rồi mở lại → cả hai cửa sổ hiện, đúng X và Y. Đóng riêng cửa sổ `web-shop` rồi thoát, mở lại → chỉ có cửa sổ chính.
- AC-16-21: Approval mới của `web-shop`, bấm thông báo → cửa sổ `web-shop` lên trước, đúng thẻ; `web-shop` không có cửa sổ riêng → cửa sổ chính.
- AC-16-22: Có session `running`, hai cửa sổ làm việc đang hiện → đóng một cửa sổ (chính hoặc project) không hỏi, session vẫn chạy, không có icon khay; đóng nốt cửa sổ còn lại → khay theo R17. Không có session chạy, đóng cửa sổ cuối → app thoát.
- AC-16-23: Đổi ngôn ngữ ở cửa sổ chính → cửa sổ project đổi theo trong ≤ 1 s.
- AC-16-24: Gỡ project có cửa sổ riêng, cửa sổ chính đang ẩn → cửa sổ chính hiện, cửa sổ project đóng, app không thoát.
- AC-16-25: Ở cửa sổ project, bấm icon Settings khi cửa sổ chính đang ẩn → cửa sổ chính hiện ở màn Settings.
- AC-16-26: Giết tiến trình engine khi có chat đang viết → trong ≤ 2 s mọi cửa sổ có dòng báo, khối đang viết thành bị ngắt, lời gọi đang chờ nhận lỗi `engine_unavailable`. Engine chạy lại → dòng báo mất, session `interrupted`, bấm "Tiếp tục chat" thì tin dở chạy lại rồi gửi tin mới được, push `slots` / `session:<id>` tới lại mà không mở lại cửa sổ. Engine chết 4 lần liên tiếp → không mở lại nữa, dòng báo có "Thử lại"; bấm → engine chạy lại. Tiến trình engine cũ bị buộc dừng mà vẫn sống → không có engine thứ hai, dòng báo có "Thử lại". Thoát app lúc engine không chạy → app thoát, không hỏi thêm.
- AC-16-27: Mở app, rồi mở project trong cửa sổ mới → cả hai cửa sổ phóng to ngay lần hiện đầu. Thu nhỏ hoặc đóng cửa sổ chính rồi đưa lên lại → vẫn phóng to. Bỏ phóng to → 1 280 × 800, hoặc vừa vùng làm việc nếu màn hình nhỏ hơn. Cửa sổ phụ của session không phóng to.
- AC-16-28: Cửa sổ 1 920 × 1 080, mở lần lượt từng màn ở bảng R31 → bề rộng nội dung đúng bảng, không trang nào cuộn ngang; đổi giữa các nhóm của Settings → mép trái nội dung không nhảy. Khung chính 1 200 px → mọi nhóm của Settings hai cột, không nội dung nào tràn khỏi thẻ hay bị che, ở cả hai ngôn ngữ; 1 199 px → một cột, thẻ rộng hết khung. Cửa sổ rộng 2 560 px → màn hai cột rộng 1 600 px, ở giữa khung chính.
- AC-16-29: Mở app với dữ liệu có cấu trúc mới hơn bản đang chạy → mọi cửa sổ có dòng báo cần cập nhật app, không có "Thử lại", engine không được mở lại lần nào; file dữ liệu giữ nguyên nội dung. Lỗi khởi động khác → vẫn tự mở lại 3 lần rồi mới hiện "Thử lại".
- AC-16-30: Mở app bản mới trên dữ liệu cấu trúc cũ → có một bản chép mở được, còn cấu trúc cũ và đủ dữ liệu, kể cả phần chưa gộp vào file chính; `aidev.db` lên cấu trúc mới. Mở lần nữa → không có bản chép mới. Thay `aidev.db` bằng bản chép thì bản app cũ mở được, và bản app mới nâng lại được. Chép lâu → khung chờ nói đang chép, không có nút tải lại; app chạy được thì vào app.
- AC-16-31: Không đủ chỗ hoặc không ghi được thư mục `backup` → dữ liệu vẫn được nâng, app mở, cửa sổ chính có dòng báo; đóng dòng báo rồi đóng mở cửa sổ → không hiện lại; không có file dở dang.
- AC-16-32: Nâng dở rồi mở lại nhiều lần → bản chép của cấu trúc thấp nhất vẫn còn. Bốn số cấu trúc → còn số thấp nhất và hai số gần nhất; bản quá 30 ngày bị xoá khi mở app dù không có gì để nâng.
- AC-16-33: Trên Ubuntu 24.04 và 26.04 mới cài: cài `.deb`, mở từ danh sách ứng dụng, hộp cát của cửa sổ đang bật, chạy một session có `check` tới khi tạo PR; cài đè bản mới → session cũ còn nguyên; gỡ → không còn file của gói, thư mục dữ liệu còn.
- AC-16-34: Trên Ubuntu, có một approval đang chờ → số trên icon ở Dock là 1, quyết xong → mất số. Đóng cửa sổ khi còn session chạy → session chạy tiếp, mở lại được từ khay và từ danh sách ứng dụng, vẫn một engine.
- AC-16-35: Trên Ubuntu, mở app lần đầu → thư mục dữ liệu ở quyền `0700`. Thư mục đang ở quyền khác → mở app xong là `0700`. Không đặt được quyền → cửa sổ chính có dòng báo nêu thư mục.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Nhãn dưới icon: mặc định chỉ icon + tooltip; Settings › Chung có tuỳ chọn "Hiện nhãn dưới icon" (R2).
- (Để sau) Command palette (`Ctrl+K`): sau v1, ghi trong `ideas.md`.
