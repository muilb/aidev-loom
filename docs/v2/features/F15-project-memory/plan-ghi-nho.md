# F15, F17 — Ghi nhớ tạm và bài học: plan Phase 3

Đặc tả: [F15 §4.5](spec.md), [F17 §4.9](../F17-team-board/spec.md), F06 R21, 02 §3.7. Quyết định: ADR-043. Plan này chia T-15-30 và T-17-98 thành 16 task, mỗi task một PR vào `int/p3-board`. AC của từng task: [tasks F15](tasks.md), [tasks F17](../F17-team-board/tasks.md).

## 1. Thứ tự

| Đợt | Làm cùng lúc | Xong đợt này thì |
|---|---|---|
| 1 | T-15-31 `on_fail: ignore` · T-15-32 `summary: session` · T-15-34 migration (sau khi #1247 vào `int`) | Hai khoá dùng được cho mọi workflow, kể cả khi chưa có ghi nhớ |
| 2 | T-15-33 khoá `notes` và khai báo | Các máy có chung khai báo để làm tiếp |
| 3 | T-15-35 dựng file · T-15-36 lưu ghi nhớ · T-15-38 component dùng chung · T-17-99 trạm | Ghi nhớ được lưu; màn hình chạy với dữ liệu giả |
| 4 | T-15-37 xem trước và tạo PR · T-17-100 gửi lên trạm | Tạo được PR bài học |
| 5 | T-15-39 tab Ghi nhớ tạm · T-17-101 ghi nhớ trong sprint | Dùng được trên một máy và trong sprint |
| 6 | T-15-40 AI gom nhóm · T-15-41 bật sẵn và E2E · T-17-103 bài học từ ghi nhớ trên trạm | Nhóm dùng trạm tạo được PR bài học |
| 7 | T-17-102 đóng sprint ba phần | Đủ tính năng |

- **Khoá chung đi trước và riêng.** `memory: off` đã có từ Phase 2, nên chỉ thêm test ở T-15-33.
- **T-15-31 và T-15-33 đổi khai báo đang có** (thêm giá trị `on_fail`, bỏ hai event): code trước được, Owner duyệt từng PR lúc gộp.
- **Migration chờ #1247.** Sau migration này bản app cũ không mở được dữ liệu, nên phần chép dữ liệu trước khi nâng (T-16-73) phải có trước.
- **Bật sẵn để cuối (T-15-41).** Bật khi chưa có chỗ xem thì người dùng tốn token mà không thấy gì.
- **Component dùng chung trước ba màn dùng nó** (T-15-38 trước T-15-39, T-17-101, T-17-102).

## 2. Phần nào nằm ở đâu

| Phần | Nơi đặt |
|---|---|
| Khoá `on_fail: ignore`, `summary`, `notes`; khuôn ghi nhớ; lệnh, query, event | `contracts` |
| Bước phụ hỏng thì đi tiếp | `kernel/src/runner/flow.ts`, trước chỗ xét các lý do luôn dừng |
| Dựng tóm tắt session | `service-session-views`, từ dữ liệu có sẵn; bước `agent` nhận qua một cổng |
| Lưu, giới hạn, thay bản cũ, ghi nhớ của lần thất bại, xoá sau 30 ngày | gói mới `service-memory-notes` |
| Từ ghi nhớ thành file | `service-memory-lessons` (ADR-047), hàm thuần: vào là ghi nhớ và kho ở base, ra là danh sách file |
| Xem trước, khoá mã băm, tạo PR | `service-memory-notes`; git, `policy` và cách tạo PR đi qua cổng của `engine-host` |
| "Nhờ AI gom nhóm" | gói mới `service-memory-assist` (ADR-046); gọi AI đi qua cổng của `engine-host` |
| Gửi ghi nhớ lên trạm | gói mới `service-board-notes`, hàng chờ riêng nên không làm kẹt hàng chờ của thẻ |
| Trạm giữ ghi nhớ | `station-board`, migration số 2 của trạm |
| Danh sách, khung chi tiết, màn xem trước | `apps/ui/src/components/memory-notes/` |
| Luật chọn | `components/memory-notes/choose-model.ts`, hàm thuần |

**Kernel chỉ thêm khoảng 60 dòng**, hiện 7 350 / 8 000. Không phần nào của việc lưu hay tạo PR nằm trong kernel: nó gọi một cổng trong transaction kết quả bước, như cổng finding.

## 3. Trần dòng

| Package | Dự kiến | Trần | Vì sao |
|---|---|---|---|
| `service-memory-notes` (mới) | 1 100 | 1 400 | lưu và luật 350, dựng file 300, xem trước và PR 300, gom nhóm 100, nối lệnh 50 |
| `service-board-notes` (mới) | 300 | 400 | `service-board` chỉ còn 82 dòng |
| `station-board` | 1 100 | 1 200, giữ nguyên | thêm khoảng 180 |
| `service-session-views` | 720 | 800, giữ nguyên | thêm khoảng 150 cho tóm tắt |
| `apps/station` | 1 300 | 1 600, giữ nguyên | chỉ thêm đường nhận ghi nhớ |

Không nâng trần nào đang có. Gần chạm trần thì dừng và báo, không tự nâng.

## 4. Cỡ giao diện

Số dưới đây là ước lượng. Mỗi PR đo lại bằng `pnpm size` và ghi vào mô tả.

| Task | Thêm |
|---|---|
| T-15-31, T-15-32, T-15-33 | 4 KB |
| T-15-38 | 20 KB |
| T-15-39 | 10 KB |
| T-15-40, T-15-41 | 4 KB |
| T-17-101 | 10 KB |
| T-17-102 | 15 KB |
| **Cộng** | **63 KB** |

Bản lớn nhất đang chờ gộp lúc viết plan (#1245) là 2 481 629 B, nên tổng khoảng 2 546 000 B, trần 2 621 440 B. Chưa tính các PR khác đang mở. Các màn này đều tải sau khi mở app, không tính vào trần lúc mở app (ADR-039). Mỗi PR ghi cỡ đo được. PR nào làm tổng vượt 2 570 000 B thì báo Duet trước khi mở.

## 5. Chỗ khó

**T-15-34, migration 019** (T-10-51 lấy số khác khi làm). Dựng lại `memory_commits` để `session_id` và `approval_id` không bắt buộc, thêm `batch_id` và điều kiện đúng một trong hai kiểu. Chỗ đọc `memory_commits` theo session ở `engine-host/src/policy.ts` và `kernel/src/runner/git-provenance.ts` phải cho kết quả như cũ với dòng kiểu session. Trước khi bỏ `memory_proposals`, migration đếm dòng; có dòng nào thì dừng và báo, không xoá.

**T-15-37, PR không có session.** Phần đẩy branch, tạo PR và `policy` hiện đều nhận session.
- Luật của `policy` là hàm thuần và đã nhận danh sách commit memory được duyệt, nên dùng lại nguyên. Chỉ viết cổng đọc mới, chạy trên `base..commit` của lần chốt với luật lấy từ base.
- Phần đẩy và tạo PR tách ra một hàm nhận thư mục, branch, commit, tiêu đề và nội dung; session và lần chốt cùng gọi. Việc tách đi trong một commit riêng, không đổi hành vi, test cũ của `git.pr` phải xanh trước khi thêm phần mới.
- Lệnh tạo PR của project (`pr.command`, F10 R6c) chạy như với session, chỉ khi project đã tin cậy.
- App tắt giữa chừng: mở lại thì dòng đã `committed` mà chưa đẩy được mời "Tạo PR" tiếp, không tạo commit thứ hai.

**T-15-31, bước phụ hỏng.** Hết budget, mất đăng nhập và AI chết hiện luôn dừng session. `ignore` chỉ đỡ các lỗi **của chính bước đó**; huỷ, tạm dừng và app tắt giữa chừng giữ luật chung. Mỗi lý do có một test, kể cả khi bước phụ là bước cuối.

**T-17-100, điều kiện tự gửi.** Viết thành một bảng khoá trong code. Khoá nào của bước `agent` không có trong bảng thì không tự gửi. Một test so bảng đó với khuôn của bước, nên ai thêm khoá mới mà quên bảng thì test đỏ.

## 6. Kiểm

- PR chạm khuôn workflow (T-15-31, 32, 33, 41) chạy `f12-workflow-trust-complete.test.tsx` trước khi đẩy.
- PR đổi chữ trên màn hình chạy E2E trên nhánh trước khi xin review, ghi số lượt chạy và đủ ca đỏ vào mô tả.
- Mọi test dùng AI giả và remote giả. Không chạy AI thật, không tạo PR thật. Đo token thật là bước riêng sau sprint thử đầu tiên, hỏi Owner trước.
- **`--later` của F17 trong `package.json`:** T-17-100 bỏ AC-17-64. T-17-102 bỏ AC-17-65, 66, 67 và xoá hẳn `--later`.

## 7. Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Ghi nhớ của agent lọt vào prompt của session khác | Không có đường đọc ghi nhớ trong phần chèn memory; AC-15-37 thử ở mọi mức và mọi chiến lược |
| Nội dung trong PR khác nội dung đã xem | Dựng lại từ nguồn và so mã băm ngay trước khi commit; lệch thì từ chối (AC-15-39) |
| Ghi nhớ rời máy ngoài ý muốn | Danh sách được phép, mặc định không gửi (AC-17-64) |
| Ghi nhớ vô ích mà vẫn tốn token | Màn Memory hiện tỉ lệ ghi nhớ thành bài học, và nhắc khi dưới 10 % sau hai sprint (R51) |
| Trạm cũ, app mới | Trạm mới tự báo nhận được ghi nhớ; không báo thì app giữ ở máy |
