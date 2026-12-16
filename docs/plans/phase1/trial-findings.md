# Phase 1: lỗi ghi nhận khi Owner chạy thử trên Windows

Owner chạy thử bản `main` sau làn 2 (#126, #127) trên Windows 10 (10.0.19045), Claude thật (`claude · sonnet`),
project `project-wiki`. Đợt chạy thử ngày 2026-12-14. Ban đầu chỉ ghi nhận; Owner quyết ngày 2026-12-14, cả ba mục đã xử lý
(trạng thái ở bảng dưới).

| # | Mức | Tóm tắt | Trạng thái |
|---|---|---|---|
| B1 | cao | Sidebar: nhóm project không hiện chat của nó | Owner chốt: chat chỉ ở mục Chats → đúng spec; spec ghi rõ (F01 R2, F04 R2b, R5, R8); còn 2 việc UI (mục B1) |
| B2 | trung bình | Gói chẩn đoán thiếu log | đã sửa (#133) |
| B3 | thấp | Phiên bản app là `0.0.0` | đã sửa (#135, phiên bản `2.0.0-alpha.1`) |
| B4 | thấp | Thêm project ở màn Projects: cây ở màn Sessions chưa hiện thư mục project | ghi nhận ở demo P1-2 (2026-12-15); sửa ở task [T-01-11](../../v2/features/F01-session-sidebar/tasks.md) (F01, Phase 2, có từ PR #147) |
| B5 | thấp | Câu trả lời của agent hiện cả khối một lượt, không hiện dần | Owner chấp nhận cho Phase 1 (2026-12-15); spec không yêu cầu hiện dần, checklist demo đã sửa câu chữ |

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

## B4. Thêm project ở màn Projects: cây ở màn Sessions chưa hiện thư mục project

- **Hiện tượng (Owner, demo P1-2 ngày 2026-12-15):** thêm project ở màn Projects, chuyển sang màn Sessions thì cây chưa có
  thư mục của project đó. Sau một lượt chat, thư mục mới hiện. Dữ liệu đúng (màn Projects và danh sách Chats hiện đủ).
- **Nguyên nhân (agent local đọc code, chưa tự tái hiện):** các màn được giữ sẵn và chỉ ẩn đi (`Shell.tsx`), nên cây không
  tải lại khi chuyển màn. `useSessionTree` giữ cây trong state riêng và chỉ gọi lại `session.tree` khi có event topic
  `sessions` hoặc khi `reloadKey` đổi. `useProjectCommand` (`apps/ui/src/screens/projects/hooks.ts`) có
  `invalidateQueries(['session.tree'])`, nhưng cây không đọc qua TanStack Query nên lệnh đó không tới được cây.
- **Không ảnh hưởng:** "+ Thêm project" trong sidebar (AC-01-14) có đường tải lại riêng (`treeReload` ở `SessionsBody.tsx`).
- **Spec:** F01 R1 (cây liệt kê các thư mục project theo tên). Gỡ project, đổi tên hiển thị ở màn Projects đi cùng đường
  này nên nhiều khả năng cũng chậm như vậy (chưa thử).
- **Đề xuất sửa (code UI):** cho cây tải lại khi lệnh `project.*` thành công (đọc `session.tree` qua TanStack
  Query, hoặc engine phát event khi danh sách project đổi), kèm test.
- **Task:** [T-01-11](../../v2/features/F01-session-sidebar/tasks.md) (F01, Phase 2, thêm ở PR #147): cây tải lại sau mọi lệnh `project.*` thành công, kèm test component
  thêm project ở màn Projects rồi chuyển sang Sessions. Không tạo task riêng cho B4 (Owner, 2026-12-16).

## B5. Câu trả lời của agent hiện cả khối một lượt, không hiện dần

- **Hiện tượng (Owner, demo P1-2 ngày 2026-12-15):** trong lúc agent làm việc, các dòng hiện lần lượt; câu trả lời cuối thì
  hiện đủ cả khối một lượt. Checklist demo mục 1 ghi "text hiện dần".
- **Đối chiếu transcript của lần demo (chỉ loại mục, thời điểm, độ dài):** phần "hiện lần lượt" là các mục `tool_call` /
  `tool_result` và một câu mở đầu ngắn, mỗi mục tới nguyên khối. Câu trả lời cuối là một mục `text` duy nhất: lượt 1 có
  1 932 ký tự tới ở giây 17,9, sau 7 giây không có mục nào; lượt 3 có 4 200 ký tự tới ở giây 21,5, sau 16 giây không có mục
  nào.
- **Nguyên nhân:** theo đúng thiết kế hiện tại, không phải lỗi hiển thị. `provider-claude` (`map.ts`) chỉ đổi message
  `assistant` đã hoàn chỉnh thành event `text`, không bật message từng phần của SDK; `AgentEventSchema` (`contracts`, 02 §5)
  chỉ có `text` nguyên khối, không có event delta.
- **Spec:** không spec nào (F03, F04, F06, 02) yêu cầu hiện dần; cụm "text hiện dần" chỉ có ở checklist demo.
- **Quyết định (Owner, 2026-12-15):** chấp nhận cho Phase 1; không đổi code. Checklist demo mục 1 sửa câu chữ cho khớp.
- **Nếu sau này muốn hiện dần:** thêm yêu cầu vào spec; đổi `contracts` (event delta, mức 2), `provider-claude`, cách lưu
  transcript và UI.

## Demo P1-2 ngày 2026-12-15: đạt

**Kết quả: Owner chấp nhận P1-2 đạt (2026-12-15). 4 tiêu chí thoát đều chạy được; hai ghi nhận B4 (sửa ở [T-01-11](../../v2/features/F01-session-sidebar/tasks.md)) và B5
(chấp nhận cho Phase 1).**

Owner chạy theo [checklist demo](demo-checklist.md) trên máy Windows; agent local chuẩn bị và ghi kết quả (kế hoạch Phase 2
§10.3). Owner báo đạt từng mục; agent local đối chiếu với log `main-*.log` và DB trong `AIDEV_HOME` của lần demo (chỉ đọc
số liệu, không đọc nội dung chat).

| Mục | Kết quả | Đối chiếu |
|---|---|---|
| 0. Chuẩn bị | đủ | Bản thường `pack:dir` từ `main` @ `e5621e2`, phiên bản `2.0.0-alpha.1`; `AIDEV_HOME` trống; Claude Code đăng nhập sẵn; project `project-wiki`. Từ `e5621e2` tới `9b15715` chỉ đổi hai file test (#149, #150) |
| 1. Tạo project → chat → Claude trả lời, Dừng lượt | đạt; câu trả lời hiện nguyên khối, Owner chấp nhận (B5); ghi nhận thêm B4 | 1 project (đã tin cậy), 1 chat, 4 lượt `claude · sonnet`; lượt 2 kết thúc với `aborted` sau 4,9 s (Dừng lượt), các lượt sau chạy bình thường; event chỉ gồm đăng ký project, cấp tin cậy, tạo session, đổi trạng thái, lượt agent |
| 2. Khởi động lại → thấy lịch sử | đạt | Log: thoát `window_closed_idle`, engine dừng mã 0; mở lại cùng `AIDEV_HOME`, keyring audit dùng lại khoá cũ; sau đó có lượt thứ 5 trong cùng chat |
| 3. Đổi VI ↔ JA | đạt | Owner đi qua 6 màn; cuối demo `settings` ghi lại `language: vi` |
| 4. E2E trong CI | đạt | `e2e` xanh trên `e5621e2` (run 49477462799) và trên `main` @ `9b15715` (run 49482991789); cả hai có artifact `e2e-screens` |

P1-2 đã ghi xong ở kế hoạch Phase 2 §1 (2026-12-16). B4 sửa ở [T-01-11](../../v2/features/F01-session-sidebar/tasks.md), không tạo task mới (Owner, 2026-12-16).

## Môi trường

| Mục | Giá trị |
|---|---|
| OS | Windows 10 Pro 10.0.19045 x64 |
| Electron / Node (trong app) | 45.6.1 / 24.23.0 |
| engineApi | 1 |
| Provider | Claude (`claude · sonnet`), đăng nhập sẵn |
