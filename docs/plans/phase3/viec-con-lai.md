# Việc còn lại của Phase 3

Rà ngày 2027-01-01, theo `int/p3-board` sau #1255. Nguồn là bảng việc của từng phần (`docs/v2/features/*/tasks.md`); việc nào xong thì sửa bảng đó trước, rồi bỏ dòng ở đây.

**Đang làm, có PR mở:** T-15-39 (#1278), T-15-37 (#1266, #1305), T-17-100 (#1269), T-15-40 (#1272), T-17-101 (#1276), T-17-103 (#1280), T-15-43 (#1286), T-15-44 (#1287), T-17-102. Vừa vào `int`: T-15-38 (#1263), T-15-42 (#1273), T-02-18 (#1268), T-15-35 (#1260), T-15-36 (#1262, #1270, #1271), T-17-99 (#1261), phần engine của T-02-17 (#1265), T-15-32 (#1257), T-15-33 (#1259), T-03-41 (#1241, #1256), T-03-43 (#1253), T-10-52 (#1248), T-15-31 (#1251), T-15-34 (#1258), đặc tả T-02-17 (#1252).

**Owner đã chốt ngày 2027-01-01:**

- **Ghi nhớ từ session: làm trong Phase 3, theo cách mới.** Trong sprint, session chỉ tạo ghi nhớ tạm. Khi đóng sprint, cả nhóm xem và bàn, người bấm đóng sprint chốt bài học. Thiếu bài học thành công hoặc thất bại thì app chỉ nhắc. Ghi nhớ của thẻ tự gửi lên trạm theo điều kiện ở F15 R37. Bước ghi nhớ bật sẵn trong workflow của app, tắt được. Đã chia 15 task (mục 1b). T-09-11 bỏ.
- **T-02-17: đang chọn Chat thì không gửi chữ nào cho Jev** để gợi ý workflow.
- **T-10-52: làm trong Phase 3**, chỉ cho lệnh tạo PR. Đã vào `int` (#1248).
- **T-16-73: app chép dữ liệu cũ trước khi nâng cấu trúc.** Đĩa đầy thì vẫn nâng và báo một lần; quay lại bản cũ theo hướng dẫn bằng tay. Đã vào `int` (#1247).
- **T-12-79 (chạy app sau proxy công ty): để sau**, làm khi có người cần. #932 vẫn mở.
- **#847 và #1000: đóng.**

Độ lớn ước lượng theo số dòng code, chưa kể test: **nhỏ** dưới 150, **vừa** tới 400, **lớn** là phải chia nhiều PR.

## 1. Làm được ngay

### 1a. Gợi ý workflow

Đặc tả đã vào `int` (#1252).

| Việc | Người dùng được gì | Mức | Độ lớn |
|---|---|---|---|
| T-02-17 (engine), rồi T-02-18 (giao diện): gợi ý workflow bằng Jev ở hộp Session mới. Cả hai đang có PR | Gõ yêu cầu xong thì có gợi ý nên chọn workflow nào. Chỉ project đã bật Jev và bật gợi ý mới thấy | 2 | vừa, hai PR |

### 1b. Ghi nhớ tạm và bài học

Mỗi task một PR. T-15-31 (#1251) và T-15-34 (#1258) đã vào `int`. Thứ tự, chỗ đặt code và trần ở [plan-ghi-nho.md](../../v2/features/F15-project-memory/plan-ghi-nho.md).

| Đợt | Task | Một việc | Cần trước | Máy |
|---|---|---|---|---|
| 6 | T-15-41 | Bật sẵn bước ghi nhớ trong workflow của app, E2E | T-15-39 | Cloud 1 |

**Gói `station-board` sắp đầy:** sau T-17-99 còn khoảng 14 dòng là tới trần 1 200. Việc nào của trạm sau đó phải tách gói trước. Gói `kernel` cũng gần đầy: 7 390 trên 8 000 dòng sau T-15-36.

### 1c. Gợi ý phạm vi trên thẻ duyệt

| Việc | Người dùng được gì | Mức | Độ lớn |
|---|---|---|---|
| T-14-19 (#1289, đang review): Jev tắt thì không đọc diff | Thẻ duyệt hiện sớm hơn, tới 5 giây trên máy chậm | 2 | nhỏ |
| T-08-38: bớt lệnh git của một lần đọc diff; Jev hết lượt hay chưa có khoá thì không đọc. Đang làm, gộp sau đợt năm | Máy chậm ít mất gợi ý phạm vi hơn | 2 | nhỏ |
| T-09-20: thẻ duyệt nói khi đọc thay đổi quá hạn (Owner đồng ý 2027-01-02, đang review) | Biết vì sao thẻ không có gợi ý phạm vi, thay vì chỉ log có ghi | 2 | nhỏ |

## 2. Chờ Owner quyết

| Việc | Câu cần hỏi | Mức | Độ lớn |
|---|---|---|---|
| Hai điểm hỏi Jev về memory ngoài phần ghi nhớ: `memory.relevant`, `memory.still_valid`, và ngân sách riêng của nhóm này (AC-14-17, AC-14-19, AC-15-13) | Chưa có dòng việc và chưa có test. Ba gợi ý ở màn chọn bài học (`memory.worth_keeping`, `memory.same`, `memory.conflicts`; AC-14-18, AC-15-14, AC-15-36) cũng chưa nối, chờ đo ngưỡng. Làm nốt ở Phase 3, hay dời? | 2 | vừa |
| T-06-51: mỗi bước dùng `agent` của chính nó | Có cho hai bước cùng vai trò dùng hai agent khác nhau không? Phải sửa 02 §3.8 và §7.2 | 2 | lớn |
| T-08-15: trần số dòng đổi với file nhị phân | Ảnh từ khoảng 500 KB có thể vượt trần và cần người duyệt. Giữ như đã chọn, hay cho file nhị phân một trần riêng? | 2 | nhỏ |
| T-16-57: rút gọn bản build của app và trạm (#921) | PR giữ nháp tới hết sprint. Gộp được chưa? | 2 | nhỏ |
| Nhãn nhiều thứ tiếng cho tham số và tiêu đề trong file workflow yml (chưa có mã việc) | Nhãn "Ghi nhớ tạm sau khi xong" của `implement` chỉ có tiếng Việt, app tiếng Nhật cũng hiện như vậy. Chờ xếp | 2 | vừa |
| **T-06-70** (đang làm, Cloud 1): thiếu agent cho vai trò của một bước không bắt buộc (bước đang tắt, hoặc bước khai `on_fail: ignore` như bước ghi nhớ) thì vẫn tạo được session và bỏ qua bước đó | Hôm nay thiếu agent cho một vai trò bất kỳ là không tạo được session. Làm trước T-15-41, và trước khi đưa `int` vào `main` | 2 | vừa |
| T-10-51: chỉ mục tìm phiên của một PR | Không cần hỏi lúc này. Chỉ làm lại khi có máy thấy chậm, hoặc gộp kèm một migration khác | 2 | xong ở nhánh |
| Dọn branch **trên máy** | App chỉ dọn branch trên remote (F10 R9); branch trên máy của session và của PR bài học nằm lại mãi. Có làm phần dọn trên máy, chung một luật cho mọi loại branch không? Chưa có mã việc | 2 | vừa |
| #1050: thêm `gh-login.json` vào danh sách file ở 01 §5.1 | Đồng ý thêm một dòng vào tài liệu đã duyệt không? | 1 | nhỏ |

**Dung lượng gói giao diện** (đo 2027-01-02 ở `int` `d928d842`, trần theo ADR-048): code còn **29 865 B**, chữ tiếng Việt còn 8 455 B, chữ tiếng Nhật còn 9 136 B. Trần code đầy lại sau khoảng hai đợt rưỡi cỡ đợt sáu.

- Không thư viện nào vào gói hai lần, không file nào nằm ở hai gói. Chữ: tiếng Nhật 231 KB, tiếng Việt 176 KB.
- Làm gọn chữ lúc đóng gói thì bớt được 135 tới 228 KB. Duet chọn **chưa làm**, vì người dùng không được gì: lúc mở app vẫn phải dựng lại chữ, mà chữ trong bản đóng gói thì khó tìm hơn.
- Bỏ câu lỗi tiếng Anh có sẵn của `zod` bớt 3 KB. **Không làm**: câu lỗi đó có thể hiện ở màn soạn workflow.
- Trần đếm riêng code và chữ của từng ngôn ngữ, nới tổng 40 960 byte (1,6 %): Owner đồng ý 2027-01-02 (#1310). Chạm trần nào thì tìm phần cắt được trước.

## 3. Chờ máy thật hoặc tài khoản thật

Code đã xong, còn phần chạy thử. Các bài thử có dùng AI sẽ tốn token, nên Owner chọn lúc chạy.

| Việc | Cần gì | Ghi vào đâu |
|---|---|---|
| T-10-42: thử `gh` thật, vòng sửa theo góp ý trên PR | Một repo thử trên GitHub | [thu-tay-gop-y-pr.md](thu-tay-gop-y-pr.md) |
| T-10-66: review, đăng nhận xét, đọc lại rồi giao sửa | Một repo thử trên GitHub, tài khoản Claude, và lời Owner cho đăng lên PR thật | phần bắt đầu từ PR: [thu-tay-bat-dau-tu-pr.md](thu-tay-bat-dau-tu-pr.md); phần đăng: [thu-tay-dang-nhan-xet-pr.md](thu-tay-dang-nhan-xet-pr.md) |
| T-07-22: Claude sửa, Codex review trên Windows | Tài khoản Claude và Codex | thư mục này |
| T-02-19: đo lại ngưỡng gợi ý workflow với danh sách workflow của app, sau T-02-17 | Khoá Jev, 64 câu mẫu trở lên | ADR-010 |
| T-05-58: soạn workflow từ quy trình và kit thật | Tài khoản Claude, một kit thật | thư mục này |
| T-17-86, T-17-91: soạn thẻ và gợi ý sprint | Windows, tài khoản Claude và Codex, ba repo thật, bảng 30 thẻ | [t-17-86-91-thu-ai.md](t-17-86-91-thu-ai.md) |
| T-17-45: chỉnh các con số của F17 | Số liệu của sprint thử đầu tiên | F17 §4 |
| T-18-01, T-18-13: đo ảnh đính kèm; dán và kéo thả trên Windows | Windows, tài khoản Claude và Codex | [t-18-01-do-anh.md](t-18-01-do-anh.md) |
| T-08-35: thử gợi ý `checks.yaml` | Ba repo thật: Java, .NET, PHP | [thu-tay-f08-checks.md](thu-tay-f08-checks.md) |
| T-10-32: thử tạo merge request | Một project GitLab thử, máy đã đăng nhập `glab` | F10 |
| #969: dùng hàm chung để đổi dấu ngoặc trong dữ liệu gửi Jev | Khoá Jev, khoảng 384 lượt gọi để so độ đúng trước và sau. Chưa có mã việc | mô tả #969 |

## Không thuộc Phase 3

F11 (`fanout`, session con) ở Phase 4, chưa có bảng việc.
