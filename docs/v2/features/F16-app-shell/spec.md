# F16 — Khung ứng dụng và điều hướng
Trạng thái: approved (Owner duyệt 2026-12-09, gồm §4.8; §7 chia AC theo phase theo kế hoạch Phase 1, Owner duyệt cùng ngày; bảng màn Memory sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R20 ghi nguồn đếm của banner, R17 số session ở khay, Owner duyệt 2026-12-10; §4.10 R29, AC-16-26 engine dừng giữa chừng (T-04-35), Owner chốt 2026-12-27, duyệt khi merge PR; R2 sidebar của Memory, thêm R31, AC-16-28 bề rộng nội dung, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR; R18 ghi câu hỏi về bản nháp thuộc Phase 3, theo review PR #680, chờ Owner duyệt khi merge PR)   Phase: 1   Liên quan: NFR-03, NFR-04, NFR-05, NFR-06, NFR-09, NFR-10, F01, F03, F04, F05, F09, F12, F13, F15

## 1. Mục tiêu
Một khung cố định cho mọi màn của app: biết mình đang ở đâu, vào được mọi màn từ một chỗ, thấy ngay việc đang chờ mình và tình trạng hệ thống (slot, provider, Jev, mức cô lập). Phím tắt toàn cục khai báo ở một nơi duy nhất để không trùng nhau.

## 2. Phạm vi
- Trong: thanh icon, sidebar, khung chính, thanh trạng thái; 6 màn + hàng "Cần bạn"; project đang chọn; phím tắt toàn cục; lùi/tiến; khôi phục bố cục; cửa sổ hẹp; cửa sổ phụ cho một session; điều hướng từ thông báo OS; đóng cửa sổ / thoát app khi còn session đang chạy, khay hệ thống.
- Ngoài: nhiều tab session trong một cửa sổ, chia đôi màn hình, kéo thả tuỳ biến bố cục, command palette (`Ctrl+K`) — để sau v1.

## 3. User story
- Là người dùng, tôi muốn chuyển giữa Sessions, Workflows, Projects, Memory, Audit, Settings bằng một cú bấm hoặc một phím.
- Là người dùng, tôi muốn luôn thấy có bao nhiêu việc đang chờ tôi và nhảy tới việc cũ nhất.
- Là người dùng, tôi muốn liếc thanh dưới cùng là biết có bao nhiêu session đang chạy, provider nào chưa đăng nhập, Jev có bật không.

## 4. Hành vi

### 4.1 Bố cục
- R1. Bốn vùng: **thanh icon** (trái, cố định 48 px) · **sidebar** (nội dung theo màn) · **khung chính** · **thanh trạng thái** (dưới cùng, một dòng).
- R2. **Thanh icon** từ trên xuống, mỗi icon có tooltip (VI/JA) và dấu màn đang mở. Mặc định chỉ icon; Settings › Chung có tuỳ chọn "Hiện nhãn dưới icon" (F12 R13):

  | Icon | Màn | Sidebar | Khung chính |
  |---|---|---|---|
  | Sessions (mặc định) | Sessions | Cây session (F01) | Session đang mở (F03), danh sách chat (F04), trang trống có nút "Session mới" |
  | Workflows | Workflows | Danh sách workflow theo nguồn (F05 R1) | Editor + xem trước + dry-run (F05) |
  | Projects | Projects | Danh sách project kèm badge (F12 R22) | Chi tiết project theo tab (F12 R23) |
  | Memory | Memory | Danh sách mục, kèm ô tìm và bộ lọc: loại, tag, trạng thái, "cần xác minh", "mâu thuẫn", "có thể bỏ", "mồ côi" (F15 R55) | Mục đang chọn / đề xuất / thử truy xuất / chất lượng & chi phí (F15) |
  | Audit | Audit | Bộ lọc: project, session, loại event, actor, thời gian (F13 R5) | Event, usage, xác minh chuỗi (F13) |
  | *(dưới cùng)* **Cần bạn** + badge số | Cần bạn | — (ẩn sidebar) | Hàng approval / input / quyết định chờ người, cũ nhất trước (R6) |
  | *(dưới cùng)* Settings | Settings | Danh mục: Chung · Agent · Jev · Giới hạn · Bảo mật | Cài đặt **cấp app** (F12 §4.2–4.5) |

- R3. Sidebar kéo rộng 200–480 px, ẩn/hiện được; nhớ độ rộng và trạng thái ẩn theo từng màn.
- R4. Mỗi màn nhớ vị trí của nó (session đang mở, workflow đang sửa, tab project, bộ lọc) khi chuyển qua màn khác rồi quay lại.

### 4.2 Project đang chọn
- R5. Chọn một thư mục project hoặc một session trong cây (F01) → project đó thành **project đang chọn**.
  - Workflows, Projects, Memory, Audit mở theo project đang chọn; mỗi màn có ô đổi project riêng (đổi ở đó không đổi project đang chọn).
  - Hộp thoại Session mới dùng project đang chọn (F02 R1).
  - Thanh trạng thái hiện tên project đang chọn.
  - Không có project nào → các màn theo project hiện trang trống có nút "Thêm project".

### 4.3 Cần bạn
- R6. Badge = số approval + input + quyết định `on_uncertain: human` đang `pending` (subscribe `approvals`), cập nhật ≤ 1 s.
  - Màn Cần bạn: mỗi dòng gồm loại (duyệt plan / duyệt thay đổi / override policy / input / quyết định / đề xuất memory), session, project, thời gian chờ, hạn (nếu có). Bấm → mở session ở màn Sessions, cuộn tới đúng thẻ.
  - Cùng số đếm hiện trên icon app ở taskbar Windows (overlay badge).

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
  | `Ctrl+,` | Settings |
  | `Ctrl+Shift+U` | Màn Cần bạn |
  | `Ctrl+B` | Ẩn / hiện sidebar |
  | `Ctrl+F` | Tìm trong sidebar của màn hiện tại |
  | `Alt+←` / `Alt+→` | Lùi / tiến (R9) |
  | `F6` / `Shift+F6` | Chuyển focus giữa thanh icon → sidebar → khung chính → thanh trạng thái |

- R14. Danh sách phím tắt nằm trong `contracts` (một bảng dùng chung); test kiểm tra không có tổ hợp nào bị khai báo hai lần, kể cả phím trong phạm vi vùng trùng với phím toàn cục.

### 4.7 Kích thước và truy cập
- R15. Cửa sổ tối thiểu 720 × 480.
  - Rộng < 1 100 px: sidebar chuyển thành lớp phủ, mở bằng `Ctrl+B` hoặc icon màn.
  - Rộng < 800 px: thanh trạng thái chỉ hiện Slot, Cần bạn và ⚠.
- R31. **Bề rộng nội dung** trong khung chính, để màn hình rộng không bỏ trống mà chữ vẫn dễ đọc:

  | Loại nội dung | Bề rộng | Màn |
  |---|---|---|
  | Bảng dữ liệu | Hết khung chính, cột cuối nhận phần rộng thêm | Tab Kiểm tra và Sự kiện (F03), Audit |
  | Bảng số liệu | Hết khung chính, phần rộng thêm chia cho mọi cột theo nội dung; bảng chỉ có ba cột ngắn thì tối đa 700 px | Báo cáo usage |
  | Hai cột | Hết khung chính, tối đa 1 600 px rồi căn giữa | Workflows xem trước (bảng bước, chi tiết bước), Memory (nội dung mục, thông tin mục), các nhóm của Settings |
  | Một cột, căn giữa | Tối đa 1 000 px | Chưa chọn session, Cần bạn; hội thoại theo F03 R15 |
  | Một cột, sát danh mục | Tối đa 1 000 px, đặt ngay cạnh danh mục tab | Projects |

  - Chỉ chia hai cột khi cả hai cột có nội dung đáng kể. Settings chia hai cột khi khung chính từ 1 200 px (đo như F03 R3b; ở 1 100 px bảng vai trò của nhóm Agent không đủ chỗ), hẹp hơn thì một cột. Mọi nhóm của Settings cùng một mép trái.
  - Trong cột rộng vẫn giới hạn theo loại: đoạn văn ≤ 760 px; hàng nhãn và điều khiển ≤ 640 px; bảng bước của Workflows ≤ 720 px, phần còn lại cho khung chi tiết; ô nhập số rộng cố định, không giãn theo cột.
  - Không áp cho tab Thay đổi (diff dùng hết phần còn lại cạnh cột duyệt) và hộp Session mới.
- R16. Điều khiển hoàn toàn bằng bàn phím, có vòng focus thấy rõ; icon có nhãn cho trình đọc màn hình; mọi trạng thái có hình dạng hoặc chữ đi kèm màu (NFR-09). Mọi nhãn qua i18n (NFR-10); nhãn tiếng Nhật dài hơn không làm vỡ bố cục (kiểm bằng ảnh chụp ở cả hai ngôn ngữ).

### 4.8 Đóng cửa sổ, thoát app
Engine là process con của app (01 §2): app thoát thì engine dừng theo. Các quy tắc dưới giữ cho session không bị dừng ngoài ý muốn.

- R17. **Đóng cửa sổ chính** (nút ✕, `Alt+F4`):
  - Không còn session `running` / `queued` → thoát app như bình thường.
  - Còn session `running` / `queued` → mặc định **thu xuống khay hệ thống**; engine chạy tiếp. Lần đầu xảy ra, hiện thông báo OS một lần: "aidev vẫn chạy N session ở khay hệ thống".
  - Icon khay không có badge hay overlay số (Windows không hỗ trợ). Tooltip: "aidev — N đang chạy · M đang chờ" (N = `running`, M = `queued`); dòng đầu menu khay hiện cùng nội dung, không bấm được. Cập nhật khi số đổi, gộp tối đa 1 lần/giây. Session cần người dùng xử lý đã có thông báo OS (F09).
  - Settings › Chung có tuỳ chọn "Khi đóng cửa sổ: thu xuống khay (mặc định) / thoát app" (F12 R13). Chọn "thoát app" thì đi theo R18.
  - Đóng cửa sổ phụ (R12) chỉ đóng cửa sổ đó.
- R18. **Thoát hẳn** (menu khay › Thoát, hoặc R17 khi chọn "thoát app"):
  - Không còn session `running` / `queued` → thoát ngay.
  - Còn → hộp xác nhận liệt kê từng session đang chạy (tiêu đề, bước đang chạy), 3 nút:
    - **Dừng ở ranh giới bước rồi thoát**: mọi session đang chạy được tạm dừng sau khi bước hiện tại xong (như Tạm dừng, F03 R1) → `paused`; session `queued` → `paused` ngay. Trong lúc chờ, hộp hiện "Đang chờ N bước kết thúc…" và vẫn bấm được Thoát ngay.
    - **Thoát ngay**: engine dừng cả cây tiến trình (≤ 10 s, NFR-05); session đang chạy → `interrupted` (state `failed`, `resumable = true`, 01 §7.2), session `queued` vẫn `queued`.
    - **Huỷ**: không thoát.
  - Session `waiting` / `paused` không có tiến trình nào đang chạy → giữ nguyên qua lần khởi động sau, không cần xử lý.
  - Phase 3 (F12 R25): còn bản nháp chưa lưu → hỏi về bản nháp trước. "Ở lại" → không thoát. "Bỏ thay đổi" → đi tiếp theo các quy tắc trên; bấm "Huỷ" ở hộp session → không thoát và bản nháp vẫn còn.
- R19. **Tắt máy, đăng xuất, khởi động lại Windows**: xử lý như Thoát ngay (R18), không hiện hộp xác nhận. Engine ghi trạng thái trước khi tắt nếu kịp; không kịp thì `recover()` ở lần mở sau làm việc đó (NFR-06).
- R20. **Mở lại app** khi có session `interrupted` từ lần trước: banner trên khung chính "N session bị gián đoạn khi thoát app — [Chạy tiếp tất cả] [Xem]". Không tự chạy lại (01 §7.2). "Chạy tiếp tất cả" = Chạy tiếp từ bước đang dở của từng session (F03 R1), qua scheduler như bình thường. Session `paused` do R18 hiện trong cùng banner với nút "Tiếp tục tất cả".
  - Banner đếm từ cây session đã tải (`SessionNode.stateReason = interrupted`, `resumable`, F01 §6), không gọi `session.get` từng session. Cây phân trang 50 session gốc mỗi thư mục (F01 R11), nên N có thể thiếu khi session gián đoạn nằm ngoài trang đã tải.
- R21. **Khay hệ thống** (chỉ hiện khi cửa sổ chính đã đóng mà app còn chạy):
  - Icon kèm số session đang chạy và badge Cần bạn (cùng số với R6).
  - Bấm icon → mở lại cửa sổ chính đúng vị trí cũ (R10).
  - Menu: Mở aidev · Cần bạn (N) · Session mới (`Ctrl+N` khi đã mở) · Thoát.
  - Thông báo OS (F09) vẫn hoạt động khi app ở khay.

### 4.10 Engine dừng giữa chừng

- R29. **Engine thoát hoặc lỗi giữa chừng** (T-04-35, Owner chốt 2026-12-27; 01 §2 ý 2, 02 §11 "Mất kết nối engine"):
  - Main tự mở lại engine: chờ 1 s / 3 s / 10 s, tối đa 3 lần liên tiếp (tính cả lỗi lúc khởi động); engine chạy đủ 60 s thì bộ đếm về 0.
  - Trong lúc engine không chạy, **mọi cửa sổ** (chính, project, cửa sổ phụ session) có một dòng báo ở khung: "Engine đã dừng — đang chạy lại…"; hết lượt: "Không chạy lại được engine." kèm nút "Thử lại". Không có thông báo của hệ điều hành. Engine chạy lại → dòng báo tự mất, không báo gì thêm.
  - Dòng "đang làm gì" của session (F03 R4b) đổi chữ thành engine đã dừng / đang chạy lại, không spinner, không đồng hồ; khối chữ đang viết thành bị ngắt (F03 R4c).
  - Engine chạy lại → các màn tự đọc lại dữ liệu, push (`sessions`, `slots`, `approvals`, `session:<id>`) tới lại mà không cần mở lại cửa sổ; session `running` cũ thành `failed: interrupted` (F03 R4d).
  - Lời gọi lúc engine không chạy nhận lỗi `internal` / `engine_unavailable` (02 §13); từng màn hiện lỗi như lỗi `internal` hiện nay, không có cách báo riêng.
  - Đóng cửa sổ, thoát app (R17, R18) không bị chặn khi engine không chạy; app đang thoát thì không mở lại engine.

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
- Kết nối engine (R29): bridge `window.aidev.engine` (`state`, `onState`, `restart`; kiểu `EngineConnection` trong `contracts`, 01 §4).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01, 02, 07, 08, 09, 10, 11, 12, 16. Phase 2: AC 03, 04, 05, 13, 14, 15, 26. Phase 3: AC 06, 28 (R31). Ở Phase 1, AC-16-10 chụp 6 màn; Workflows / Memory / Audit là trang trống ghi "có ở phase sau".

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
- AC-16-26: Giết tiến trình engine khi có chat đang viết → trong ≤ 2 s mọi cửa sổ có dòng báo, khối đang viết thành bị ngắt, lời gọi đang chờ nhận lỗi `engine_unavailable`. Engine chạy lại → dòng báo mất, session `interrupted`, gửi tin chat tiếp được, push `slots` / `session:<id>` tới lại mà không mở lại cửa sổ. Engine chết 4 lần liên tiếp → không mở lại nữa, dòng báo có "Thử lại"; bấm → engine chạy lại. Thoát app lúc engine không chạy → app thoát, không hỏi thêm.
- AC-16-28: Cửa sổ 1 920 × 1 080, mở lần lượt từng màn ở bảng R31 → bề rộng nội dung đúng bảng, không trang nào cuộn ngang; đổi giữa các nhóm của Settings → mép trái nội dung không nhảy. Khung chính 1 200 px → mọi nhóm của Settings hai cột, không nội dung nào tràn khỏi thẻ hay bị che, ở cả hai ngôn ngữ; 1 199 px → một cột, thẻ rộng hết khung. Cửa sổ rộng 2 560 px → màn hai cột rộng 1 600 px, ở giữa khung chính.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Nhãn dưới icon: mặc định chỉ icon + tooltip; Settings › Chung có tuỳ chọn "Hiện nhãn dưới icon" (R2).
- (Để sau) Command palette (`Ctrl+K`): sau v1, ghi trong `ideas.md`.
