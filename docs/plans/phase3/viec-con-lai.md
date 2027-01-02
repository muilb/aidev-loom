# Việc còn lại của Phase 3

Rà ngày 2027-01-02, theo `int/p3-board` sau #1322. Nguồn là bảng việc của từng phần (`docs/v2/features/*/tasks.md`); việc nào xong thì sửa bảng đó trước, rồi bỏ dòng ở đây.

**Phần code của Phase 3 đã vào `main`** (#1323, 2027-01-02). Còn lại là vài việc nhỏ (mục 1), các câu chờ Owner (mục 2) và các bài thử với máy, tài khoản hoặc repo thật (mục 3). Gợi ý workflow (T-02-17, T-02-18), ghi nhớ tạm và bài học (T-15-31 … T-15-44, T-17-99 … T-17-103), T-06-70, T-08-38, T-09-20, T-14-19 đều xong.

**Owner đã chốt ngày 2027-01-01:**

- **Ghi nhớ từ session: làm trong Phase 3, theo cách mới.** Trong sprint, session chỉ tạo ghi nhớ tạm. Khi đóng sprint, cả nhóm xem và bàn, người bấm đóng sprint chốt bài học. Thiếu bài học thành công hoặc thất bại thì app chỉ nhắc. Ghi nhớ của thẻ tự gửi lên trạm theo điều kiện ở F15 R37. Bước ghi nhớ bật sẵn trong workflow của app, tắt được. Các task ở [plan-ghi-nho.md](../../v2/features/F15-project-memory/plan-ghi-nho.md) đã xong. T-09-11 bỏ.
- **T-02-17: đang chọn Chat thì không gửi chữ nào cho Jev** để gợi ý workflow.
- **T-10-52: làm trong Phase 3**, chỉ cho lệnh tạo PR. Đã vào `int` (#1248).
- **T-16-73: app chép dữ liệu cũ trước khi nâng cấu trúc.** Đĩa đầy thì vẫn nâng và báo một lần; quay lại bản cũ theo hướng dẫn bằng tay. Đã vào `int` (#1247).
- **T-12-79 (chạy app sau proxy công ty): để sau**, làm khi có người cần. #932 vẫn mở.
- **#847 và #1000: đóng.**

Độ lớn ước lượng theo số dòng code, chưa kể test: **nhỏ** dưới 150, **vừa** tới 400, **lớn** là phải chia nhiều PR.

## 1. Việc nhỏ để lại

Để lại ngày 2027-01-02, khi các phiên Cloud dừng. Chưa giao ai.

| Việc | Người dùng được gì | Mức | Độ lớn | Đang ở đâu |
|---|---|---|---|---|
| Phần sau của T-16-65 (#1046): năm màn dùng chung một component hiện giờ | Màn Jev không hiện lại kết quả kiểm khoá cũ sau khi đổi cài đặt và để lâu | 1 | nhỏ | Nhánh `p3/ui/T-16-65-gio-doc` `17ba68e3`, chưa có PR, đang xung đột với `int` |
| E2E cho ảnh JPEG đi qua engine thật (tiếp T-18-11) | Không đổi gì; chặn lỗi quay lại | 0 | nhỏ | Nhánh `p3/ui/T-18-11-e2e-jpeg` `b111abe4`, đã đạt ở nhánh thử, chưa có PR |
| Góp ý sau review của T-05-68 (#1240): câu ở F05 R13, test danh sách file bị cắt bớt, gộp luật bỏ qua thư mục về `contracts` | Không đổi gì; đỡ lệch luật giữa hai chỗ | 2 | nhỏ | Chưa có nhánh |
| Ba ảnh chuẩn còn giao diện cũ mà test không đỏ: `phase1-exit/vi-projects`, `team-board-shots/vi-board-1920`, `vi-board-card-1920`. Ngưỡng 0,1 % có thể bỏ lọt cả một nút mới ở khổ lớn, nên xem lại cách đặt ngưỡng | Không đổi gì; test bắt được thay đổi nhỏ ở màn rộng | 1 | nhỏ | Chưa có nhánh |
| Khung chờ lúc mở app: chép dữ liệu lâu hơn khoảng 5 giây thì lúc chép xong loé câu "Engine chưa trả lời, aidev vẫn đang chờ." khoảng 0,1 giây. Đồng hồ 5 giây trong `Boot.tsx` vẫn chạy khi đang hiện câu báo đang chép; đếm lại từ lúc chép xong (tiếp T-16-89) | Lần mở đầu sau khi nâng bản không có câu làm người dùng lo | 1 | nhỏ | Chưa có nhánh |
| Báo "base có thể cũ" ngay ở màn "Nhận việc của tôi". Fetch lỗi thì thẻ vẫn chạy trên `origin/<base>` của lần fetch trước, đúng F10 R1c; lời báo có ở hộp Session mới, đầu màn session và tab Tổng quan, nhưng người nhận thẻ không thấy. Gợi ý: `AcceptView.tsx` đọc `health.fetchStale` của project đã ghép, hiện một dòng có giờ fetch lần cuối và nút Fetch lại; không chặn nhận. Xem luôn thẻ duyệt: F10 R1c ghi có dòng này, mà `components/approval` chưa có | Biết trước là thẻ sẽ chạy trên code chưa mới nhất, khỏi làm lại | 2 | nhỏ | Chưa có nhánh. Thấy khi dùng thử 2027-01-02 |
| Nhắc khi repo có lệnh test trình duyệt mà Checks chưa có. Phần dò `checks.yaml` chỉ xét script `test`, `lint`, `typecheck`, `build` (`checks-detect/src/node.ts`), và chỉ chạy khi repo chưa có `checks.yaml`. Gợi ý: thêm mã ghi chú `e2e_not_in_checks` khi `package.json` có script như `e2e`, `test:e2e`; hiện ở bản đề xuất và ở tab Kiểm tra; không tự thêm lệnh vì thường chậm và cần cài trình duyệt | Thẻ viết test trình duyệt không qua bước test khi test đó chưa hề chạy | 2 | nhỏ | Chưa có nhánh; cần thêm câu vào F08 R13. Thấy khi dùng thử 2027-01-02 |
| Một bản lưu workflow bị hỏng không được làm app không mở được. Lúc mở app, `recover()` đọc bản workflow đã lưu của mọi session đang chạy dở mà không bọc lỗi. Gợi ý: báo lỗi riêng session đó rồi mở tiếp. Dữ liệu do app tự ghi thì không gặp | Dữ liệu hỏng một chỗ thì chỉ mất một session, app vẫn mở | 2 | nhỏ | Chưa có nhánh. Góp ý ở review #1323 |
| Thứ tự ghi nhớ: màn Memory xếp mới trước, bước chọn bài học khi đóng sprint xếp cũ trước | Hai màn cùng một thứ tự, nếu khác nhau là không cố ý | 2 | nhỏ | Chưa có nhánh |

**Gói sắp đầy:** bảy gói còn dưới 30 dòng là chạm trần: `workflow-catalog`, `station-board`, `board-take`, `project`, `board`, `board-notes`, `project-cleanup`. `station-board` còn khoảng 10 dòng là tới trần 1 200; việc nào của trạm sau đó phải tách gói trước. `kernel` 7 546 trên 8 000 dòng (đo ở `65a9480c`).

## 2. Chờ Owner quyết

| Việc | Câu cần hỏi | Mức | Độ lớn |
|---|---|---|---|
| Hai điểm hỏi Jev về memory ngoài phần ghi nhớ: `memory.relevant`, `memory.still_valid`, và ngân sách riêng của nhóm này (AC-14-17, AC-14-19, AC-15-13) | Chưa có dòng việc và chưa có test. Ba gợi ý ở màn chọn bài học (`memory.worth_keeping`, `memory.same`, `memory.conflicts`; AC-14-18, AC-15-14, AC-15-36) cũng chưa nối, chờ đo ngưỡng. Làm nốt ở Phase 3, hay dời? | 2 | vừa |
| T-06-51: mỗi bước dùng `agent` của chính nó | Có cho hai bước cùng vai trò dùng hai agent khác nhau không? Phải sửa 02 §3.8 và §7.2 | 2 | lớn |
| T-08-15: trần số dòng đổi với file nhị phân | Ảnh từ khoảng 500 KB có thể vượt trần và cần người duyệt. Giữ như đã chọn, hay cho file nhị phân một trần riêng? | 2 | nhỏ |
| T-16-57: rút gọn bản build của app và trạm (#921) | PR giữ nháp tới hết sprint. Gộp được chưa? | 2 | nhỏ |
| Nhãn nhiều thứ tiếng cho tham số và tiêu đề trong file workflow yml (chưa có mã việc) | Nhãn "Ghi nhớ tạm sau khi xong" của `implement` chỉ có tiếng Việt, app tiếng Nhật cũng hiện như vậy. Chờ xếp | 2 | vừa |
| T-10-51: chỉ mục tìm phiên của một PR | Không cần hỏi lúc này. Chỉ làm lại khi có máy thấy chậm, hoặc gộp kèm một migration khác | 2 | xong ở nhánh |
| Dọn branch **trên máy** | App chỉ dọn branch trên remote (F10 R9); branch trên máy của session và của PR bài học nằm lại mãi. Có làm phần dọn trên máy, chung một luật cho mọi loại branch không? Chưa có mã việc | 2 | vừa |
| #1050: thêm `gh-login.json` vào danh sách file ở 01 §5.1 | Đồng ý thêm một dòng vào tài liệu đã duyệt không? | 1 | nhỏ |

**Dung lượng gói giao diện** (đo 2027-01-02 ở `int` `65a9480c`, trần theo ADR-048): code còn **26 122 B**, chữ tiếng Việt còn 6 698 B, chữ tiếng Nhật còn 6 831 B. Trần code đầy lại sau khoảng hai đợt cỡ đợt sáu.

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
| T-16-73, phần C của bài quay lại bản trước: cài bản cũ đè lên bản mới bằng file cài thật, rồi chỉ đọc hướng dẫn mà làm. Phần A, B đạt 2027-01-02. **Xong trước khi đưa bộ cài cho người khác** | Một tài khoản Windows mới, hai file cài. Không tốn token | [thu-tay-quay-lai-ban-cu.md](thu-tay-quay-lai-ban-cu.md) |
| T-07-22: Claude sửa, Codex review trên Windows | Tài khoản Claude và Codex | thư mục này |
| T-02-19: đo lại ngưỡng gợi ý workflow với danh sách workflow của app. Tính năng mặc định tắt, người dùng tự bật được (Owner chốt 2027-01-02) | Khoá Jev, 64 câu mẫu trở lên | ADR-010 |
| T-05-58: soạn workflow từ quy trình và kit thật | Tài khoản Claude, một kit thật | thư mục này |
| T-17-86, T-17-91: soạn thẻ và gợi ý sprint | Windows, tài khoản Claude và Codex, ba repo thật, bảng 30 thẻ | [t-17-86-91-thu-ai.md](t-17-86-91-thu-ai.md) |
| T-17-45: chỉnh các con số của F17 | Số liệu của sprint thử đầu tiên | F17 §4 |
| T-18-01, T-18-13: đo ảnh đính kèm; dán và kéo thả trên Windows | Windows, tài khoản Claude và Codex | [t-18-01-do-anh.md](t-18-01-do-anh.md) |
| T-08-35: thử gợi ý `checks.yaml` | Ba repo thật: Java, .NET, PHP | [thu-tay-f08-checks.md](thu-tay-f08-checks.md) |
| T-10-32: thử tạo merge request | Một project GitLab thử, máy đã đăng nhập `glab` | F10 |
| #969: dùng hàm chung để đổi dấu ngoặc trong dữ liệu gửi Jev | Khoá Jev, khoảng 384 lượt gọi để so độ đúng trước và sau. Chưa có mã việc | mô tả #969 |

## Không thuộc Phase 3

F11 (`fanout`, session con) ở Phase 4, chưa có bảng việc. App chạy trên Ubuntu (T-16-80, #1318) đang ở bước đặc tả.
