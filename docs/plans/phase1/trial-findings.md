# Phase 1: lỗi ghi nhận khi Owner chạy thử trên Windows

Owner chạy thử bản `main` sau làn 2 (#126, #127) trên Windows 10 (10.0.19045), Claude thật (`claude · sonnet`),
project `project-wiki`. Đợt chạy thử ngày 2026-12-14. Ban đầu chỉ ghi nhận; Owner quyết ngày 2026-12-14, cả ba mục đã xử lý
(trạng thái ở bảng dưới).

| # | Mức | Tóm tắt | Trạng thái |
|---|---|---|---|
| B1 | cao | Sidebar: nhóm project không hiện chat của nó | Owner chốt: chat chỉ ở mục Chats → đúng spec; spec ghi rõ (F01 R2, F04 R2b, R5, R8); còn 2 việc UI (mục B1) |
| B2 | trung bình | Gói chẩn đoán thiếu log | đã sửa (#133) |
| B3 | thấp | Phiên bản app là `0.0.0` | đã sửa (#135, phiên bản `2.0.0-alpha.1`) |

Đã thử và đúng: khay hệ thống (F16 R17, R21) — chỉ hiện khi đóng cửa sổ lúc còn session `running` / `queued`;
Owner thử lại theo điều kiện này và khay hoạt động.

## B1. Sidebar: nhóm project không hiện chat

- **Hiện tượng:** sidebar Sessions ghi "Chats 2"; nhóm `project-wiki` mở (▾) nhưng bên dưới trống. Chat đang mở
  ("thêm chat mới để kiểm tra khung chat", trạng thái rảnh) không có trong cây. Bộ lọc là "Tất cả".
- **Đóng app mở lại:** vẫn trống. Vậy lỗi không chỉ ở cập nhật realtime (upsert) mà cả lúc dựng cây ban đầu.
- **Màn Chats (bấm "Chats 2"):** liệt kê đủ 2 chat ("thêm chat mới để kiểm tra khung chat", "kiểm tra trạng thái
  của repo"), cả hai gắn nhãn `project-wiki`. Vậy dữ liệu chat và liên kết project trong engine đúng; lỗi khoanh
  vùng ở cây sidebar.
- **Gói chẩn đoán:** `sessions.json` = `{"waiting": 2}` (2 chat ở `waiting(input)`); lần chụp đầu nhóm mở mà vẫn
  trống, nên không phải do `collapsedProjects`. Nghi cây lọc bỏ chat `waiting`, hoặc bỏ mọi session `kind=chat`
  khỏi nhóm project (chưa đọc code UI để xác nhận).
- **Cần chốt spec trước khi sửa:** F04 R5 và F01 R8 chưa thống nhất chat có nằm trong cây project hay chỉ ở mục
  Chats.
  - Có → lỗi UI của cây, sửa ở `apps/ui`.
  - Không → nhóm project trống là đúng spec nhưng gây hiểu nhầm; spec nên ghi rõ.
- **Liên quan:** #124 đã sửa `applyUpsert` cho chat trong cây.
- **Quyết định (Owner, 2026-12-14):** chat chỉ cần hiện ở mục Chats, không nằm trong cây project. Vậy nhóm project
  không có chat là **đúng spec**, không phải lỗi engine hay cây (engine trả `chats: count`, #124 cũng đã bỏ chat khỏi cây).
- **Spec đã ghi rõ:** F01 R2 (chat không bao giờ nằm trong cây, kể cả chat gắn project; thư mục project chỉ chứa session
  workflow), F04 R2b (ký hiệu `○` ở danh sách Chats thay vì cây), R5 và R8 (lưu trữ / đổi tên chat từ danh sách Chats,
  thay cho "từ sidebar (F01 R8)" vốn không làm được vì chat không có trong cây).
- **Còn lại, làm thành task UI riêng:**
  - Danh sách Chats chưa có menu Đổi tên / Lưu trữ theo F04 R8 mới; hiện chưa có chỗ nào lưu trữ được chat.
  - Thư mục project chỉ có chat vẫn bung ra trống, dễ tưởng là lỗi. Đề xuất hiện một dòng mờ dưới thư mục trống (ví dụ
    "Chưa có session · chat ở mục Chats"). Cần chuỗi VI/JA, cập nhật phím trong cây và có thể phải sinh lại ảnh chuẩn
    E2E (màn Sessions trong `phase1-exit`), nên không gộp vào PR sửa spec.

## B2. Gói chẩn đoán thiếu log

- **Hiện tượng:** `aidev-diagnostics-2026-12-14T04-50-08-460Z.zip` (1,2 KB) chỉ có `manifest.json`,
  `settings.json`, `projects.json`, `sessions.json`; không có `main-*.log`, `engine-*.log`.
- **Spec:** 01 §11 — zip gồm "log + phiên bản + cấu hình (đã che secret)", không bao giờ gồm mã nguồn (F12 R12).
- **Phần đạt:** không thấy secret, mã nguồn hay đường dẫn repo trong gói (khớp AC-12-39 theo quan sát).
- **Hệ quả:** gói hiện tại không đủ để chẩn đoán lỗi như B1.
- **Nguyên nhân:** `kernel/diagnostics` chỉ nhận file `engine-YYYYMMDD.log`, nhưng Phase 1 không tiến trình nào ghi file
  đó: main ghi `main-YYYYMMDD.log` và stdout / stderr của engine cũng vào file này (`engine:stdout`, `engine:stderr`).
  Không riêng Windows.
- **Sửa:** gói nhận cả `main-*` và `engine-*`, lấy mọi file của 7 ngày gần nhất, vẫn qua bộ che secret; 01 §5.1 ghi thêm
  `logs/main-YYYYMMDD.log`. Test: `kernel/test/diagnostics.test.ts`, `engine-host/test/diagnostics-wiring.test.ts`
  (AC-12-39).

## B3. Phiên bản app là `0.0.0`

- **Hiện tượng:** `manifest.json` → `versions.app: "0.0.0"` (lấy từ version của package chưa đặt).
- **Đề xuất:** đặt version thật (ví dụ `0.1.0`) trước khi demo hoặc phát hành, để gói chẩn đoán phân biệt được
  bản build.
- **Sửa:** Owner chọn `2.0.0-alpha.1` (2026-12-14): khớp tên aidev v2 và dải semver `requires` của 02 §3.9b; `alpha`
  đánh dấu bản thử. Đặt ở `apps/desktop/package.json` (nguồn của `app.getVersion()`); E2E T-16-02 kiểm
  `versions.app` khác `0.0.0`. Các package `@aidev/*` khác là private trong workspace, giữ `0.0.0`.

## Môi trường

| Mục | Giá trị |
|---|---|
| OS | Windows 10 Pro 10.0.19045 x64 |
| Electron / Node (trong app) | 45.6.1 / 24.23.0 |
| engineApi | 1 |
| Provider | Claude (`claude · sonnet`), đăng nhập sẵn |
