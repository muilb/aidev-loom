# F17 — Bảng việc nhóm: tasks Phase 3 (draft, chờ Owner duyệt)

Plan: [plan.md](plan.md). Mỗi task một PR dưới 400 dòng, tiêu đề `T-17-xx: …`. Nhánh, thứ tự và cách chia làn: plan §2.
Chưa làm code cho tới khi Owner duyệt plan và giao từng làn.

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
| T-17-05 | **Dựng khung `apps/station` và `service-board`**: `package.json`, trần dòng 2 200 và 1 800 trong `size-check`, luật phụ thuộc, CODEOWNERS, luật mức rủi ro cho `apps/station`; CI chạy test trạm thêm trên ubuntu, có một test mở `better-sqlite3` trên Linux; khai sẵn phụ thuộc chỉ dùng cho test tích hợp. Đã xong (#751) | R29, ADR-019 §2, NFR-07 | — | N | cloud | main | 2 | done |
| T-17-06 | **Tách danh sách đăng ký handler khỏi `engine.ts`** sang `registrars.ts`: file đang đúng 400 / 400 dòng nên chưa nối thêm được gì. Không đổi hành vi, không sửa test | — | — | N | cloud | int | 2 | todo |
| T-17-07 | **Có chỗ cho màn mới trong gói giao diện** theo lựa chọn của Owner (plan §10 câu 1): ADR nâng trần 1,75 MiB kèm sửa `size-check`; hoặc cắt gói hiện tại | ADR-015 | Owner chọn | N | cloud | main | 2 | done |

### Đợt 1 — bảng dùng chung cho việc tự làm (M1)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-08 | **Trạm lưu thẻ và lịch sử**: migration của trạm, tạo / sửa / sắp thứ tự / chuyển / huỷ thẻ, bình luận; số bản; mỗi thay đổi một dòng lịch sử không sửa được | R28, R34; AC-17-29 (phần trạm), AC-17-31 | T-17-02, T-17-05 | A | cloud | int | 2 | todo |
| T-17-09 | **Trạm mở và đóng sprint**: một sprint mở mỗi project; đóng thì đưa từng thẻ chưa xong về backlog hoặc sang sprint sau | R8; AC-17-25 (phần trạm) | T-17-08 | A | cloud | int | 2 | todo |
| T-17-10 | **Trạm cho một máy giữ thẻ, nhận kết quả và review**: cấp mã giữ, trả lại, "mất liên lạc" sau 30 phút, kết quả từ mã giữ cũ thành bình luận, chỉ người khác mới xác nhận xong hay báo cần sửa | R15, R21, R22, R26, R27; AC-17-04, AC-17-11, AC-17-12, AC-17-28 (phần trạm); INV-24 | T-17-09 | A | cloud | int | 2 | todo |
| T-17-11 | **Trạm tự tạo chứng chỉ và mở cổng HTTPS**: ghép chứng chỉ theo plan §4, tính dấu nhận dạng, `hello`, giới hạn cỡ yêu cầu; test bằng cách nối thật và đọc lại chứng chỉ | R2, R33; AC-17-20 (phần trạm) | T-17-02, T-17-05 | A | cloud | int | 2 | todo |
| T-17-12 | **Mã mời, khoá từng máy và dòng lệnh của người giữ trạm**: `init`, `start`, `invite`, `devices`, `revoke`, `cert show`, `cert renew`, `status`; đặt và kiểm quyền thư mục dữ liệu; mã mời 128 bit và giới hạn số lần nhập sai; mặc định chỉ nghe ở địa chỉ mạng nội bộ, địa chỉ khác phải khai báo rõ (plan §7); chạy được từ repo | R1, R4, R32b, R35; AC-17-17, AC-17-33 (thư mục dữ liệu) | T-17-08, T-17-11 | A | cloud | int | 2 | todo |
| T-17-13 | **Trạm nhận lệnh và đẩy thay đổi cho app**: `commands` chống làm hai lần, kết quả đã nhớ gắn với từng máy, ảnh chụp bảng, kết nối giữ mở đẩy từng thay đổi và tiếp từ số cuối, che secret lần hai trước khi lưu | R25, R30; AC-17-10, AC-17-14 (phần trạm) | T-17-10, T-17-12 | A | cloud | int | 2 | todo |
| T-17-14 | **Engine gọi trạm qua HTTPS đã ghim chứng chỉ**: đọc dấu lần đầu mà chưa gửi gì, từ chối chứng chỉ khác, chỉ so chứng chỉ, không so tên máy hay IP (plan §4), nghe thay đổi, tự nối lại, nhận ra lệch phiên bản; kiểm nối được từ bản đóng gói Electron | R2, R2b, R24, R33; AC-17-20, AC-17-21, AC-17-30 (phần engine) | T-17-02, T-17-05 | B | cloud | int | 2 | todo |
| T-17-15 | **Cất khoá máy ở main**: `station-key.json` bằng `safeStorage`, gửi lại khi engine khởi động lại, xoá khi ngắt hoặc bị thu hồi; kiểm khoá không có trong env của agent, log, `aidev.db`, gói chẩn đoán | R31; AC-17-16 | T-17-04 | B | cloud | int | 2 | todo |
| T-17-16 | **Nối, ngắt trạm và ghép project**: `probe`, `confirmCert`, `join`, `leave`, `linkProject`, `status`; gợi ý project theo địa chỉ repo; `linkProject` lưu `settings_json.board` bằng hàm ghi nội bộ (`project.update` từ chối khoá này) qua port do `engine-host` nối, không import `service-project`; chưa nối thì không mở kết nối nào; event `board_station_changed` | R1–R4, R35; AC-17-17, AC-17-19, AC-17-21, AC-17-24 (phần engine) | T-17-06, T-17-14, T-17-15, T-17-47 | B | cloud | int | 2 | todo |
| T-17-17 | **Bản sao bảng để xem và cửa gửi duy nhất**: `board.get`, `board.card`, topic `board`; mất mạng chỉ xem; mọi lệnh sửa thẻ, sprint, review, việc tự làm đi qua `outgoing.ts` (che secret, chỉ trường đã khai báo) | R19, R24, R28, R30, R32; AC-17-14, AC-17-15, AC-17-26, AC-17-30 (phần engine); INV-23 | T-17-16 | B | cloud | int | 2 | todo |
| T-17-18 | **Khung màn Bảng việc**: icon và `Ctrl+6`, sidebar project / sprint / "Việc của tôi", trang hướng dẫn nối trạm; engine giả của bảng việc cho cả làn C. Phím mới ở `contracts` là một PR nhỏ vào `main` trước | R35; AC-17-35 | T-17-03, #745 | C | cloud | int | 1 | doing |
| T-17-19 | **Năm cột và chuyển thẻ**: `model.ts` xếp cột và lọc, thẻ, mục "Chuyển sang" bằng bàn phím, rồi kéo thả gọi cùng hàm; hỏi trước khi huỷ thẻ | R9, F17 §5, NFR-09 | T-17-07, T-17-18 | C | cloud | int | 1 | todo |
| T-17-20 | **Chi tiết thẻ và form tạo, sửa**: báo mục còn thiếu để "Sẵn sàng", giữ chữ đang viết khi có bản mới hơn và đặt hai bản cạnh nhau | R5, R28; AC-17-22 (cỡ L), AC-17-29 (phần màn hình) | T-17-19 | C | cloud | int | 1 | todo |
| T-17-21 | **Hộp mở và đóng sprint**: tên, mục tiêu, ngày; khi đóng chọn chỗ cho từng thẻ chưa xong | R8; AC-17-25 (phần màn hình) | T-17-20 | C | cloud | int | 1 | todo |
| T-17-22 | **Settings › Trạm và ô ghép project ở Projects › Tổng quan**: nhập địa chỉ, so và xác nhận dấu, nhập mã mời, ngắt; năm giá trị của máy này | F12 R26, R3, R12; AC-17-20, AC-17-21, AC-17-24, AC-17-34 (phần màn hình) | T-17-07, T-17-18 | C | cloud | int | 1 | todo |
| T-17-23 | **Nút trên thẻ cho việc tự làm và review**: Bắt đầu, dán link PR, Trả lại, Xác nhận xong, Cần sửa kèm lý do, bình luận, lịch sử; dải "đang mất kết nối" và "lệch phiên bản" | R19, R21, R22, R24, R33; AC-17-12, AC-17-26, AC-17-28, AC-17-30 (phần màn hình) | T-17-21 | C | cloud | int | 1 | todo |
| T-17-24 | **Test hai app với một trạm thật, việc tự làm**: hai engine và một trạm trong một test, đi từ mời máy tới "Xong"; sai chứng chỉ, thu hồi máy, hai người cùng sửa | AC-17-12, AC-17-17, AC-17-21, AC-17-24, AC-17-26, AC-17-29 | T-17-13, T-17-17 | D | cloud | int | 2 | todo |
| T-17-25 | **M1: thử tay trên một máy, hai người**: bản đóng gói mở hai lần với hai `AIDEV_HOME`, trạm chạy từ repo; viết các bước thử và ghi kết quả vào `docs/plans/phase3/` | M1 | T-17-22, T-17-23, T-17-24 | D | local | int | 0 | todo |
| T-17-47 | **Tách phần dọn worktree và branch khỏi `service-project`** sang `service-project-cleanup` (ADR-022), vì `service-project` chạm trần 1 600 dòng mà T-17-16 cần thêm hàm ghi. Chỉ di chuyển, không đổi hành vi, giữ tên export cũ | ADR-022, F10 R9 | — | Máy yếu | local | main | 2 | done |

### Đợt 2 — máy chạy việc khi bấm "Bắt đầu" (M2)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-26 | **Hàng chờ gửi tiến độ và kết quả**: ghi cùng lúc với thay đổi của session, còn sau khi tắt app, gửi đúng thứ tự khi nối lại, gộp tiến độ tối đa một lần mỗi 5 giây | R18, R25; AC-17-10 (phần engine) | T-17-17 | B | cloud | int | 2 | todo |
| T-17-27 | **Ghi việc đã nhận và biết khi nào phải nhận lại**: `acceptPreview`, `accept`, so mã băm nội dung và bản workflow, event `board_card_accepted` | R10, R11, R12; AC-17-05, AC-17-06; INV-22 | T-17-17 | B | cloud | int | 2 | todo |
| T-17-28 | **Màn nhận việc**: hiện trọn yêu cầu và điều kiện xong, dấu ký tự ẩn và cảnh báo, workflow, cỡ, chọn từng thẻ; chuyển `HiddenText` thành component chung và cho màn tin cậy workflow dùng lại | R10, R10b; AC-17-32 | T-17-23, T-17-27 | C | cloud | int | 1 | todo |
| T-17-29 | **Bấm "Bắt đầu" thì giữ thẻ rồi tạo session**: `session.create` với đúng bản workflow đã nhận, budget theo cỡ, duyệt plan khi cỡ M; lỗi thì trả thẻ kèm lý do; event `board_card_claimed`, `board_card_released` | R6, R7, R15, R16; AC-17-03, AC-17-04, AC-17-06, AC-17-22; INV-21, INV-22, INV-24 | T-17-26, T-17-27 | B | cloud | int | 2 | todo |
| T-17-30 | **Theo dõi session để cập nhật thẻ**: bước hiện tại, chờ duyệt, "bị chặn" kèm lý do, link PR sang "Chờ review", nhắc dán link khi không có `gh`; thẻ bị huỷ hay trả lại thì báo người dùng | R18, R19, R20, R27; AC-17-11, AC-17-26, AC-17-27 | T-17-29 | B | cloud | int | 2 | todo |
| T-17-31 | **Tiến độ trên thẻ và nút "Mở session"**: bước, chờ duyệt, bị chặn, "Cần nhận lại"; chỉ hiện "Mở session" khi session ở máy này | R11, R18, R20; AC-17-05, AC-17-27 (phần màn hình) | T-17-28 | C | cloud | int | 1 | todo |
| T-17-32 | **Test mức 0 với trạm thật và agent giả**: nhận, bắt đầu, duyệt, PR, "Chờ review"; nội dung đổi, hai máy cùng xin; quét dữ liệu trạm tìm khoá mẫu và mã nguồn; agent in env | AC-17-03, AC-17-04, AC-17-05, AC-17-14, AC-17-15, AC-17-16, AC-17-27 | T-17-24, T-17-30 | D | cloud | int | 2 | todo |
| T-17-33 | **E2E bản đóng gói, mức 0**: app thật nối trạm, từ nhập mã mời tới "Chờ review"; `Ctrl+6`; mở lại app; ảnh chuẩn màn Bảng việc VI và JA | AC-17-20, AC-17-34, AC-17-35 | T-17-22, T-17-31, T-17-32 | D | cloud | int | 0 | todo |
| T-17-34 | **M2: thử tay với Claude thật**: một thẻ cỡ S và một thẻ cỡ M trên repo thử, tới PR thật; ghi kết quả vào `docs/plans/phase3/` | M2 | T-17-33 | D | local | int | 0 | todo |

### Đợt 3 — sửa sau review và máy tự lấy việc (M3)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-35 | **`session.fork` nhận yêu cầu, tham số, budget và bản workflow mới** (contracts và khoảng 25 dòng ở lõi); vắng các trường này thì chạy như hiện nay. Đã xong (#752) | F17 §6, F10 R8 | — | B | cloud | main | 2 | done |
| T-17-36 | **Lần sửa là session mới và PR mới**: tách từ commit cuối, thêm lý do cần sửa; máy không có session trước thì chỉ làm lại từ base sau khi đồng ý; thẻ ghi PR cũ đã được thay | R22, R23, R23b; AC-17-13, AC-17-23 | T-17-30, T-17-35 | B | cloud | int | 2 | todo |
| T-17-37 | **Máy tự lấy thẻ đã nhận**: `take-rules.ts` tính đủ điều kiện R13 và lý do chờ; `taker.ts` lấy lần lượt, không lấy khi mất mạng hay lệch phiên bản | R12, R13, R14; AC-17-02, AC-17-06, AC-17-07 | T-17-30 | B | cloud | int | 2 | todo |
| T-17-38 | **Tạm dừng, "Nhận tiếp" và "Dừng hết"**: còn sau khi mở lại app; dừng hết huỷ đúng các session từ thẻ, giữ session chờ duyệt | R13, R17; AC-17-08, AC-17-09; NFR-05 | T-17-37 | B | cloud | int | 2 | todo |
| T-17-39 | **Thanh nút chạy và lý do chờ trên màn hình**: Tạm dừng, Nhận tiếp, Dừng hết có hỏi xác nhận, dòng "Chờ: …"; màn nhận ghi "sẽ làm lại từ branch base"; thẻ ghi PR mới thay PR cũ; cửa sổ project chỉ hiện bảng của project đó | R14, R17, R23b, F16 R24; AC-17-07, AC-17-09, AC-17-23 (phần màn hình) | T-17-31, T-17-36, T-17-38 | C | cloud | int | 1 | todo |
| T-17-40 | **Test mức 1 và mất mạng với trạm thật**: ba thẻ chạy lần lượt, chạm từng giới hạn, ngắt mạng rồi tắt mở app, trả lại thẻ của máy mất liên lạc, sửa sau review | AC-17-02, AC-17-07 … AC-17-11, AC-17-13, AC-17-23; INV-22, INV-23, INV-24 | T-17-32, T-17-36, T-17-38 | D | cloud | int | 2 | todo |

### Đợt 4 — trạm chính thức và nghiệm thu (M4)

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-41 | **Sao lưu hằng ngày và khôi phục**: 14 bản ở thư mục khác, kiểm quyền thư mục trước mỗi lần, không kèm khoá riêng của chứng chỉ; `backup now`, `restore`; app tải lại cả bảng sau khôi phục | R32, R32b; AC-17-18, AC-17-33 (thư mục sao lưu) | T-17-13, T-17-17 | A | cloud | int | 2 | todo |
| T-17-42 | **Bản cài trạm cho Windows và Linux**: file nén kèm `node`, `better-sqlite3` đúng hệ; mẫu dịch vụ systemd và Task Scheduler; hướng dẫn người giữ trạm; CI build và chạy thử cả hai bản | NFR-07, ADR-019 | T-17-41 | A | cloud | int | 2 | todo |
| T-17-43 | **E2E bản đóng gói, mức 1**: nhận ba thẻ, chạy lần lượt, tạm dừng rồi mở lại app, dừng hết | AC-17-02, AC-17-08, AC-17-09 | T-17-33, T-17-39, T-17-40 | D | cloud | int | 0 | todo |
| T-17-44 | **M4: thử hai người, hai máy Windows, một trạm**: trạm từ bản cài; một thẻ cỡ S từ "Backlog" tới "Xong" với PR thật; ghi kết quả vào `docs/plans/phase3/` | AC-17-01 | T-17-42, T-17-43 | D | hai máy | int | 0 | todo |
| T-17-45 | **Đóng F17**: INV của Phase 3 vào 03 §2 và `PHASE_INVS`; bảng AC → test; đề xuất chỉnh các con số sau sprint thử đầu tiên bằng PR sửa spec | F17 §4 "Về các con số", INV-22 … INV-24 | T-17-44 | D | cloud | main | 2 | todo |
| T-17-68 | **Lịch sử thẻ tải theo trang**: khai báo `historyAfter` vào `main` trước; rồi trạm đọc tham số bằng `CardLogQuerySchema`, sai thì trả `invalid_input`; app đọc từng trang từ số lúc nhận khi xét thẻ bị trả lại. Test: hơn 500 dòng thì đọc đủ, không hổng; gặp trạm cũ (nhận lại đúng 500 dòng cũ) thì dừng, không đọc lặp, và khi không chắc thấy đủ thì coi như bị trả lại, như trước | R11, R33, R34 | — | B | cloud | main (khai báo), int | 2 | todo |

### Đợt 5 — lập sprint

Thứ tự và cách làm ở [plan §11](plan.md#11-lập-sprint-r36r41).

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-76 | **Đặc tả và khai báo lập sprint**: R36–R41, plan §11, ADR-031, `contracts/src/board/plan.ts`, lệnh `board.plan.*`, tin `plan` | R36–R41 | — | D | cloud | main | 2 | doing |
| T-17-77 | **Engine giữ bản nháp**: gói `service-board-plan` (ADR-031), migration 013 `board_plan`, `board.plan.get`, `save`, `discard`; dọn khi bỏ ghép hoặc gỡ project | R37, R38; AC-17-46 (phần engine) | T-17-76 | B | cloud | int | 2 | todo |
| T-17-78 | **Đưa cả nhóm sang "Sẵn sàng"**: `batch.ts` gửi theo loạt có mã cố định, `send.ts`, `board.plan.send`, `resume`; mở, đóng rồi mở, hoặc thêm vào sprint; tin `plan` | R40, R41; AC-17-48 (phần lệnh), AC-17-49 đến AC-17-52 (phần engine) | T-17-77 | B | cloud | int | 2 | todo |
| T-17-79 | **Màn Lập sprint**: chọn thẻ, gán nhiều thẻ, xếp thứ tự bằng kéo thả và bàn phím, mục còn thiếu, khối lượng, chép Markdown; engine giả cho `board.plan.*` | R36, R39; AC-17-46, AC-17-48 (phần màn hình) | T-17-76 | C | cloud | int | 1 | todo |
| T-17-80 | **Thẻ vừa đổi, đưa đi và đưa tiếp**: xác nhận bản mới, chọn đóng hay thêm vào sprint, hộp xác nhận, tiến độ, thẻ bị từ chối, trả lại người cũ, đang chờ ai nhận | R38, R40, R41; AC-17-47, AC-17-50 đến AC-17-52 (phần màn hình) | T-17-79 | C | cloud | int | 1 | todo |
| T-17-81 | **Thử chung**: hai app với trạm thật (mất mạng ở từng chỗ, mất câu trả lời, hai người cùng lập, tắt mở app) và E2E bản đóng gói từ soạn tới "Sẵn sàng" | AC-17-46 đến AC-17-52 | T-17-78, T-17-80 | D | cloud | int | 2 | todo |

### Đợt 6 — thẻ nháp và AI gợi ý

Làm theo thứ tự trong bảng, sau Đợt 5; cách làm ở [plan §12](plan.md#12-thẻ-nháp-và-ai-gợi-ý-r42r49).

| Task | Mô tả | AC / INV | Phụ thuộc | Làn | Môi trường | Đích | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-17-82 | **Khai báo thẻ nháp**: khuôn thẻ nháp, lệnh tạo nhiều thẻ, event trước khi gửi và sau mỗi thẻ (F13), dấu ngăn phần kèm; 02 §10, §11, §13 | R42, R45; F04 R11 | T-17-76 | D | cloud | main | 2 | doing |
| T-17-83 | **Đọc và kiểm khối thẻ nháp**: hàm thuần, lỗi theo từng thẻ, so tiêu đề, mã gửi | R43, R44; AC-17-54, AC-17-55 (phần hàm) | T-17-82 | A | cloud | main | 2 | doing |
| T-17-84 | **Ghép tin "Soạn thẻ"**: khuôn, workflow có thật, thẻ đang mở trong khung dữ liệu, trần 8 000 ký tự; tách phần kèm lúc hiện | R43; F04 R11; AC-04-17 (phần hàm) | T-17-83 | A | cloud | main | 2 | doing |
| T-17-85 | **Engine tạo nhiều thẻ**: dùng `batch.ts`, ghi event, gửi lại lệnh chưa rõ kết quả rồi mới so tiêu đề, dừng khi bị từ chối, kiểm trần số thẻ | R45, INV-10; AC-17-56 (phần engine) | T-17-78, T-17-83 | B | cloud | int | 2 | todo |
| T-17-86 | **Thử với Claude và Codex thật** trên ba repo: tỷ lệ đúng khuôn, token mỗi lần, thẻ có dùng được không; ghi vào `docs/plans/phase3/` | R43 | T-17-84 | D | Windows, tài khoản thật | main | 0 | todo |
| T-17-87 | **Giao diện soạn thẻ**: nút "Soạn thẻ", gập phần kèm, khối thẻ trong hội thoại, màn thẻ nháp, "Nhờ AI sửa lỗi" | R43, R44, R46; F04 R11; AC-17-53, AC-17-54, AC-17-55, AC-17-58, AC-04-16, AC-04-17 | T-17-86 | C | cloud | int | 1 | todo |
| T-17-88 | **Tạo và tạo tiếp**: tiến độ, "Đã tạo", hỏi khi trùng, "Nhờ AI soạn" ở Bảng việc, chép Markdown; E2E bản đóng gói | R44, R45; AC-17-53, AC-17-56, AC-17-57 | T-17-85, T-17-87 | C | cloud | int | 1 | todo |
| T-17-89 | **Khối gợi ý sprint**: ghép tin kèm danh sách Backlog, đọc khối, lọc số thẻ, bỏ tên người; hàm thuần | R49; AC-17-61 (phần hàm) | T-17-84 | A | cloud | main | 2 | todo |
| T-17-90 | **Đổ gợi ý vào kế hoạch**: hỏi trước khi thay, thứ tự kèm lý do, nhận điều kiện xong từng thẻ | R49; AC-17-61 | T-17-80, T-17-89 | C | cloud | int | 1 | todo |
| T-17-91 | **Thử gợi ý với Claude và Codex thật** trên bảng 30 thẻ | R49 | T-17-90 | D | Windows, tài khoản thật | main | 0 | todo |
| T-17-92 | **Đọc bảng dán, CSV, Markdown**: dấu ngăn, ô nhiều dòng, UTF-8 và Shift-JIS, đoán cột, ghép cột thành thẻ nháp; bộ file mẫu tiếng Việt và Nhật; hàm thuần | R47, R48; AC-17-59 (phần hàm) | T-17-83 | A | cloud | main | 2 | todo |
| T-17-93 | **Bước ghép cột**: ví dụ dưới mỗi cột, phần chưa dùng tới, hỏi tên lạ, chọn lại cách đọc, nối vào màn thẻ nháp; E2E | R47, R48; AC-17-59, AC-17-60 | T-17-88, T-17-92 | C | cloud | int | 1 | todo |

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
| AC-17-14 | T-17-13, T-17-17, **T-17-32** |
| AC-17-15 | T-17-17, **T-17-32** |
| AC-17-16 | T-17-15, **T-17-32** |
| AC-17-17 | T-17-12, T-17-16, **T-17-24** |
| AC-17-18 | **T-17-41** |
| AC-17-19 | **T-17-16** |
| AC-17-20 | T-17-11, T-17-14, T-17-22, **T-17-33** |
| AC-17-21 | T-17-14, T-17-16, T-17-22, **T-17-24** |
| AC-17-22 | T-17-01, T-17-20, **T-17-29** |
| AC-17-23 | T-17-36, T-17-39, **T-17-40** |
| AC-17-24 | T-17-16, T-17-22, **T-17-24** |
| AC-17-25 | T-17-09, **T-17-21** |
| AC-17-26 | T-17-17, T-17-23, **T-17-24** (tự làm), **T-17-30** (không có `gh`) |
| AC-17-27 | T-17-30, T-17-31, **T-17-32** |
| AC-17-28 | **T-17-10**, T-17-23 |
| AC-17-29 | T-17-08, T-17-20, **T-17-24** |
| AC-17-30 | T-17-14, T-17-17, **T-17-23** |
| AC-17-31 | **T-17-08** |
| AC-17-32 | **T-17-28** |
| AC-17-33 | T-17-12, **T-17-41** |
| AC-17-34 | T-17-22, **T-17-33** |
| AC-17-35 | T-17-18, **T-17-33** |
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
