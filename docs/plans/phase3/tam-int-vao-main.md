# Tạm: đưa `int/p3-board` vào `main`

> File tạm để chuẩn bị, xoá khi PR `int` → `main` đã gộp. Chưa mở PR nào.
> Tính theo `main` `b3a9cedcb`, `int` `d928d842a` (2027-01-02, đã có đợt năm, sáu, bảy).
> Dấu **⏳** là phần **chưa vào `int`**: #1310 (trần riêng cho code và chữ, Owner đã đồng ý) và T-09-20 (thẻ duyệt nói khi không có gợi ý phạm vi, Owner đã đồng ý câu chữ, chưa có PR).

## 1. Tóm tắt

- Ghép thử `int` vào `main`: **không xung đột chỗ nào**. Cây sau khi ghép trùng đúng cây của `int`, tức là `main` không có nội dung nào mà `int` thiếu.
- Khác `main`: 1 908 file, +87 190 / −5 790.
- **Chín migration** của app: 013 đến 021.
- **Trạm có migration số 2** (#1261), lần đầu trạm đổi cấu trúc dữ liệu.
- Việc phải xong trước: hai phần ⏳, 31 ảnh chuẩn (27 ảnh khác, 4 ảnh mới), và các phần chờ Owner ở mục 6.

## 2. `int` có gì mà `main` chưa có

Cột PR chỉ ghi PR có nội dung riêng. PR gom ghi ở cuối mục. "D" là phần nằm trong chuyến D, không có PR riêng.

### Người dùng thấy được

| Tính năng | Thêm gì | PR |
|---|---|---|
| F07 Review chéo | Bước `review`: một model khác đọc lại thay đổi, tối đa ba reviewer, chạy lần lượt hoặc cùng lúc; dừng khi kẹt; thẻ reviewer ở tab Kiểm tra; workflow có sẵn `implement-review` | #902 #903 #957 #965 #967 #970 #990 #995 #996 #1059 #1060 #1071 #1108 #1109 #1115 #1126 #1127 #1205 |
| F07 Review chạy lại | Review hỏng giữa chừng thì chạy lại chính bước đó; không có thay đổi thì không gọi reviewer; màn session ghi "chưa chấm được" và vì sao | #1222 #1235, D (T-07-33) |
| F07, F06 Quy tắc của nhóm | `CLAUDE.md` và skill đọc ở branch base; không đọc được thì báo rõ | #1137 #1149 |
| F10 Nhờ AI review PR đang mở | Session bắt đầu từ một PR, workflow `review-pr`, chọn nhận xét rồi mới đăng lên GitHub | #1113 #1114 #1125 #1142 #1163 #1179, phần còn lại trong #1227 |
| F10 Sửa theo góp ý trên PR | Nối thẻ với PR, chọn sửa tiếp hay mở PR mới, sao chép tóm tắt | #950 #956 #959 #961 #987 #994 #1007 |
| F10 Lệnh tạo PR của project | Khối `pr` trong `project.yaml`, màn kết quả PR; dòng "Tạo PR" ở tab Tổng quan; lệnh nhận biến môi trường của máy (`pr.env`) | #954 #955 #962 #986 #1234 #1236 #1246 #1248 |
| F10 Worktree | Báo rõ khi branch chiếm chỗ; dọn thư mục tạo dở | #912 #952 #985 |
| F05 Soạn workflow trong app | Ô soạn, lỗi khi gõ, tab prompt, chạy thử, xuất YAML, hỏi khi file đổi ngoài app | #971 #972 #973 #974 #975 #976 #977 #991 #1017 |
| F05 Nhờ AI soạn và sửa workflow | Soạn từ chat, xem nháp rồi mở trong ô soạn; sửa workflow đang lưu; bảng đối chiếu bước; nhờ AI đọc cả kit | #1102, #1130 (T-05-43, 45–48, 62), #1161, D (T-05-50, 54, 60) |
| F05 Nhập kit workflow | Kiểm cả thư mục rồi chọn file để nhập | #1093 #1112 #1131 |
| F05 Soạn lần lượt một kit | Nhiều workflow trong một kit: app nhớ đã làm tới đâu; báo đường dẫn sai hoa thường hoặc file chưa commit | #1240 #1245 #1249 |
| F06 Bước phụ và tóm tắt | `on_fail: ignore`: bước phụ hỏng không làm hỏng session; `summary: session` đưa tóm tắt session vào prompt | #1251 #1257 #1271 |
| F06 Thiếu agent | Chỉ chặn tạo session khi bước thiếu agent có thể phải chạy | #1283 |
| F06 Đóng app giữa bước phụ | Việc chính đã xong mà app đóng lúc bước phụ đang chạy thì session vẫn là hoàn thành | #1298 |
| F05, F12 Đuôi `.yml` | `.aidev/workflows/` và sáu file cấu hình trong `.aidev/` nhận `.yml`; báo file bị bỏ | #1085 #1217 #1226 #1230 #1233 #1239 |
| F06 Bước soát tự viết | `fail_when`, `changes`; bước nhớ lỗi còn mở của chính nó | #1097 #1117 |
| F06 Chạy agent | Giữ đề bài khi Claude tự nén; dọn file phiên của lượt lỗi và lượt thử model; % cache, nút đăng nhập | #946 #979 #1207 #1216 #1221 #1225, D (T-06-67) |
| F12 Vai trò của nhóm | Vai trò có file hướng dẫn, phải tin cậy trước khi dùng | #1104 |
| F12 Project | Thêm được khi `origin` không trả lời; nhắc đổi branch base; project không có remote đọc lại được; đếm đủ file xung đột | #1076 #1148 #1203 #1206 #1212, D (T-12-63, 69, 80) |
| F12 File cấu hình nhóm hỏng | Màn Projects nói file nào hỏng và phải làm gì | #1288 |
| F10 Dọn branch trên remote | Có thêm branch của PR bài học đã gộp; chỉ tính là đã gộp khi remote còn đúng commit cuối của PR; không bao giờ liệt kê branch base | #1294 #1299 |
| F15 Ghi nhớ tạm | AI ghi tối đa 3 ghi nhớ sau mỗi session, khi workflow có bước ghi nhớ; app che khoá trước khi lưu; nói vì sao không lưu | #1259 #1262 #1263 #1270 #1273 |
| F15 Bài học | Tab "Ghi nhớ tạm": xem, sửa, thêm bằng tay, chọn rồi tạo PR bài học; nhờ AI gom các ghi nhớ giống nhau | #1260 #1266 #1272 #1278 #1286 #1287 #1297 #1305 |
| F15 Bước ghi nhớ có sẵn | Bật sẵn ở cuối `implement` và `implement-review`, tắt được lúc tạo session | #1279 |
| F02, F14 Gợi ý workflow | Jev gợi ý workflow ở hộp Session mới, chỉ khi project bật | #1265 #1268 |
| F03 Theo vòng | Công tắc "Theo vòng" ở màn session, xem từng lần sửa | #1241 #1256 |
| F12 Ngôn ngữ | Ngôn ngữ mặc định theo Windows | #1152 |
| F17 Nhờ AI soạn thẻ | Nút "Soạn thẻ", màn thẻ nháp, tạo nhiều thẻ, tạo tiếp khi dừng | #988 #1005 #1009 #1010 #1011 #1016 #1063 |
| F17 Dán bảng, mở CSV | Ghép cột thành thẻ nháp | #1064 #1065 #1066 |
| F17 Gợi ý sprint | Đổ gợi ý vào kế hoạch; lịch sử ghi "AI đề xuất" | #1006 #1043 |
| F17 Ghi nhớ của sprint | Ghi nhớ của thẻ tự lên trạm khi đủ điều kiện; cả nhóm xem, sửa, "Muốn giữ"; người chốt chọn, máy khác tạo PR thay được. Màn đóng sprint ba phần, có bước chọn bài học; trạm từ chối thì nói đúng lý do | #1261 #1269 #1276 #1280 #1295 #1302 |
| F17 Bảng việc | Lưu thẻ xong làm tiếp ngay; trạm nối lại lúc đang ở chat thì tạo thẻ được ngay; đầu màn vừa một dòng ở 1280 px | #1159 #1209 #1213 #1244 #1290, D (T-17-97) |
| F09, F14 Gợi ý phạm vi của Jev | Đọc thay đổi nhanh hơn; Jev tắt, hết lượt hay chưa có khoá thì không đọc; bản ghi nói đúng lý do. ⏳ Thẻ duyệt nói khi đọc quá hạn | #1289 #1293 #1303, ⏳ T-09-20 |
| F18 Đính kèm | Ảnh và file chữ ở Session mới và chat; xem, gửi, dọn theo số ngày | #1025 #1029 #1030 #1033 #1048 #1049 #1052 #1053 #1055 #1057 #1058 |
| F03, F04 Màn session và chat | Nút "+" mở đúng project; tóm tắt chat; cuộn theo; đọc lại khi quay về; bỏ qua loại mục chưa biết | #1021 #1031 #1070 #1074 #1075 #1105 #1135 #1145 #1215 |
| F13 Xác minh nhật ký | Câu rõ hơn khi chuỗi gãy, bị cắt, hay còn chữ ký chưa kiểm được | D (T-13-27) |
| F16 Dữ liệu khi đổi bản app | Tự chép dữ liệu cũ trước khi nâng, kèm trang hướng dẫn quay lại; dữ liệu của bản mới hơn thì nói rõ cần cập nhật app | #1243 #1247 |
| F16 Mất mạng | Máy mất mạng thì app vẫn đọc và ghi được ở máy | #1285 |
| F16 Mở app nhanh hơn, khó trắng cửa sổ hơn | Hiện kết quả lần trước ngay, hỏi git ít hơn, nạp chữ một ngôn ngữ; lỗi vẽ một chỗ không mất cả app | #1027 #1034 #1036 #1037 #1045 #1046 #1047 #1122 #1123 #1144 #1146 |

### Bên trong

| Nhóm | Gồm | PR |
|---|---|---|
| Tách gói | `event-log`, `guard` khỏi `kernel`; `config-trust`, `session-views`, `workflow-kit`, `workspace-precheck`, `data-cleanup`, `session-rounds`; gói mới `attachments`, `board-drafts`, `pr-review`, `repo-outline`, `workflow-suggest`, `memory-notes`, `board-notes`, `memory-assist`, `memory-lessons` | #1015 #1019 #1116 #1162 #1166 #1218 #1238 #1253 #1269 #1272 #1280 |
| Dọn code, không đổi hành vi | | #945 #993 #1040 #1084 #1143 |
| Dung lượng gói giao diện | Cây khoá của chữ viết gọn, bớt 8 032 B. ⏳ Trần riêng cho code và chữ từng ngôn ngữ, nới tổng 40 960 byte (1,6 %), ADR-048 | #1296, ⏳ #1310 |
| Quy trình | Công cụ chấm mức và Approver nhận mã task ba chữ số | #1306 |
| Chỉnh giới hạn và bộ lọc chữ | | #1035 #1134 #1140 #1192 #1198 #1199 #1223 #1228 #1242 #1264 #1275 #1282 |
| CI và gói trạm | Chia bộ Windows làm hai job, giới hạn giờ, lưu gói trạm ở `int`, ghim bản Node của trạm | #1038 #1041 #1054 #1132 |
| Test | | #949 #978 #998 #1012 #1022 #1024 #1042 #1069 #1072 #1073 #1086 #1087 #1121 #1133 #1141 #1150 #1151 #1157 #1158 #1160 #1164 #1165 #1168 #1170 #1172 #1173 #1174 #1176 #1178 #1181 #1182 #1184 #1185 #1186 #1188 #1190 #1191 #1193 #1194 #1195 #1197 #1200 #1201 #1202 #1211 #1231 #1300 #1301 #1307 #1309 |
| Tài liệu | Hướng dẫn, bảng việc, đặc tả | #1153 #1156 #1171 #1175 #1187 #1214 #1224 #1229 #1237 #1250 #1252 #1254 #1255 #1281 #1291 |

Migration 019 cho ghi nhớ nằm ở #1258.

PR gom, không có nội dung riêng ngoài phần đã ghi trên: #963 #982 #1002 #1003 #1008 #1013 #1026 #1032 #1039 #1051 #1056 #1061 #1078 #1092 #1095 #1103 #1111 #1118 #1124 #1130 #1147 #1220 #1227 #1232 #1267 #1274 #1277 #1284 #1292 #1304 #1308. Riêng #1130, #1147, #1220, #1227, #1232, #1304 và #1308 có thêm phần sửa khi ghép hoặc phần không có PR riêng, xem mô tả của từng PR.

## 3. Migration

### Của app, trên từng máy

App tự chạy lúc mở lần đầu, sau khi đã chép dữ liệu cũ. Không động tới dữ liệu của trạm. Số không trùng với `main` (đang dừng ở 012).

| Số | Tên | Làm gì với dữ liệu cũ |
|---|---|---|
| 013 | `013_review` | Dựng lại bảng `finding_occurrences` để thêm cột reviewer; chép đủ dòng cũ |
| 014 | `014_board_accept_pr_head` | Thêm một cột, dòng cũ để trống |
| 015 | `015_session_inputs` | Bảng mới cho đính kèm |
| 016 | `016_session_archived_at` | Thêm cột; session đã lưu trữ từ trước lấy lúc nâng bản làm mốc |
| 017 | `017_pr_review_posts` | Bảng mới cho các lần đăng nhận xét lên PR |
| 018 | `018_workflow_kits` | Bảng mới: đã soạn tới đâu trong một kit |
| 019 | `019_memory_notes` | Hai bảng mới cho ghi nhớ và bài học. Dựng lại `memory_commits`, chép đủ dòng cũ. Bỏ bảng `memory_proposals`, chưa bản app nào ghi vào; nếu có dòng nào thì migration dừng, không xoá |
| 020 | `020_board_notes` | Thêm hai cột, dòng cũ để trống nên ghi nhớ cũ không tự gửi lên trạm. Một bảng mới cho hàng chờ gửi |
| 021 | `021_memory_group_runs` | Bảng mới: token của "Nhờ AI gom nhóm" |

020 nằm ở #1269, 021 ở #1272.

### Của trạm

| Số | Tên | Làm gì với dữ liệu cũ |
|---|---|---|
| 2 | `002_notes` (#1261, đã ở `int`) | Ba bảng mới cho ghi nhớ. Thêm hai cột vào `sprints`; sprint đã đóng lấy giờ đóng từ lịch sử |

Trạm tự chụp dữ liệu vào thư mục sao lưu ngay trước lúc nâng. Chạy bất kỳ lệnh nào của bản trạm mới, kể cả `station status`, là dữ liệu được nâng.

### App và trạm lệch bản

Số phiên bản kết nối vẫn là 1, nên **không ai phải nâng cùng lúc**.

| | Trạm cũ (như `main`) | Trạm mới |
|---|---|---|
| **App cũ** | Như hôm nay | Bảng việc chạy như cũ. Không thấy ghi nhớ. Trạm không đòi cập nhật app |
| **App mới** | Bảng việc chạy như cũ, thiếu dấu "AI đề xuất" trong lịch sử. Ghi nhớ ở lại máy, màn hình nói trạm cần cập nhật; nâng trạm xong thì ghi nhớ đủ điều kiện tự lên | Đủ mọi phần |

Trạm đã nâng thì bản trạm cũ không mở được dữ liệu đó. Quay lại theo mục "Quay lại bản cũ" của `apps/station/install/HUONG-DAN.md`; mất những gì nhóm ghi sau lúc nâng.

## 4. Người dùng cần biết khi nâng bản

1. **Dữ liệu cũ được chép trước khi nâng.** Lần mở đầu, app chép `aidev.db` vào thư mục `backup` rồi mới đổi, nên có thể lâu hơn bình thường. Ổ đĩa hết chỗ thì app vẫn nâng và báo là không giữ được bản cũ.
2. **Quay lại bản trước phải làm bằng tay**, theo [hướng dẫn](../../huong-dan-quay-lai-ban-cu.md), và **mất việc làm sau lúc nâng**. Cài lại bản trước mà chưa đưa bản chép về thì app không mở được, chỉ hiện "Không chạy lại được engine.".
3. **Cả nhóm nâng bản xong rồi mới dùng khoá mới trong repo.** App bản cũ báo workflow lỗi khi gặp `fail_when`, `changes`, `notes`, `summary`, `on_fail: ignore` hay bước `review`; bỏ qua vai trò có `instructions`; và không đọc file đuôi `.yml`.
4. **File đuôi `.yml` trong `.aidev/` bắt đầu có hiệu lực.** Trước đây app bỏ qua workflow và file cấu hình (`project`, `checks`, `guards`, `policy`, `roles`, `memory`) có đuôi này. Lệnh và workflow trong đó vẫn phải xem và tin cậy trước khi chạy. Có cả hai đuôi thì app dùng `.yaml`. Đổi tên từ `.yaml` sang `.yml` thì phải tin cậy lại một lần.
5. **`.aidev/roles.yaml` hỏng thì bị chặn.** Workflow dùng vai trò tuỳ chỉnh không tạo được session, kể cả vai trò khai ở Settings. Trước đây app bỏ qua file và chạy tiếp.
6. **`CLAUDE.md` và skill lấy ở branch base** của project, không lấy ở branch đang làm. Có file mà app không đọc được thì không tạo session và nói lý do. Session đã tạo giữ nguyên.
7. **Ngôn ngữ.** Windows tiếng Nhật mà chưa từng chọn ngôn ngữ thì app chuyển sang tiếng Nhật. Ai đã chọn thì không đổi.
8. **Đính kèm.** App giữ ảnh và file đã gửi trên máy; số ngày trước khi đề nghị dọn đặt ở Settings, và app luôn hỏi trước khi xoá.
9. **Review PR đang mở hiện chỉ dùng Claude.** Nhận xét chỉ lên GitHub khi người dùng chọn và bấm đăng.
10. **Ghi nhớ tạm và bài học.** Sau session, AI ghi vài điều đáng nhớ; người chọn điều nào thành bài học; bài học vào repo bằng một PR riêng. AI khác chỉ đọc bài học đã gộp, không đọc ghi nhớ tạm.
11. **Bước ghi nhớ bật sẵn, có tốn token.** Chỉ ở hai workflow `implement` và `implement-review`. Ước lượng mỗi session thêm tối đa khoảng 5 000 token vào và thường dưới 800 token ra, **chừng 5 %** của một session nhỏ; chưa đo bằng AI thật. Tắt được ở từng session, từng project, hoặc cho cả nhóm. Workflow tự viết, bản đã nhân bản và session đang chạy không đổi.
12. **Ghi nhớ của thẻ có thể tự lên trạm** để cả nhóm thấy, khi AI không đọc gì ngoài những thứ app cho phép. Trường hợp khác thì ở lại máy tới khi người dùng bấm. Trên trạm, ghi nhớ không được chọn bị xoá 30 ngày sau khi đóng sprint; ở máy thì còn tới khi bấm "Bỏ".
13. **Gợi ý workflow gửi chữ ở ô Yêu cầu tới Jev** khi ngừng gõ. Chỉ khi project bật cả Jev lẫn "Gợi ý workflow"; không gửi khi đang chọn Chat. Dưới ô Yêu cầu có dòng nói rõ gửi gì, tới đâu, đã gửi mấy lần.
14. **Dọn branch trên remote chặt hơn.** PR đã gộp mà có người đẩy thêm commit sau đó thì branch không còn nằm trong danh sách dọn.
15. **`.aidev/project.yaml` không đọc được** thì không bật mới được Jev, và ô chọn model của chat khoá các agent app không giới hạn được phạm vi đọc. Màn Projects nói file nào hỏng; sửa xong thì tự mở lại.
16. **Trạm** nâng lúc nào cũng được, xem bảng ở mục 3.

## 5. Chỗ vướng

| Chỗ vướng | Cần làm |
|---|---|
| **27 ảnh chuẩn khác và 4 ảnh chưa có bản chuẩn**, danh sách ở dưới. Không ca chức năng nào đỏ ở lượt E2E 53171330436 (#1309, có đủ đợt bảy): 94 đạt, 6 đỏ đều do ảnh | `main` bắt buộc "e2e packaged" xanh, nên PR cập nhật ảnh phải vào `int` trước. Chỉ làm một lần, sau khi T-09-20 đã vào |
| `main` bắt buộc nhánh PR có `main` mới nhất; `main` đang hơn `int` ba commit ghép (#1210, #1219), nội dung đã có đủ ở `int` | Ghép `main` vào `int` một lần ngay trước khi mở PR. Ghép sạch |
| `risk-level` báo **mức 2** | PR có migration của app và của trạm, tách `guard` khỏi `kernel` và các phần đã xét mức 3, nên đề nghị ghi tay mức 3 để Owner duyệt |
| 1 908 file trong một PR | GitHub không hiện hết diff. Review theo bảng ở mục 2; từng phần đã được review ở PR của nó |

**Ảnh chuẩn phải cập nhật**, lấy từ kết quả của lượt E2E trên

| Nhóm | Ảnh | Số |
|---|---|---|
| Session mới, Sessions | `new-session`, `new-session-preview`, `sessions`, `session-pr`, mỗi ảnh VI và JA | 8 |
| Workflows | `workflows`, `workflow-disk-change`, `workflow-dry-run`, `workflow-edit-issue`, mỗi ảnh VI và JA | 8 |
| Bảng việc | `board-1280`, `board-banner-1280`, `board-card-1280`, mỗi ảnh VI và JA; `ja-board-1920`, `ja-board-card-1920` | 8 |
| Memory, Projects | `memory` VI và JA; `ja-projects` | 3 |
| **Mới, chưa có bản chuẩn** (#1301) | `close-lessons-1280`, `memory-notes-1280`, mỗi ảnh VI và JA | 4 |

## 6. Chờ Owner

Phần này viết để đưa thẳng cho Owner. Tính ở `int` `d928d842a`.

**Mười một quyết định về cách chia code** (ADR còn ghi `proposed`). Không quyết định nào thêm hay bớt tính năng; code **đã làm theo**.

| ADR | Quyết điều gì |
|---|---|
| 033 | Phần tạo nhiều thẻ một lượt từ danh sách nháp nằm riêng một chỗ, không trộn vào phần bảng việc. |
| 034 | Phần kiểm "lệnh này đã được tin cậy chưa" nằm riêng, để dễ soát. Luật tin cậy giữ nguyên. |
| 035 | Phần chỉ đọc dữ liệu cho màn session nằm riêng. Vì chỉ đọc nên vẫn được review ở **mức 1** như chỗ cũ, dù phần tách mới thường là mức 2. Một file về che đường dẫn và khoá được nâng lên mức 2. Có test báo đỏ nếu phần này bắt đầu ghi dữ liệu. |
| 037 | Phần nhập bộ workflow từ thư mục nằm riêng, và dùng chung luật kiểm với lúc bấm Lưu. |
| 040 | Khi nhờ AI soạn workflow, app lập danh sách file của repo cho AI xem. Chỉ gồm file đã commit, bỏ file có tên nhạy cảm. |
| 041 | Phần chọn điểm bắt đầu của code khi tạo session nằm riêng. |
| 042 | Phần dọn dữ liệu cũ nằm riêng, tách khỏi phần nhật ký. |
| 044 | Phần kể lại từng vòng sửa của session nằm riêng. |
| 045 | Phần gợi ý workflow nằm riêng. Nhật ký chỉ ghi là đã hỏi Jev, không lưu chữ người dùng gõ. |
| 046 | Phần "Nhờ AI gom nhóm" nằm riêng. Đây là chỗ duy nhất ghi nhớ tạm tới được AI; AI không được dùng công cụ nào, dùng là app dừng và bỏ kết quả. |
| 047 | Phần dựng file bài học nằm riêng. Chỉ chuyển chỗ, không đổi cách chạy. |

- Chỉ **035** có thêm một ý cần cân nhắc: phần đó được review nhẹ hơn các phần tách khác.
- Không còn chờ: **043** (ghi nhớ tạm và bài học) Owner duyệt 2027-01-01; **048** (trần riêng cho code và chữ, #1310) Owner đồng ý 2027-01-02.

**Mười chỗ trong đặc tả còn chờ Owner.** Code đã làm theo cả mười.

| Chỗ | Quyết điều gì |
|---|---|
| F02 R10, F14 R9 | Khi project bật, app hỏi Jev nên dùng workflow nào. Gửi chữ ở ô Yêu cầu cùng tên và mô tả các workflow, tối đa 5 lần mỗi lần mở hộp và 200 lần mỗi ngày. Owner đã chốt phần "đang chọn Chat thì không hỏi"; phần còn lại chờ. |
| F05 R3, AC-05-36 | File workflow của project nhận cả đuôi `.yml`. Có cả hai file cùng tên thì dùng `.yaml` và báo rõ. |
| F06 R20 (đã có ở `main`) | Bước AI tự soát chạy lại thì được xem các lỗi chính nó đã báo lần trước, để không bỏ sót. |
| F07 R3b, AC-07-31 | AI review không chấm được vì hết giờ, mất mạng hay bị tắt thì màn hình ghi "chưa chấm được" và lý do, không ghi là code bị chấm trượt. |
| F10 R6e | Lệnh tạo PR của project được nhận một số biến môi trường của máy, ví dụ mã truy cập GitLab. Project phải kể tên từng biến, và lệnh chạy trên bản sạch của repo, không chạy trên code AI vừa viết. |
| F15 R39, AC-15-42 | Ghi nhớ do người gõ tay phải có nguồn (link PR của repo, hoặc đường dẫn một file) thì mới thành bài học. |
| F15 R39 (#1277) | PR bài học được dựng mà không đụng tới thư mục đang mở; ghi tên người chốt, không ghi email; hỏng giữa chừng thì bấm lại là làm tiếp. |
| F16 R29 | Dữ liệu do bản app mới hơn ghi thì app cũ nói rõ cần cập nhật, không thử lại và không sửa gì. |
| 03 §11.2 | Mã task trong quy trình ghi là `T-xx-yy`. Từ T-17-100, phần cuối có ba chữ số và công cụ chấm mức đã nhận (#1306). Có ghi rõ "hai hoặc ba chữ số" vào tài liệu không. |
| F16 R32 | Chép dữ liệu trước khi nâng. Owner đã đồng ý cách làm; chỉ còn câu chữ. |

- Ngoài các chỗ trên, `main` đã có sẵn hơn một trăm câu ghi "chờ Owner duyệt khi merge PR" từ các PR đặc tả đã gộp. Chúng không thuộc lần đưa này. Có thể sửa chữ một lượt trong một PR tài liệu riêng nếu Owner xác nhận gộp nghĩa là đã duyệt.

**Chưa thử với dịch vụ thật, chờ Owner chọn lúc:**

| Thử gì | Bài thử |
|---|---|
| Sửa theo góp ý trên PR thật (T-10-42) | [thu-tay-gop-y-pr.md](thu-tay-gop-y-pr.md) |
| Nhờ AI review PR thật | [thu-tay-bat-dau-tu-pr.md](thu-tay-bat-dau-tu-pr.md) |
| Đăng nhận xét của AI lên PR thật (T-10-66) | [thu-tay-dang-nhan-xet-pr.md](thu-tay-dang-nhan-xet-pr.md) |
| Đo đính kèm với Claude thật (T-18-13) | [t-18-01-do-anh.md](t-18-01-do-anh.md) |
| Ghi nhớ và bài học | [thu-tay-ghi-nho.md](thu-tay-ghi-nho.md) |
| Quay lại bản app trước trên Windows. Không tốn token, không cần GitHub | [thu-tay-quay-lai-ban-cu.md](thu-tay-quay-lai-ban-cu.md) |

## 7. Đề nghị thứ tự

1. #1310 và T-09-20 vào `int`.
2. PR cập nhật 31 ảnh chuẩn vào `int`; xem từng ảnh mới bằng mắt.
3. Chạy bài thử quay lại bản trước. Nên xong trước khi phát bản mới, vì lúc cần mà không quay lại được thì mất dữ liệu.
4. Ghép `main` vào `int`, chạy đủ Windows và E2E ở đúng đầu đó.
5. Tính lại bảng này, rồi mới mở PR `int` → `main`.

## 8. Đã kiểm

- **Ghép thử** `int` `d928d842a` vào `main` `b3a9cedcb`: sạch, cây trùng cây của `int`.
- **Linux:** trọn bộ test ở `d9ca1775` (`int` `d928d842a` cộng #1310): 13 133 đạt, 47 đỏ, đúng 47 ca đã biết là chỉ chạy đúng trên Windows.
- **E2E Windows:** lượt 53171330436 ở #1309 (`757a00c8`, có đủ đợt bảy), xem mục 5.
- **Chưa kiểm:** Windows và E2E ở chính bản ghép với `main`, và ở bản có đủ hai phần ⏳.
