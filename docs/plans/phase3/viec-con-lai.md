# Việc còn lại của Phase 3

Rà ngày 2027-01-01, theo `int/p3-board` sau #1232. Nguồn là bảng việc của từng phần (`docs/v2/features/*/tasks.md`); việc nào xong thì sửa bảng đó trước, rồi bỏ dòng ở đây.

**Đang làm, không nằm trong ba nhóm dưới:** T-05-55, T-05-56, T-05-67 (#1233), T-05-68, T-07-35 (#1235), T-10-30 (#1234), T-10-31, T-13-28.

Độ lớn ước lượng theo số dòng code, chưa kể test: **nhỏ** dưới 150, **vừa** tới 400, **lớn** là phải chia nhiều PR.

## 1. Làm được ngay

Xếp theo lợi ích cho người dùng. Đặc tả của cả bốn việc đã duyệt.

| Thứ tự | Việc | Người dùng được gì | Mức | Độ lớn |
|---|---|---|---|---|
| 1 | T-03-41: công tắc "Theo vòng" ở dải bước | Session sửa đi sửa lại thì thấy từng vòng: vì sao mở vòng, agent nhận vấn đề gì, vòng đó đổi code gì | 2 | vừa |
| 2 | T-05-57: E2E bản đóng gói cho kit qua AI, sau khi T-05-56 vào | Không đổi màn hình; giữ cho phần nhập kit không hỏng lại | 1 | nhỏ |
| 3 | T-02-17: gợi ý workflow bằng Jev ở hộp Session mới | Gõ yêu cầu xong thì có gợi ý nên chọn workflow nào. Chỉ người đã bật Jev mới thấy | 2 | vừa |
| 4 | T-17-73: giới hạn số trang khi tải lịch sử thẻ | Trạm hỏng trả mãi trang đầy thì app không tải mãi. Hiếm gặp | 2 | nhỏ |

## 2. Chờ Owner quyết

| Việc | Câu cần hỏi | Mức | Độ lớn |
|---|---|---|---|
| Ghi memory từ session: F15 R37–R39 và T-09-11 (khối memory trên thẻ duyệt) | Đặc tả đã duyệt và xếp ở Phase 3 nhưng **chưa có dòng việc nào** cho phần ghi; T-09-11 đang bị chặn vì vậy. Làm trong Phase 3, hay dời sang phase sau? | 2 | lớn |
| Các điểm hỏi Jev về memory (`memory.*`: AC-14-17, 18, 19, AC-15-13) | Cũng chưa có dòng việc và chưa có test. Làm cùng phần ghi memory, hay dời? | 2 | vừa |
| T-10-52: truyền biến môi trường của project cho check, agent và lệnh tạo PR | Có làm trong Phase 3 không? Chưa có thì ai đăng nhập `glab` bằng `GITLAB_TOKEN` chưa dùng được lệnh tạo PR | 2 | vừa |
| T-12-79: chạy app sau proxy công ty (#932) | Bốn câu ở mục 4 của trang phân tích trong #932. Câu đầu tiên cần biết: nhóm có ai phải qua proxy không? | 2 | vừa |
| T-06-51: mỗi bước dùng `agent` của chính nó | Có cho hai bước cùng vai trò dùng hai agent khác nhau không? Phải sửa 02 §3.8 và §7.2 | 2 | lớn |
| T-08-15: trần số dòng đổi với file nhị phân | Ảnh từ khoảng 500 KB có thể vượt trần và cần người duyệt. Giữ như đã chọn, hay cho file nhị phân một trần riêng? | 2 | nhỏ |
| T-16-57: rút gọn bản build của app và trạm (#921) | PR giữ nháp tới hết sprint. Gộp được chưa? | 2 | nhỏ |
| T-10-51: chỉ mục tìm phiên của một PR | Không cần hỏi lúc này. Chỉ làm lại khi có máy thấy chậm, hoặc gộp kèm một migration khác | 2 | xong ở nhánh |
| #1050: thêm `gh-login.json` vào danh sách file ở 01 §5.1 | Đồng ý thêm một dòng vào tài liệu đã duyệt không? | 1 | nhỏ |

## 3. Chờ máy thật hoặc tài khoản thật

Code đã xong, còn phần chạy thử. Các bài thử có dùng AI sẽ tốn token, nên Owner chọn lúc chạy.

| Việc | Cần gì | Ghi vào đâu |
|---|---|---|
| T-10-42: thử `gh` thật, vòng sửa theo góp ý trên PR | Một repo thử trên GitHub | [thu-tay-gop-y-pr.md](thu-tay-gop-y-pr.md) |
| T-10-66: review, đăng nhận xét, đọc lại rồi giao sửa | Một repo thử trên GitHub, tài khoản Claude, và lời Owner cho đăng lên PR thật | phần bắt đầu từ PR: [thu-tay-bat-dau-tu-pr.md](thu-tay-bat-dau-tu-pr.md); phần đăng chưa có bài thử |
| T-07-22: Claude sửa, Codex review trên Windows | Tài khoản Claude và Codex | thư mục này |
| T-05-58: soạn workflow từ quy trình và kit thật, sau khi T-05-56 vào | Tài khoản Claude, một kit thật | thư mục này |
| T-17-86, T-17-91: soạn thẻ và gợi ý sprint | Windows, tài khoản Claude và Codex, ba repo thật, bảng 30 thẻ | [t-17-86-91-thu-ai.md](t-17-86-91-thu-ai.md) |
| T-17-45: chỉnh các con số của F17 | Số liệu của sprint thử đầu tiên | F17 §4 |
| T-18-01, T-18-13: đo ảnh đính kèm; dán và kéo thả trên Windows | Windows, tài khoản Claude và Codex | [t-18-01-do-anh.md](t-18-01-do-anh.md) |
| T-08-35: thử gợi ý `checks.yaml` | Ba repo thật: Java, .NET, PHP | [thu-tay-f08-checks.md](thu-tay-f08-checks.md) |
| T-10-32: thử tạo merge request | Một project GitLab thử, máy đã đăng nhập `glab` | F10 |
| #969: dùng hàm chung để đổi dấu ngoặc trong dữ liệu gửi Jev | Khoá Jev, khoảng 384 lượt gọi để so độ đúng trước và sau. Chưa có mã việc | mô tả #969 |

## Không thuộc Phase 3

F11 (`fanout`, session con) ở Phase 4, chưa có bảng việc.
