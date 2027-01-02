# F17 — Bảng việc nhóm: tasks Phase 3 (đã duyệt ngày 2026-12-29, #746, #747)

Plan: [plan.md](plan.md). Mỗi task một PR dưới 400 dòng, tiêu đề `T-17-xx: …`. Nhánh, thứ tự và cách chia làn: plan §2.

- **Làn:** N nền · A trạm · B engine · C giao diện · D test tích hợp và thử. Phiên nào làm làn nào do Owner chọn (plan §10 câu 3).
- **Môi trường:** `cloud` là làm được trên máy cloud, phần Windows do CI chạy; `local` là cần máy Windows của Owner; `hai máy` là cần hai máy thật.
- **Đích:** `main` là vào thẳng `main` rồi đồng bộ xuống; `int` là vào `int/p3-board`.

## 1. Bảng task

### Nền (trước mọi làn)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-01 | **Khai báo thẻ, sprint và luật chuyển trạng thái** ở `contracts/src/board/`: schema thẻ và sprint; hàm `checkMove` theo bảng R9 (từ, sang, ai làm, điều kiện); hàm liệt kê mục còn thiếu để sang "Sẵn sàng" (R5); token theo cỡ (R6); chuỗi chuẩn để băm nội dung (R11) và mẫu yêu cầu đưa cho agent (R16, R22, R23b) | R5, R6, R9, R11, R16; AC-17-12, AC-17-22 (phần hàm) | — | N | cloud | main | 2 | done (#750) |
| T-17-02 | **Khai báo giao thức giữa app và trạm** `board/station-api.ts`: `hello` và phiên bản kết nối, `join`, ảnh chụp bảng, dòng thay đổi, từng lệnh ghi dạng schema kín, mã lỗi | R28, R33, INV-23 (danh sách trường) | T-17-01 | N | cloud | main | 2 | done (#753) |
| T-17-03 | **Khai báo lệnh `board.*` của app**: query, command, topic `board` (plan §5.3); khoá `settings.board` và `projects.settings_json.board`; bốn event audit `board_*` kèm payload (F13 R1). Chỉ `board.confirmCert` ghi được chứng chỉ đã xác nhận trong `settings.board`; `settings.update` từ chối trường này | F12 R26, F13 R1, INV-10 | T-17-02 | N | cloud | main | 2 | done (#757) |
| T-17-04 | **Thêm bảng của app và kênh chuyển khoá trạm**: migration 008 (bốn bảng ở plan §5.2); thông điệp `station_key` hai chiều giữa main và engine trong `engine-wire.ts` | F17 §6, R31 | T-17-03 | N | cloud | main | 2 | done (#758) |
| T-17-05 | **Dựng khung `apps/station` và `service-board`**: `package.json`, trần dòng 2 200 và 1 800 trong `size-check`, luật phụ thuộc, CODEOWNERS, luật mức rủi ro cho `apps/station`; CI chạy test trạm thêm trên ubuntu, có một test mở `better-sqlite3` trên Linux; khai sẵn phụ thuộc chỉ dùng cho test tích hợp. Đã xong (#751) | R29, ADR-019 §2, NFR-07 | — | N | cloud | main | 2 | done (#751) |
| T-17-06 | **Tách danh sách đăng ký handler khỏi `engine.ts`** sang `registrars.ts`: file đang đúng 400 / 400 dòng nên chưa nối thêm được gì. Không đổi hành vi, không sửa test | — | — | N | cloud | int | 2 | done (#749) |
| T-17-07 | **Có chỗ cho màn mới trong gói giao diện** theo lựa chọn của Owner (plan §10 câu 1): ADR nâng trần 1,75 MiB kèm sửa `size-check`; hoặc cắt gói hiện tại | ADR-015 | Owner chọn | N | cloud | main | 2 | done (#756) |

### Đợt 1 — bảng dùng chung cho việc tự làm (M1)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-08 | **Kho dữ liệu và lịch sử của trạm** (`apps/station/src/store/`): migration của trạm với đủ bảng ở F17 §6, đọc ghi thẻ, thứ tự trong cột, lịch sử không sửa được. Lệnh trên thẻ tách sang T-17-46. Đã xong (#771) | R34; AC-17-31 (phần kho) | T-17-02, T-17-05 | A | cloud | int | 2 | done (#771) |
| T-17-09 | **Trạm mở và đóng sprint**: một sprint mở mỗi project; đóng thì đưa từng thẻ chưa xong về backlog hoặc sang sprint sau. Đã xong (#774) | R8; AC-17-25 (phần trạm) | T-17-46 | A | cloud | int | 2 | done (#774) |
| T-17-10 | **Trạm cho một máy giữ thẻ, nhận kết quả và review**: cấp mã giữ, trả lại, "mất liên lạc" sau 30 phút, kết quả từ mã giữ cũ thành bình luận, chỉ người khác mới xác nhận xong hay báo cần sửa. Đã xong (#776) | R15, R21, R22, R26, R27; AC-17-04, AC-17-11, AC-17-12, AC-17-28 (phần trạm); INV-24 | T-17-09 | A | cloud | int | 2 | done (#776) |
| T-17-11 | **Trạm tự tạo chứng chỉ và mở cổng HTTPS**: ghép chứng chỉ theo plan §4, tính dấu nhận dạng, `hello`, giới hạn cỡ yêu cầu; test bằng cách nối thật và đọc lại chứng chỉ. Đã xong (#770) | R2, R33; AC-17-20 (phần trạm) | T-17-02, T-17-05 | A | cloud | int | 2 | done (#770) |
| T-17-12 | **Mã mời và khoá từng máy ở trạm** (`apps/station/src/access/`): mã mời 128 bit dùng một lần, giới hạn số lần nhập sai, xác thực khoá máy, thu hồi. Thư mục dữ liệu và dòng lệnh tách sang T-17-48. Đã xong (#777) | R1, R4; AC-17-17 | T-17-08, T-17-11 | A | cloud | int | 2 | done (#777) |
| T-17-13 | **Trạm nhận lệnh và trả bảng cho app**: `commands` chống làm hai lần, kết quả đã nhớ gắn với từng máy, danh sách project, ảnh chụp bảng, chi tiết thẻ, che secret lần hai trước khi lưu. Đẩy thay đổi tách sang T-17-50. Đã xong (#782) | R25, R30; AC-17-10, AC-17-14 (phần trạm) | T-17-10, T-17-12 | A | cloud | int | 2 | done (#782) |
| T-17-14 | **Engine gọi trạm qua HTTPS đã ghim chứng chỉ**: đọc dấu lần đầu mà chưa gửi gì, từ chối chứng chỉ khác, chỉ so chứng chỉ, không so tên máy hay IP (plan §4), nghe thay đổi, tự nối lại, nhận ra lệch phiên bản; kiểm nối được từ bản đóng gói Electron | R2, R2b, R24, R33; AC-17-20, AC-17-21, AC-17-30 (phần engine) | T-17-02, T-17-05 | B | cloud | int | 2 | done (#769, #775) |
| T-17-15 | **Cất khoá máy ở main**: `station-key.json` bằng `safeStorage`, gửi lại khi engine khởi động lại, xoá khi ngắt hoặc bị thu hồi; kiểm khoá không có trong env của agent, log, `aidev.db`, gói chẩn đoán | R31; AC-17-16 | T-17-04 | B | cloud | int | 2 | done (#767) |
| T-17-16 | **Nối, ngắt trạm và ghép project**: `probe`, `confirmCert`, `join`, `leave`, `linkProject`, `status`; gợi ý project theo địa chỉ repo; `linkProject` lưu `settings_json.board` bằng hàm ghi nội bộ (`project.update` từ chối khoá này) qua port do `engine-host` nối, không import `service-project`; chưa nối thì không mở kết nối nào; event `board_station_changed`. Phần ghi của `linkProject` ở T-17-54: tới lúc đó engine thật trả `unsupported` | R1–R4, R35; AC-17-17, AC-17-19, AC-17-21, AC-17-24 (phần engine) | T-17-06, T-17-14, T-17-15 | B | cloud | int | 2 | done (#779, #780) |
| T-17-17 | **Bản sao bảng để xem**: `board.get`, `board.card`, topic `board`; nghe thay đổi, mất mạng chỉ xem. Cửa gửi ở T-17-52, việc tự làm ở T-17-53 | R24, R32 | T-17-16 | B | cloud | int | 2 | done (#793, #802, #808) |
| T-17-18 | **Khung màn Bảng việc**: icon và `Ctrl+6`, sidebar project / sprint / "Việc của tôi", trang hướng dẫn nối trạm; engine giả của bảng việc cho cả làn C. Phím mới ở `contracts` là một PR nhỏ vào `main` trước | R35; AC-17-35 | T-17-03, #745 | C | cloud | int | 1 | done (#773, #787, #810) |
| T-17-19 | **Năm cột và chuyển thẻ**: `model.ts` xếp cột và lọc, thẻ, mục "Chuyển sang" bằng bàn phím, rồi kéo thả gọi cùng hàm; hỏi trước khi huỷ thẻ | R9, F17 §5, NFR-09 | T-17-07, T-17-18 | C | cloud | int | 1 | done (#810) |
| T-17-20 | **Chi tiết thẻ và form tạo, sửa**: báo mục còn thiếu để "Sẵn sàng", giữ chữ đang viết khi có bản mới hơn và đặt hai bản cạnh nhau | R5, R28; AC-17-22 (cỡ L), AC-17-29 (phần màn hình) | T-17-19 | C | cloud | int | 1 | done (#810) |
| T-17-21 | **Hộp mở và đóng sprint**: tên, mục tiêu, ngày; khi đóng chọn chỗ cho từng thẻ chưa xong | R8; AC-17-25 (phần màn hình) | T-17-20 | C | cloud | int | 1 | done (#810) |
| T-17-22 | **Settings › Trạm và ô ghép project ở Projects › Tổng quan**: nhập địa chỉ, so và xác nhận dấu, nhập mã mời, ngắt; năm giá trị của máy này | F12 R26, R3, R12; AC-17-20, AC-17-21, AC-17-24, AC-17-34 (phần màn hình) | T-17-07, T-17-18 | C | cloud | int | 1 | done (#810) |
| T-17-23 | **Nút trên thẻ cho việc tự làm và review**: Bắt đầu, dán link PR, Trả lại, Xác nhận xong, Cần sửa kèm lý do, bình luận, lịch sử; dải "đang mất kết nối" và "lệch phiên bản" | R19, R21, R22, R24, R33; AC-17-12, AC-17-26, AC-17-28, AC-17-30 (phần màn hình) | T-17-21 | C | cloud | int | 1 | done (#810) |
| T-17-24 | **Test hai app với một trạm thật, việc tự làm**: hai engine và một trạm trong một test, đi từ mời máy tới "Xong"; sai chứng chỉ, thu hồi máy, hai người cùng sửa | AC-17-12, AC-17-17, AC-17-21, AC-17-24, AC-17-26, AC-17-29 | T-17-13, T-17-17, T-17-50 | D | cloud | int | 2 | done (#813) |
| T-17-25 | **M1: thử tay trên một máy, hai người**: bản đóng gói mở hai lần với hai `AIDEV_HOME`, trạm chạy từ repo; viết các bước thử và ghi kết quả vào `docs/plans/phase3/` | M1 | T-17-22, T-17-23, T-17-24, T-17-49, T-17-50 | D | local | int | 0 | done (2026-12-29, [biên bản](../../../plans/phase3/thu-tay-f17.md) phần A) |
| T-17-46 | **Lệnh trên thẻ ở trạm** (`apps/station/src/board/`, tách từ T-17-08): tạo project, tạo / sửa / sắp thứ tự / chuyển / huỷ thẻ, bình luận; số bản; mỗi thay đổi một dòng lịch sử; mọi lần chuyển qua `checkMove`. Đã xong (#772) | R5, R9, R28, R34; AC-17-22, AC-17-29 (phần trạm), AC-17-31 | T-17-08 | A | cloud | int | 2 | done (#772) |
| T-17-47 | **Tách phần dọn worktree và branch khỏi `service-project`** sang `service-project-cleanup` (ADR-022), vì `service-project` chạm trần 1 600 dòng mà T-17-16 cần thêm hàm ghi. Chỉ di chuyển, không đổi hành vi, giữ tên export cũ | ADR-022, F10 R9 | — | Máy yếu | local | main | 2 | done (#785) |
| T-17-48 | **Thư mục dữ liệu và địa chỉ nghe của trạm** (`apps/station/src/setup/`, tách từ T-17-12): đặt và kiểm quyền thư mục dữ liệu, cấu hình, lưu và tạo lại chứng chỉ; mặc định chỉ nghe ở địa chỉ mạng nội bộ, địa chỉ khác phải khai báo rõ (plan §7). Dòng lệnh tách sang T-17-49. Đã xong (#778) | R2b, R32b, R35; AC-17-33 (thư mục dữ liệu) | T-17-12 | A | cloud | int | 2 | done (#778) |
| T-17-49 | **Dòng lệnh của người giữ trạm** (`apps/station/src/cli/`, tách từ T-17-48): `init`, `start`, `status`, `invite`, `devices`, `revoke`, `cert show`, `cert renew`; chạy được từ repo. Đã xong (#781) | R1, R2b, R4, R35 | T-17-48 | A | cloud | int | 2 | done (#781, #831, #834) |
| T-17-50 | **Trạm đẩy thay đổi cho app đang nghe** (tách từ T-17-13): kết nối giữ mở, tiếp từ số cuối, nhịp 20 giây, báo máy mất liên lạc, ngắt máy bị thu hồi; nối vào lệnh `start`. Đã xong (#783) | R24, R26, R32; AC-17-10, AC-17-17, AC-17-28 (phần trạm) | T-17-13, T-17-49 | A | cloud | int | 2 | done (#783) |

### Đợt 2 — máy chạy việc khi bấm "Bắt đầu" (M2)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-26 | **Hàng chờ gửi tiến độ và kết quả**: ghi cùng lúc với thay đổi của session, còn sau khi tắt app, gửi đúng thứ tự khi nối lại, gộp tiến độ tối đa một lần mỗi 5 giây | R18, R25; AC-17-10 (phần engine) | T-17-17 | B | cloud | int | 2 | done (#796, #805) |
| T-17-27 | **Ghi việc đã nhận và biết khi nào phải nhận lại**: `acceptPreview`, `accept`, so mã băm nội dung và bản workflow, event `board_card_accepted`. Đã xong (#789) | R10, R11, R12; AC-17-05, AC-17-06; INV-22 | T-17-17 | B | cloud | int | 2 | done (#789) |
| T-17-28 | **Màn nhận việc**: hiện trọn yêu cầu và điều kiện xong, dấu ký tự ẩn và cảnh báo, workflow, cỡ, chọn từng thẻ; chuyển `HiddenText` thành component chung và cho màn tin cậy workflow dùng lại | R10, R10b; AC-17-32 | T-17-23, T-17-27 | C | cloud | int | 1 | done (#810) |
| T-17-29 | **Bấm "Bắt đầu" thì giữ thẻ rồi tạo session**: `session.create` với đúng bản workflow đã nhận, budget theo cỡ, duyệt plan khi cỡ M; lỗi thì trả thẻ kèm lý do; event `board_card_claimed`, `board_card_released` | R6, R7, R15, R16; AC-17-03, AC-17-04, AC-17-06, AC-17-22; INV-21, INV-22, INV-24 | T-17-26, T-17-27 | B | cloud | int | 2 | done (#803, #805) |
| T-17-30 | **Theo dõi session để cập nhật thẻ**: bước hiện tại, chờ duyệt, "bị chặn" kèm lý do, link PR sang "Chờ review", nhắc dán link khi không có `gh`; thẻ bị huỷ hay trả lại thì báo người dùng | R18, R19, R20, R27; AC-17-11, AC-17-26, AC-17-27 | T-17-29 | B | cloud | int | 2 | done (#811) |
| T-17-31 | **Tiến độ trên thẻ và nút "Mở session"**: bước, chờ duyệt, bị chặn, "Cần nhận lại"; chỉ hiện "Mở session" khi session ở máy này | R11, R18, R20; AC-17-05, AC-17-27 (phần màn hình) | T-17-28 | C | cloud | int | 1 | done (#810) |
| T-17-32 | **Test mức 0 với trạm thật và agent giả**: nhận, bắt đầu, duyệt, PR, "Chờ review"; nội dung đổi, hai máy cùng xin; quét dữ liệu trạm tìm khoá mẫu và mã nguồn; agent in env | AC-17-03, AC-17-04, AC-17-05, AC-17-14, AC-17-15, AC-17-16, AC-17-27 | T-17-24, T-17-30 | D | cloud | int | 2 | done (#813) |
| T-17-33 | **E2E bản đóng gói, mức 0**: app thật nối trạm, từ nhập mã mời tới "Chờ review"; `Ctrl+6`; mở lại app; ảnh chuẩn màn Bảng việc VI và JA | AC-17-20, AC-17-34, AC-17-35 | T-17-22, T-17-31, T-17-32 | D | cloud | int | 0 | done (#828) |
| T-17-34 | **M2: thử tay với Claude thật**: một thẻ cỡ S và một thẻ cỡ M trên repo thử, tới PR thật; ghi kết quả vào `docs/plans/phase3/` | M2 | T-17-33 | D | local | int | 0 | done (2026-12-30, [biên bản](../../../plans/phase3/thu-tay-f17.md) phần B); B15 "Yêu cầu sửa" ở bước duyệt plan thử ở bản app sau |

### Đợt 3 — sửa sau review và máy tự lấy việc (M3)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-35 | **`session.fork` nhận yêu cầu, tham số, budget và bản workflow mới** (contracts và khoảng 25 dòng ở lõi); vắng các trường này thì chạy như hiện nay. Đã xong (#752) | F17 §6, F10 R8 | — | B | cloud | main | 2 | done (#752) |
| T-17-36 | **Lần sửa là session mới và PR mới**: tách từ commit cuối, thêm lý do cần sửa; máy không có session trước thì chỉ làm lại từ base sau khi đồng ý; thẻ ghi PR cũ đã được thay | R22, R23, R23b; AC-17-13, AC-17-23 | T-17-30, T-17-35 | B | cloud | int | 2 | done (#808, #818) |
| T-17-37 | **Máy tự lấy thẻ đã nhận**: `take-rules.ts` tính đủ điều kiện R13 và lý do chờ; `taker.ts` lấy lần lượt, không lấy khi mất mạng hay lệch phiên bản. Phần 1 `take-rules.ts` đã xong (#792) | R12, R13, R14; AC-17-02, AC-17-06, AC-17-07 | T-17-30 | B | cloud | int | 2 | done (#792, #818) |
| T-17-38 | **Tạm dừng, "Nhận tiếp" và "Dừng hết"**: còn sau khi mở lại app; dừng hết huỷ đúng các session từ thẻ, giữ session chờ duyệt | R13, R17; AC-17-08, AC-17-09; NFR-05 | T-17-37 | B | cloud | int | 2 | done (#818) |
| T-17-39 | **Thanh nút chạy và lý do chờ trên màn hình**: Tạm dừng, Nhận tiếp, Dừng hết có hỏi xác nhận, dòng "Chờ: …"; màn nhận ghi "sẽ làm lại từ branch base"; thẻ ghi PR mới thay PR cũ; cửa sổ project chỉ hiện bảng của project đó | R14, R17, R23b, F16 R24; AC-17-07, AC-17-09, AC-17-23 (phần màn hình) | T-17-31, T-17-36, T-17-38 | C | cloud | int | 1 | done (#810) |
| T-17-40 | **Test mức 1 và mất mạng với trạm thật**: ba thẻ chạy lần lượt, chạm từng giới hạn, ngắt mạng rồi tắt mở app, trả lại thẻ của máy mất liên lạc, sửa sau review | AC-17-02, AC-17-07 … AC-17-11, AC-17-13, AC-17-23; INV-22, INV-23, INV-24 | T-17-32, T-17-36, T-17-38 | D | cloud | int | 2 | done (#827); AC-17-38 bù ở T-17-71 |

### Đợt 4 — trạm chính thức và nghiệm thu (M4)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-41 | **Sao lưu hằng ngày**: 14 bản ở thư mục khác, kiểm quyền thư mục trước mỗi lần, không kèm khoá riêng của chứng chỉ; `backup now`. Khôi phục tách sang T-17-51. Đã xong (#799) | R32, R32b; AC-17-33 (thư mục sao lưu) | T-17-48, T-17-50 | A | cloud | int | 2 | done (#799) |
| T-17-51 | **Khôi phục trạm từ bản sao lưu** (tách từ T-17-41): `restore`, giữ dữ liệu trước đó, giữ khoá đã thu hồi, đổi mã đợt dữ liệu; app tải lại cả bảng sau khôi phục. Đã xong (#800) | R32, R32b; AC-17-18 | T-17-17, T-17-41 | A | cloud | int | 2 | done (#800) |
| T-17-42 | **Bản cài trạm cho Windows và Linux**: file nén kèm `node`, `better-sqlite3` đúng hệ; mẫu dịch vụ systemd và Task Scheduler; hướng dẫn người giữ trạm; CI build và chạy thử cả hai bản. Đã xong (#790) | NFR-07, ADR-019 | T-17-51 | A | cloud | int | 2 | done (#790) |
| T-17-43 | **E2E bản đóng gói, mức 1**: nhận ba thẻ, chạy lần lượt, tạm dừng rồi mở lại app, dừng hết | AC-17-02, AC-17-08, AC-17-09 | T-17-33, T-17-39, T-17-40 | D | cloud | int | 0 | done (#828) |
| T-17-44 | **M4: thử hai người, hai máy Windows, một trạm**: trạm từ bản cài; một thẻ cỡ S từ "Backlog" tới "Xong" với PR thật; ghi kết quả vào `docs/plans/phase3/` | AC-17-01 | T-17-42, T-17-43 | D | hai máy | int | 0 | done (2026-12-30, [biên bản](../../../plans/phase3/thu-tay-f17.md) phần C) |
| T-17-45 | **Đóng F17**: INV của Phase 3 vào 03 §2 và `PHASE_INVS`; bảng AC → test; đề xuất chỉnh các con số sau sprint thử đầu tiên bằng PR sửa spec | F17 §4 "Về các con số", INV-22 … INV-24 | T-17-44 | D | cloud | main | 2 | doing (#1150, #1158, #1164, #1171, #1200; còn chỉnh các con số sau sprint thử) |
| T-17-52 | **Cửa gửi duy nhất và lệnh sửa bảng** (tách từ T-17-17): `outgoing.ts` che secret rồi kiểm schema kín; `board.card.save`, `move`, `comment`, `review`, `board.sprint.open`, `close` | R5, R8, R9, R21, R22, R28, R30; AC-17-14, AC-17-15, AC-17-30 (phần engine); INV-23 | T-17-17 | B | cloud | int | 2 | done (#794) |
| T-17-53 | **Việc tự làm** (tách từ T-17-17): `board.card.start`, `release`, `setPrLink` cho thẻ không dùng agent, nhắc dán link | R9, R19, R26, R27; AC-17-26 (phần engine) | T-17-52 | B | cloud | int | 2 | done (#795) |
| T-17-54 | **Nối phần ghi ghép project vào engine thật** (tách từ T-17-16): hàm ghi `settings_json.board` trong `service-project`, `engine-host` nối vào cổng `projects.link` | R3; AC-17-24 (phần engine) | T-17-16, T-17-47 | B | cloud | int | 2 | done (#811) |
| T-17-55 | **Tách phần gọi trạm khỏi `service-board`** thành `service-station-link`, chỉ chuyển file (ADR-023) | ADR-023; không đổi hành vi | T-17-29 | B | cloud | int | 2 | done (#807) |
| T-17-56 | **Máy ghép trên 8 project không dùng bảng cũ**: nghe tối đa 8 bảng mở gần nhất; bảng còn lại tải lại khi mở và không cũ quá 60 giây lúc đang xem; máy không tự lấy thẻ theo bản cũ hơn thế; màn hình báo `opened` khi vừa mở bảng | R14, R24; AC-17-39 | T-17-17, T-17-37 | B | cloud | int | 2 | done (#808, #825) |
| T-17-57 | **Dòng "Chờ:" ghi ngay lý do lúc mất kết nối**, kể cả khi bản sao đã cũ; đang nối mà không bảng nào tải được thì ghi `board_unavailable` | R14 | T-17-37, T-17-56 | B | cloud | int | 2 | done (#825) |
| T-17-58 | **Câu đếm session, token và số lỗi liền nhau chuyển thành hàm đọc của lõi**, `service-board-take` không đọc bảng của lõi nữa (việc nợ ở ADR-024) | ADR-024; không đổi hành vi | T-17-37 | B | cloud | int | 2 | done (#825) |
| T-17-59 | **Trạm so thư mục dữ liệu và sao lưu bằng đường dẫn thật** lúc khởi động | R32, R32b | T-17-42 | A | cloud | int | 2 | done (#822) |
| T-17-60 | **Tách phần bảng việc của trạm** thành gói `@aidev/station-board`, chỉ chuyển file (ADR-025) | ADR-025; không đổi hành vi | T-17-59 | A | cloud | int | 2 | done (#822) |
| T-17-61 | **Đọc cài đặt một lần cho cả lượt**, không theo từng thẻ, để bảng lớn mở và lưu nhanh hơn | plan §3 | T-17-27 | B | cloud | int | 2 | done (#825) |
| T-17-62 | **Chọn "Tất cả" sprint nhanh hơn**: tính bước lên / xuống một lượt cho cả cột | §5 | T-17-19 | C | cloud | int | 1 | done (#829) |
| T-17-63 | **Thẻ bị trả lại thì phải nhận lại**, máy không tự lấy lại | R11, R13; AC-17-40 | T-17-27, T-17-37 | B | cloud | int | 2 | done (#825, #829) |
| T-17-64 | **Ẩn và hiện cột của Bảng việc**, nhớ theo project; thả thẻ vào cột đang ẩn | §5, R9, R21; AC-17-41 | T-17-19 | C | cloud | main (khai báo), int | 1 | done (#823, #829) |
| T-17-65 | **Bù test cho tiêu chí còn thiếu**, chỉ có test; phần nhãn "Mất liên lạc" ở #829 | AC-17-18, AC-17-26, AC-17-28, AC-17-30, AC-17-32, AC-17-40 | T-17-63 | D | cloud | int | 2 | done (#826, #829) |
| T-17-66 | **Một người dùng hai máy**: thẻ bị trả lại ở máy này thì máy kia cũng phải nhận lại; tra lịch sử thẻ ngay trước khi xin giữ (migration 010) | R11 | T-17-63 | B | cloud | int | 2 | done (#830) |
| T-17-67 | **Tách phần giữ thẻ và báo trạm** khỏi `service-board` thành `service-board-claims`, chỉ chuyển file (ADR-026) | ADR-026; không đổi hành vi | T-17-66 | B | cloud | int | 2 | done (#830) |
| T-17-68 | **Lịch sử thẻ tải theo trang**: khai báo `historyAfter` vào `main` trước; rồi trạm đọc tham số bằng `CardLogQuerySchema`, sai thì trả `invalid_input`; app đọc từng trang từ số lúc nhận khi xét thẻ bị trả lại. Test: hơn 500 dòng thì đọc đủ, không hổng; gặp trạm cũ (nhận lại đúng 500 dòng cũ) thì dừng, không đọc lặp, và khi không chắc thấy đủ thì coi như bị trả lại, như trước | R11, R33, R34 | — | B | cloud | main (khai báo), int | 2 | done (#835, #838) |
| T-17-69 | **Quay lại Projects thì giữ lần đọc đang chạy** rồi đọc thêm một lần; sửa hai test phụ thuộc thời điểm | R24; AC-17-24 | T-17-22 | B | cloud | int | 2 | done (#836) |
| T-17-70 | **Hạn 30 giây cho một lần tra workflow**, quá hạn thì báo không đọc được, lần hỏi sau tra lại từ đầu; repo nhiều file thì tra nhanh hơn | R11, R24 | T-17-27 | B | cloud | int | 2 | done (#839) |
| T-17-71 | **Bù test cho AC-17-36 và AC-17-38**, chỉ có test: màn hình ghi đúng "trạm khác phiên bản"; "Dừng hết" với trạm thật giữ session chờ duyệt, chờ nhập và chờ session con | AC-17-36, AC-17-38 | T-17-40 | D | cloud | int | 0 | done (#851) |
| T-17-72 | **Trạm tự chạy sau khi bật máy, cả với tài khoản miền**: lịch gọi lại mỗi 5 phút; `station status` in lần tự chạy gần nhất và mã lỗi. Tìm ra ở phần C, bước C7 | NFR-07, plan §7 | T-17-42 | A | local | int | 2 | done (#853); đã đạt trên máy thật ở C7 lần hai |
| T-17-73 | **Giới hạn số trang khi tải lịch sử thẻ**: trạm trả mãi trang đầy thì app dừng ở một số trang chốt trước, coi như không đọc hết | R11 | T-17-68 | B | cloud | int | 2 | done (#1244) |
| T-17-74 | **Thẻ "Chờ review" và "Xong" không ghi bước đang chạy**; chỉ thẻ "Đang làm" mới ghi. Tìm ra ở phần C | R18 | T-17-31 | C | local | int | 1 | done (#862) |
| T-17-75 | **`station status` tìm đúng lịch khi đặt tên khác**, và giới hạn cỡ `station.log` | NFR-07, plan §7 | T-17-72 | A | local | int | 2 | done (#882) |

T-17-56 đến T-17-70: cột AC, Phụ thuộc và Làn suy từ commit và tin giao việc, không có trong plan ban đầu.

### Đợt 5 — lập sprint

Thứ tự và cách làm ở [plan §11](plan.md#11-lập-sprint-r36r41).

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-76 | **Đặc tả và khai báo lập sprint**: R36–R41, plan §11, ADR-031, `contracts/src/board/plan.ts`, lệnh `board.plan.*`, tin `plan` | R36–R41 | — | D | cloud | main | 2 | done (#891) |
| T-17-77 | **Engine giữ bản nháp**: gói `service-board-plan` (ADR-031), migration 012 `board_plan`, `board.plan.get`, `save`, `discard`; dọn khi bỏ ghép, gỡ project, hoặc nối lại với người hay trạm khác | R37, R38; AC-17-46 (phần engine) | T-17-76 | B | cloud | int | 2 | done (#898) |
| T-17-78 | **Đưa cả nhóm sang "Sẵn sàng"**: `batch.ts` gửi theo loạt có mã cố định, `send.ts`, `board.plan.send`, `resume`; mở, đóng rồi mở, hoặc thêm vào sprint; tin `plan` | R40, R41; AC-17-48 (phần lệnh), AC-17-49 đến AC-17-52 (phần engine) | T-17-77 | B | cloud | int | 2 | done (#910) |
| T-17-79 | **Màn Lập sprint**: chọn thẻ, gán nhiều thẻ, xếp thứ tự bằng kéo thả và bàn phím, mục còn thiếu, khối lượng, chép Markdown; engine giả cho `board.plan.*` | R36, R39; AC-17-46, AC-17-48 (phần màn hình) | T-17-76 | C | cloud | int | 1 | done (#926) |
| T-17-80 | **Thẻ vừa đổi, đưa đi và đưa tiếp**: xác nhận bản mới, chọn đóng hay thêm vào sprint, hộp xác nhận, tiến độ, thẻ bị từ chối, trả lại người cũ, đang chờ ai nhận | R38, R40, R41; AC-17-47, AC-17-50 đến AC-17-52 (phần màn hình) | T-17-79 | C | cloud | int | 1 | done (#927) |
| T-17-81 | **Thử chung**: hai app với trạm thật (mất mạng ở từng chỗ, mất câu trả lời, hai người cùng lập, tắt mở app) và E2E bản đóng gói từ soạn tới "Sẵn sàng" | AC-17-46 đến AC-17-52 | T-17-78, T-17-80 | D | cloud | int | 2 | done (#938) |

### Đợt 6 — thẻ nháp và AI gợi ý

Làm theo thứ tự trong bảng, sau Đợt 5; cách làm ở [plan §12](plan.md#12-thẻ-nháp-và-ai-gợi-ý-r42r49).

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-82 | **Khai báo thẻ nháp**: khuôn thẻ nháp, lệnh tạo nhiều thẻ, event trước khi gửi và sau mỗi thẻ (F13), dấu ngăn phần kèm; 02 §10, §11, §13 | R42, R45; F04 R11 | T-17-76 | D | cloud | main | 2 | done (#948) |
| T-17-83 | **Đọc và kiểm khối thẻ nháp**: hàm thuần, lỗi theo từng thẻ, so tiêu đề, mã gửi | R43, R44; AC-17-54, AC-17-55 (phần hàm) | T-17-82 | A | cloud | main | 2 | done (#953) |
| T-17-84 | **Ghép tin "Soạn thẻ"**: khuôn, workflow có thật, thẻ đang mở trong khung dữ liệu, trần 8 000 ký tự; tách phần kèm lúc hiện | R43; F04 R11; AC-04-17 (phần hàm) | T-17-83 | A | cloud | main | 2 | done (#966) |
| T-17-85 | **Engine tạo nhiều thẻ**: dùng `batch.ts`, ghi event, gửi lại lệnh chưa rõ kết quả rồi mới so tiêu đề, dừng khi bị từ chối, kiểm trần số thẻ | R45, INV-10; AC-17-56 (phần engine) | T-17-78, T-17-83 | B | cloud | int | 2 | done (#988) |
| T-17-86 | **Thử với Claude và Codex thật** trên ba repo: tỷ lệ đúng khuôn, token mỗi lần, thẻ có dùng được không; ghi vào `docs/plans/phase3/` | R43 | T-17-84 | D | Windows, tài khoản thật | main | 0 | todo |
| T-17-87 | **Giao diện soạn thẻ**: nút "Soạn thẻ", gập phần kèm, khối thẻ trong hội thoại, màn thẻ nháp, "Nhờ AI sửa lỗi" | R43, R44, R46; F04 R11; AC-17-53, AC-17-54, AC-17-55, AC-17-58, AC-04-16, AC-04-17 | T-17-86 | C | cloud | int | 1 | done (#1009, #1010, #1011, #1021, #1063, #1067) |
| T-17-88 | **Tạo và tạo tiếp**: tiến độ, "Đã tạo", hỏi khi trùng, "Nhờ AI soạn" ở Bảng việc, chép Markdown; E2E bản đóng gói | R44, R45; AC-17-53, AC-17-56, AC-17-57 | T-17-85, T-17-87 | C | cloud | int | 1 | done (#1005, #1016) |
| T-17-89 | **Khối gợi ý sprint**: ghép tin kèm danh sách Backlog, đọc khối, lọc số thẻ, bỏ tên người; hàm thuần | R49; AC-17-61 (phần hàm) | T-17-84 | A | cloud | main | 2 | done (#999) |
| T-17-90 | **Đổ gợi ý vào kế hoạch**: hỏi trước khi thay, thứ tự kèm lý do, nhận điều kiện xong từng thẻ | R49; AC-17-61 | T-17-80, T-17-89 | C | cloud | int | 1 | done (#1006, #1021) |
| T-17-91 | **Thử gợi ý với Claude và Codex thật** trên bảng 30 thẻ | R49 | T-17-90 | D | Windows, tài khoản thật | main | 0 | todo |
| T-17-92 | **Đọc bảng dán, CSV, Markdown**: dấu ngăn, ô nhiều dòng, UTF-8 và Shift-JIS, đoán cột, ghép cột thành thẻ nháp; bộ file mẫu tiếng Việt và Nhật; hàm thuần | R47, R48; AC-17-59 (phần hàm) | T-17-83 | A | cloud | main | 2 | done (#980) |
| T-17-93 | **Bước ghép cột**: ví dụ dưới mỗi cột, phần chưa dùng tới, hỏi tên lạ, chọn lại cách đọc, nối vào màn thẻ nháp; E2E | R47, R48; AC-17-59, AC-17-60 | T-17-88, T-17-92 | C | cloud | int | 1 | done (#1064, #1065, #1066) |
| T-17-94 | **Ghi rõ điều kiện xong do AI đề xuất**: nhận điều kiện xong từ gợi ý sprint thì lịch sử thẻ ghi "AI đề xuất, <người> nhận"; app gửi dấu này kèm lần lưu thẻ, trạm chỉ ghi vào lịch sử, không đổi quyền hay luật chuyển cột; trạm bản cũ từ chối thì app gửi lại không kèm dấu | R49 | T-17-90 | C | cloud | int | 2 | done (#1043) |
| T-17-97 | **Lưu thẻ xong làm tiếp ngay được**: lệnh trên bảng chỉ báo xong khi bảng trên máy đã có thay đổi đó; người khác sửa thật thì vẫn báo như cũ | R24, R28 | T-17-52 | C | cloud | int | 2 | done (#1209, #1213, #1232) |
| T-17-98 | **Ghi nhớ tạm của sprint và chọn bài học khi đóng sprint**. Chia thành T-17-99 … T-17-103 theo [plan-ghi-nho.md](../F15-project-memory/plan-ghi-nho.md); xong khi cả năm task xong | R50–R52 | T-15-30 | — | cloud | int | 2 | đã chia |
| T-17-99 | **Trạm giữ ghi nhớ**: bảng và migration số 2 của trạm, đường nhận riêng, lời chào báo nhận được, sửa theo số bản, "Muốn giữ", chốt một lần, link PR, xoá sau 30 ngày | R50–R52; AC-17-65, AC-17-66 (phần trạm) | T-15-33 | A · Cloud 2 | cloud | int | 2 | done (#1261) |
| T-17-100 | **App gửi ghi nhớ lên trạm**: gói mới `service-board-notes`, hàng chờ riêng, chỉ tự gửi khi đủ điều kiện ở F15 R37, "Đưa lên trạm"; trạm cũ thì giữ ở máy. Điều kiện tự gửi xét theo đúng những gì đã vào prompt ở lần chạy đó và ghi lại ngay lúc bước chạy, kể cả khi session được gắn vào thẻ sau đó. Lưu **ngay lúc ghi** một cờ "được tự gửi lên trạm" cho từng ghi nhớ; không có cờ thì không bao giờ tự gửi. Cần thêm cột thì thêm trong migration mới của task này, không sửa 019. Kèm test: tóm tắt còn finding hoặc lý do duyệt thì không tự gửi; bước nhận lời "Yêu cầu sửa" thì không tự gửi; gắn thẻ sau khi bước đã chạy. Mỗi ghi nhớ chưa lên trạm kèm lý do (`hold`) để màn hình hiện | R50, F15 R37; AC-17-64 | T-15-36, T-17-99 | B · Cloud 2 | cloud | int | 2 | done (#1269) |
| T-17-101 | **"Ghi nhớ (n)" trong sprint**: xem, thêm, sửa, "Muốn giữ", "vừa đổi" khi hai người cùng sửa; lệnh của app để đọc và sửa ghi nhớ trên trạm (`board.notes`, `board.note.*`), app nghe tin báo ghi nhớ đổi. Danh sách và khung chi tiết cuộn riêng, để bấm dòng ở cuối vẫn thấy chi tiết. Sau đó rút chữ vài nút để đầu màn vừa một dòng ở 1280 px. | R51, R52; AC-17-67 (phần sửa) | T-15-38, T-17-100 | C · Cloud 1 | cloud | int | 2 | done (#1276) |
| T-17-102 | **Đóng sprint ba phần**: thẻ chưa xong, bài học, xem trước; từ thanh trên của bảng và từ màn Lập sprint; chọn sau, tạo PR sau, máy khác tạo PR thay. E2E hai app một trạm. Bỏ AC-17-65, 66, 67 và xoá `--later` ở `package.json`. Danh sách và khung chi tiết cuộn riêng, để bấm dòng ở cuối vẫn thấy chi tiết. Trạm từ chối một việc về ghi nhớ thì nói đúng lý do, và nêu máy đang tạo PR; đang bấm tạo PR thì bảo chờ rồi tạo lại, không bảo sửa. | R52; AC-17-65, AC-17-66, AC-17-67 | T-17-101, T-17-103 | C · Cloud 3 | cloud | int | 2 | done (#1295, #1302, #1313) |
| T-17-103 | **Bài học từ ghi nhớ trên trạm**, phần engine: xem trước, tạo PR và gom nhóm với `sprintId`. Báo trạm "đang tạo PR", ghi link PR, máy khác làm tiếp khi máy đầu bỏ dở, bằng các lệnh trạm của T-17-99. Thêm query đọc lần tạo PR bài học đang làm dở (branch, commit, bước hỏng), dùng chung cho màn Memory và màn Đóng sprint | R52, F15 R38, R39; AC-17-66 (phần engine) | T-15-37, T-17-100, T-17-101 | A · Cloud 2 | cloud | int | 2 | done (#1280) |
| T-17-104 | **Ảnh chuẩn hai màn ghi nhớ tạm** ở 1280×800, VI và JA: màn Đóng sprint phần Bài học, tab "Ghi nhớ tạm" của màn Memory. Ảnh gốc do lần cập nhật ở Windows sinh ra. Khung chi tiết: mọi dòng chung một cột nhãn, rộng theo nhãn dài nhất | R52; F15 R56 | T-17-102, T-15-39 | C · Cloud 1 | cloud | int | 0 | done (#1301) |

## 2. Ghi chú

- **Ready** (03 §9): plan được duyệt, phụ thuộc đã xong. T-17-07 và T-17-19 chờ câu 1, T-17-18 chờ PR #745 vào `main`.
- **Làm sớm được khi làn rảnh:** T-17-35 (không phụ thuộc gì), T-17-41, T-17-42 (sau T-17-13, T-17-17).
- Làn C bắt đầu sau khi hẹn xong bốn điểm với kênh giao diện (plan §2); T-17-22 và T-17-28 báo trước khi mở PR.
- Task thử tay (T-17-25, T-17-34, T-17-44) không chặn việc viết code của đợt sau; lỗi tìm được thành task mới.
- Vượt 400 dòng thì tách thêm mã mới ở cuối bảng, không nhồi hai việc vào một PR.
- Mọi lần review có dòng riêng về chia component và dễ bảo trì (Owner 2026-12-26), theo quy tắc ở plan §3.
- PR nhỏ thêm phím `Ctrl+6` vào `contracts` của T-17-18 là mức 2, phần màn hình là mức 1.
- PR của làn C ghi dung lượng gói giao diện tăng bao nhiêu.
- Mức ghi ở bảng là dự kiến theo đường dẫn; CI tính lại từ diff (03 §11.2).

## 3. AC → task

Task in đậm là nơi AC được kiểm trọn; các task khác làm và kiểm từng phần.

| AC | Task |
|---|---|
| AC-17-01 | **T-17-44** (hai máy thật) |
| AC-17-02 | T-17-37, **T-17-40**, T-17-43 |
| AC-17-03 | T-17-29, **T-17-32** |
| AC-17-04 | T-17-10, T-17-29, **T-17-32** |
| AC-17-05 | T-17-27, T-17-31, **T-17-32** |
| AC-17-06 | T-17-27, **T-17-29**, T-17-37 |
| AC-17-07 | T-17-37, T-17-39, **T-17-40** |
| AC-17-08 | T-17-38, **T-17-40**, T-17-43 |
| AC-17-09 | T-17-38, T-17-39, **T-17-40**, T-17-43 |
| AC-17-10 | T-17-13, T-17-26, **T-17-40** |
| AC-17-11 | T-17-10, T-17-30, **T-17-40** |
| AC-17-12 | T-17-01, T-17-10, T-17-23, **T-17-24** |
| AC-17-13 | T-17-36, **T-17-40** |
| AC-17-14 | T-17-13, T-17-52, **T-17-32** |
| AC-17-15 | T-17-52, **T-17-32** |
| AC-17-16 | T-17-15, **T-17-32** |
| AC-17-17 | T-17-12, T-17-16, **T-17-24** |
| AC-17-18 | **T-17-51** |
| AC-17-19 | **T-17-16** |
| AC-17-20 | T-17-11, T-17-14, T-17-22, **T-17-33** |
| AC-17-21 | T-17-14, T-17-16, T-17-22, **T-17-24** |
| AC-17-22 | T-17-01, T-17-46, T-17-20, **T-17-29** |
| AC-17-23 | T-17-36, T-17-39, **T-17-40** |
| AC-17-24 | T-17-16, T-17-22, **T-17-24** |
| AC-17-25 | T-17-09, **T-17-21** |
| AC-17-26 | T-17-53, T-17-23, **T-17-24** (tự làm), **T-17-30** (không có `gh`) |
| AC-17-27 | T-17-30, T-17-31, **T-17-32** |
| AC-17-28 | **T-17-10**, T-17-23 |
| AC-17-29 | T-17-46, T-17-20, **T-17-24** |
| AC-17-30 | T-17-14, T-17-17, **T-17-23** |
| AC-17-31 | T-17-08, **T-17-46** |
| AC-17-32 | **T-17-28** |
| AC-17-33 | T-17-48, **T-17-41** |
| AC-17-34 | T-17-22, **T-17-33** |
| AC-17-35 | T-17-18, **T-17-33** |
| AC-17-36 | **T-17-57**, T-17-37, T-17-65, T-17-71 |
| AC-17-37 | **T-17-38**, T-17-39 |
| AC-17-38 | T-17-38, T-17-39, T-17-40, **T-17-71** |
| AC-17-39 | **T-17-56** |
| AC-17-40 | T-17-63, **T-17-65** |
| AC-17-41 | **T-17-64** |
| AC-17-46 | T-17-77, T-17-79, **T-17-81** |
| AC-17-47 | T-17-80, **T-17-81** |
| AC-17-48 | T-17-78, T-17-79, **T-17-81** |
| AC-17-49 | T-17-78, **T-17-81** |
| AC-17-50 | T-17-78, T-17-80, **T-17-81** |
| AC-17-51 | T-17-78, T-17-80, **T-17-81** |
| AC-17-52 | T-17-78, T-17-80, **T-17-81** |
| AC-17-53 | T-17-87, **T-17-88** |
| AC-17-54 | T-17-83, **T-17-87** |
| AC-17-55 | T-17-83, **T-17-87** |
| AC-17-56 | T-17-85, **T-17-88** |
| AC-17-57 | **T-17-88** |
| AC-17-58 | **T-17-87** |
| AC-17-59 | T-17-92, **T-17-93** |
| AC-17-60 | **T-17-93** |
| AC-17-61 | T-17-89, **T-17-90** |

## 4. AC → test

Tên file bỏ đuôi `.test.ts` / `.test.tsx` / `.e2e.ts`; phần trước dấu `:` là package (`ui:f17-accept` = `apps/ui/test/f17-accept.test.tsx`, `board:taker` = `packages/services/board/test/taker.test.ts`, `desktop:e2e/…` = `apps/desktop/e2e/…`, `ui:src/…` = file test nằm cạnh code trong `apps/ui/src/…`). "Hai app, trạm thật" là hai app nối một trạm chạy thật. "Tầng" chỉ ghi các tầng ngoài test đơn vị. `trace-check` chỉ kiểm có ID trong tên test; bảng này ghi chỗ đọc. AC-17-62, 63 thêm vào cùng lúc với nút "Nhờ AI review" (T-10-60).

| AC / INV | File test | Tầng |
|---|---|---|
| AC-17-01 | không có test tự động; đã thử hai máy thật 2026-12-30, đạt: [phần C](../../../plans/phase3/thu-tay-f17.md#phần-c) | thử tay |
| AC-17-02 | `board:start` · `board:taker` · `desktop:e2e/team-board-auto` · `station:two-apps/auto-work` | bản đóng gói · hai app, trạm thật |
| AC-17-03 | `board:start` · `station:two-apps/agent-work` · `ui:f17-accept` | hai app, trạm thật · giao diện |
| AC-17-04 | `board:start` · `station-board:board/claims` · `station:two-apps/agent-work` · `station:two-apps/work` | hai app, trạm thật |
| AC-17-05 | `board:accept` · `board:taker` · `station:two-apps/agent-work` · `ui:f17-card-progress` | hai app, trạm thật · giao diện |
| AC-17-06 | `board:accept` · `board:start` · `board:taker` · `engine-host:board` | engine thật |
| AC-17-07 | `board-take:take-rules` · `board:taker` · `station:two-apps/auto-work` · `ui:f17-run-bar` | hai app, trạm thật · giao diện |
| AC-17-08 | `board:run-control` · `desktop:e2e/team-board-auto` · `engine-host:board` · `station:two-apps/auto-work` | bản đóng gói · hai app, trạm thật |
| AC-17-09 | `board:run-control` · `desktop:e2e/team-board-auto` · `engine-host:board` · `station:two-apps/auto-work` · `ui:f17-run-bar` | bản đóng gói · hai app, trạm thật · giao diện |
| AC-17-10 | `board:outbox` · `station:http/changes` · `station:http/routes` · `station:two-apps/offline` · `station:two-apps/stream-cut` | hai app, trạm thật |
| AC-17-11 | `board:track` · `station-board:board/claims` · `station:two-apps/offline` · `station:two-apps/work` | hai app, trạm thật |
| AC-17-12 | `board:start` · `contracts:board/moves` · `station-board:board/claims` · `station:two-apps/work` · `ui:f17-card-actions-model` | hai app, trạm thật · giao diện |
| AC-17-13 | `board:rework-pr` · `engine-host:board-rework` · `station:two-apps/rework` | hai app, trạm thật |
| AC-17-14 | `board:edits` · `station:http/routes` · `station:two-apps/agent-privacy` | hai app, trạm thật |
| AC-17-15 | `board:edits` · `station:two-apps/agent-privacy` | hai app, trạm thật |
| AC-17-16 | `desktop:engine-link` · `desktop:station-key` · `engine-host:station-key` · `station:two-apps/agent-privacy` | hai app, trạm thật |
| AC-17-17 | `board:join` · `station:access/access` · `station:http/changes` · `station:http/routes` · `station:two-apps/connect` · `station:two-apps/work` | hai app, trạm thật |
| AC-17-18 | `station:backup/backup` · `station:two-apps/restore` | hai app, trạm thật |
| AC-17-19 | `board:join` | đơn vị |
| AC-17-20 | `desktop:e2e/team-board` · `station-link:client` · `station:cert/cert` · `station:http/server` · `ui:f17-station-connect` | bản đóng gói · giao diện |
| AC-17-21 | `board:join` · `station-link:client` · `station:two-apps/connect` · `ui:f17-station-settings` | hai app, trạm thật · giao diện |
| AC-17-22 | `board:start` · `contracts:board/card` · `contracts:board/moves` · `engine-host:board` · `station-board:board/cards` · `station:two-apps/agent-work` · `ui:f17-card-detail` | hai app, trạm thật · giao diện |
| AC-17-23 | `engine-host:board-rework` · `station:two-apps/rework` | hai app, trạm thật |
| AC-17-24 | `board:projects` · `engine-host:board` · `station:two-apps/connect` · `ui:f17-station-link` | hai app, trạm thật · giao diện |
| AC-17-25 | `station-board:board/sprints` · `ui:f17-sprint` | giao diện |
| AC-17-26 | `board:self-work` · `board-claims:session-report` · `board:track` · `station:two-apps/agent-work` · `station:two-apps/work` · `ui:f17-card-actions` | hai app, trạm thật · giao diện |
| AC-17-27 | `board-claims:session-report` · `board:track` · `station:two-apps/agent-work` · `ui:f17-card-progress` | hai app, trạm thật · giao diện |
| AC-17-28 | `station-board:board/claims` · `station:http/changes` · `ui:f17-card-actions-model` · `ui:f17-card-progress` | giao diện |
| AC-17-29 | `station-board:board/cards` · `station:two-apps/work` · `ui:f17-card-form` | hai app, trạm thật · giao diện |
| AC-17-30 | `board:edits` · `board:station-outdated` · `station-link:changes` · `station-link:client-resend` · `station-link:client` | đơn vị |
| AC-17-31 | `station-board:board/history` · `station-board:store/changes` | đơn vị |
| AC-17-32 | `station:two-apps/agent-work` · `ui:f17-accept` | hai app, trạm thật · giao diện |
| AC-17-33 | `station:backup/backup` · `station:setup/setup` | đơn vị |
| AC-17-34 | `desktop:e2e/team-board` · `ui:f17-station-connect` · `ui:f17-station-limits` · `ui:f17-station-settings` | bản đóng gói · giao diện |
| AC-17-35 | `desktop:e2e/team-board` · `ui:f17-board-screen` · `ui:shell/screen-project` | bản đóng gói · giao diện |
| AC-17-36 | `board-take:take-rules` · `board:taker` · `ui:f17-run-bar` | giao diện |
| AC-17-37 | `board-take:take-rules` · `board:run-control` · `board:taker` · `ui:f17-card-progress` | giao diện |
| AC-17-38 | `board:run-control` · `station:two-apps/auto-work` · `station:two-apps/stop-all` · `ui:f17-run-bar` | hai app, trạm thật · giao diện |
| AC-17-39 | `board:mirror-many` · `board:taker` | đơn vị |
| AC-17-40 | `board:release-accept` · `station:two-apps/release` · `ui:f17-accept` | hai app, trạm thật · giao diện |
| AC-17-41 | `contracts:ui-settings-v2` · `ui:f17-hide-columns` | giao diện |
| AC-17-42 | `board-take:take-rules` · `board:rework-pr` · `engine-host:board-rework` · `engine-host:pr-fix` · `ui:f17-accept` | engine thật · giao diện |
| AC-17-43 | `engine-host:board-rework` · `ui:f17-card-feedback` | engine thật · giao diện |
| AC-17-44 | `board-take:take-rules` · `board:rework-pr` · `engine-host:pr-fix` | engine thật |
| AC-17-45 | `board:run-control` · `board:taker` · `engine-host:board` · `ui:f17-run-bar` | engine thật · giao diện |
| AC-17-46 | `board:plan` · `desktop:e2e/sprint-plan` · `station:two-apps/plan` · `ui:f17-plan` · `ui:f17-plan-fake` | bản đóng gói · hai app, trạm thật · giao diện |
| AC-17-47 | `station:two-apps/plan` · `ui:f17-plan-send` | hai app, trạm thật · giao diện |
| AC-17-48 | `board-plan:send` · `board:plan` · `station:two-apps/plan` · `ui:f17-plan` · `ui:f17-plan-fake` · `ui:f17-plan-model` | hai app, trạm thật · giao diện |
| AC-17-49 | `board-plan:send` · `board:plan` · `desktop:e2e/sprint-plan` · `station:two-apps/plan` · `ui:f17-plan-send` | bản đóng gói · hai app, trạm thật · giao diện |
| AC-17-50 | `board-plan:send` · `desktop:e2e/sprint-plan` · `station:two-apps/plan` · `ui:f17-plan-send` | bản đóng gói · hai app, trạm thật · giao diện |
| AC-17-51 | `board-plan:send` · `board:plan` · `station:two-apps/plan-cut` · `ui:f17-plan-send` | hai app, trạm thật · giao diện |
| AC-17-52 | `board-plan:send` · `station:two-apps/plan` · `station:two-apps/plan-cut` · `ui:f17-plan-send` | hai app, trạm thật · giao diện |
| AC-17-53 | `desktop:e2e/draft-cards` · `provider-claude:board-tools` · `ui:src/screens/sessions/chat/draft-block` | bản đóng gói · giao diện |
| AC-17-54 | `contracts:board/draft-read` · `ui:src/screens/sessions/chat/draft-block` | giao diện |
| AC-17-55 | `contracts:board/draft-check` · `contracts:board/draft-read` · `ui:src/screens/board/drafts/DraftsView` · `ui:src/screens/board/drafts/drafts-model` | giao diện |
| AC-17-56 | `board-drafts:create` · `desktop:e2e/draft-cards` · `station:two-apps/drafts` · `ui:f17-drafts-create` · `ui:f17-drafts-fake` | bản đóng gói · hai app, trạm thật · giao diện |
| AC-17-57 | `ui:f17-add-menu` · `ui:f17-drafts-connect` · `ui:f17-drafts-create` · `ui:f17-drafts-model` · `ui:src/screens/board/drafts/DraftsView` | giao diện |
| AC-17-58 | `contracts:board/draft-check` · `ui:src/screens/board/drafts/drafts-model` | giao diện |
| AC-17-59 | `contracts:board/table-cards` · `contracts:board/table-read` · `ui:src/screens/board/drafts/TableDrafts` · `ui:src/screens/board/drafts/table-model` | giao diện |
| AC-17-60 | `contracts:board/table-cards` · `ui:src/screens/board/drafts/TableDrafts` · `ui:src/screens/board/drafts/table-model` | giao diện |
| AC-17-61 | `contracts:board/suggest` · `ui:f17-suggest` | giao diện |
| INV-22 | `board:accept` · `board:rework-pr` · `board:start` · `contracts:board/board-api` · `station:two-apps/plan` · `ui:f17-accept` · `ui:f17-accept-model` | hai app, trạm thật · giao diện |
| INV-23 | `board-plan:send` · `contracts:board/station-fields` · `station-link:client` · `station:http/routes` | đơn vị |
| INV-24 | `board:start` · `contracts:board/station-api` · `contracts:board/station-fields` · `station-board:board/claims` · `station:two-apps/work` · `store:schema008` | hai app, trạm thật |

### AC-17-36 đến AC-17-41: phần đã kiểm và phần chưa có test

Test của AC-17-36 đến AC-17-41 (đọc ngày 2026-12-30). "Chưa có" là phần tiêu chí chưa có test, không phải lỗi đã thấy.

| AC | File test | Đã kiểm | Chưa có |
|---|---|---|---|
| AC-17-36 | `board-take/test/take-rules.test.ts`, `board/test/taker.test.ts` ("vừa mở app mà …, bản sao đã cũ → nói ngay lý do"), `board/test/station-outdated.test.ts`, `apps/ui/test/f17-run-bar.test.tsx` | Engine trả lý do `version_mismatch`, không phải `offline`, kể cả vừa mở app; màn hình ghi "trạm khác phiên bản" | — |
| AC-17-37 | `board/test/taker.test.ts` ("trạm từ chối thẻ trên cùng"), `board/test/run-control.test.ts`, `apps/ui/test/f17-card-progress.test.tsx` | Một, hai, ba lần từ chối; đổi thẻ; "Nhận tiếp"; lý do trên thẻ | Với trạm thật (đang dùng trạm giả) |
| AC-17-38 | `board/test/run-control.test.ts` ("một đang chạy, ba đang chờ …"), `apps/ui/test/f17-run-bar.test.tsx`, `apps/station/test/two-apps/auto-work.test.ts` ("Dừng hết"), `apps/station/test/two-apps/stop-all.test.ts` | Đủ ba loại chờ, cả với trạm thật và agent giả; số trong câu hỏi | Session con do workflow thật tạo ra (chưa bước nào tạo; test đặt thẳng loại chờ này) |
| AC-17-39 | `board/test/mirror-many.test.ts` (ba ca), `board/test/taker.test.ts` | Project thứ 9, tải lại trước 60 giây, máy không lấy việc theo bản cũ | Chín project với trạm thật (đang dùng trạm giả) |
| AC-17-40 | `apps/station/test/two-apps/release.test.ts` (hai ca), `board/test/release-accept.test.ts`, `apps/ui/test/f17-accept.test.tsx` | Đủ, với trạm thật và agent giả | — |
| AC-17-41 | `apps/ui/test/f17-hide-columns.test.tsx`, `packages/contracts/test/ui-settings-v2.test.ts` | Đủ các ý, trong app với engine giả; mở lại app kiểm bằng dữ liệu lưu | Đóng, mở lại bản đóng gói; đo bề rộng cột thật |

`board/` và `board-take/` nằm trong `packages/services/`.
