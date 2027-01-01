# Tạm: đưa `int/p3-board` vào `main`

> File tạm để chuẩn bị, xoá khi PR `int` → `main` đã gộp. Chưa mở PR nào.
> Tính theo `main` `b3a9cedcb`, `int` `b21cd81df`, chuyến D (#1232) `b32ee698e`. T-05-55, T-05-67 (#1233), T-05-68, T-13-28 chưa có trong bảng vì chưa vào `int`.

## 1. Tóm tắt

- Ghép thử `int` rồi chuyến D vào `main`: **không xung đột chỗ nào**. Cây sau khi ghép `main` với `int` trùng đúng cây của `int`, tức là `main` không có nội dung nào mà `int` thiếu.
- Khác `main`: 1 480 file, +60 110 / −4 322.
- **Năm migration** sẽ vào: 013 đến 017. T-05-55 vào trước thì thêm 018.
- Việc phải xong trước: cập nhật 15 ảnh chuẩn, và các phần chờ Owner ở mục 6.

## 2. `int` có gì mà `main` chưa có

Cột PR chỉ ghi PR có nội dung riêng. PR gom ghi ở cuối mục. "D" là phần nằm trong chuyến D, không có PR riêng.

### Người dùng thấy được

| Tính năng | Thêm gì | PR |
|---|---|---|
| F07 Review chéo | Bước `review`: một model khác đọc lại thay đổi, tối đa ba reviewer, chạy lần lượt hoặc cùng lúc; dừng khi kẹt; thẻ reviewer ở tab Kiểm tra; workflow có sẵn `implement-review` | #902 #903 #957 #965 #967 #970 #990 #995 #996 #1059 #1060 #1071 #1108 #1109 #1115 #1126 #1127 #1205 |
| F07 Review chạy lại | Review hỏng giữa chừng thì chạy lại chính bước đó; không có thay đổi thì không gọi reviewer | #1222, D (T-07-33) |
| F07, F06 Quy tắc của nhóm | `CLAUDE.md` và skill đọc ở branch base; không đọc được thì báo rõ | #1137 #1149 |
| F10 Nhờ AI review PR đang mở | Session bắt đầu từ một PR, workflow `review-pr`, chọn nhận xét rồi mới đăng lên GitHub | #1113 #1114 #1125 #1142 #1163 #1179, phần còn lại trong #1227 |
| F10 Sửa theo góp ý trên PR | Nối thẻ với PR, chọn sửa tiếp hay mở PR mới, sao chép tóm tắt | #950 #956 #959 #961 #987 #994 #1007 |
| F10 Lệnh tạo PR của project | Khối `pr` trong `project.yaml`, màn kết quả PR | #954 #955 #962 #986 |
| F10 Worktree | Báo rõ khi branch chiếm chỗ; dọn thư mục tạo dở | #912 #952 #985 |
| F05 Soạn workflow trong app | Ô soạn, lỗi khi gõ, tab prompt, chạy thử, xuất YAML, hỏi khi file đổi ngoài app | #971 #972 #973 #974 #975 #976 #977 #991 #1017 |
| F05 Nhờ AI soạn và sửa workflow | Soạn từ chat, xem nháp rồi mở trong ô soạn; sửa workflow đang lưu; bảng đối chiếu bước; nhờ AI đọc cả kit | #1102, #1130 (T-05-43, 45–48, 62), #1161, D (T-05-50, 54, 60) |
| F05 Nhập kit workflow | Kiểm cả thư mục rồi chọn file để nhập | #1093 #1112 #1131 |
| F05 Đuôi `.yml` | `.aidev/workflows/` nhận `.yml`; báo file bị bỏ | #1085 #1217 #1226 #1230 |
| F06 Bước soát tự viết | `fail_when`, `changes`; bước nhớ lỗi còn mở của chính nó | #1097 #1117 |
| F06 Chạy agent | Giữ đề bài khi Claude tự nén; dọn file phiên của lượt lỗi và lượt thử model; % cache, nút đăng nhập | #946 #979 #1207 #1216 #1221 #1225, D (T-06-67) |
| F12 Vai trò của nhóm | Vai trò có file hướng dẫn, phải tin cậy trước khi dùng | #1104 |
| F12 Project | Thêm được khi `origin` không trả lời; nhắc đổi branch base; project không có remote đọc lại được; đếm đủ file xung đột | #1076 #1148 #1203 #1206 #1212, D (T-12-63, 69, 80) |
| F12 Ngôn ngữ | Ngôn ngữ mặc định theo Windows | #1152 |
| F17 Nhờ AI soạn thẻ | Nút "Soạn thẻ", màn thẻ nháp, tạo nhiều thẻ, tạo tiếp khi dừng | #988 #1005 #1009 #1010 #1011 #1016 #1063 |
| F17 Dán bảng, mở CSV | Ghép cột thành thẻ nháp | #1064 #1065 #1066 |
| F17 Gợi ý sprint | Đổ gợi ý vào kế hoạch; lịch sử ghi "AI đề xuất" | #1006 #1043 |
| F17 Bảng việc | Lưu thẻ xong làm tiếp ngay; trạm nối lại lúc đang ở chat thì tạo thẻ được ngay | #1159 #1209 #1213, D (T-17-97) |
| F18 Đính kèm | Ảnh và file chữ ở Session mới và chat; xem, gửi, dọn theo số ngày | #1025 #1029 #1030 #1033 #1048 #1049 #1052 #1053 #1055 #1057 #1058 |
| F03, F04 Màn session và chat | Nút "+" mở đúng project; tóm tắt chat; cuộn theo; đọc lại khi quay về; bỏ qua loại mục chưa biết | #1021 #1031 #1070 #1074 #1075 #1105 #1135 #1145 #1215 |
| F13 Xác minh nhật ký | Câu rõ hơn khi chuỗi gãy, bị cắt, hay còn chữ ký chưa kiểm được | D (T-13-27) |
| F16 Mở app nhanh hơn, khó trắng cửa sổ hơn | Hiện kết quả lần trước ngay, hỏi git ít hơn, nạp chữ một ngôn ngữ; lỗi vẽ một chỗ không mất cả app | #1027 #1034 #1036 #1037 #1045 #1046 #1047 #1122 #1123 #1144 #1146 |

### Bên trong

| Nhóm | Gồm | PR |
|---|---|---|
| Tách gói | `event-log`, `guard` khỏi `kernel`; `config-trust`, `session-views`, `workflow-kit`, `workspace-precheck`; gói mới `attachments`, `board-drafts`, `pr-review`, `repo-outline` | #1015 #1019 #1116 #1162 #1166 #1218 |
| Dọn code, không đổi hành vi | | #945 #993 #1040 #1084 #1143 |
| Chỉnh giới hạn và bộ lọc chữ | | #1035 #1134 #1140 #1192 #1198 #1199 #1223 #1228 |
| CI và gói trạm | Chia bộ Windows làm hai job, giới hạn giờ, lưu gói trạm ở `int`, ghim bản Node của trạm | #1038 #1041 #1054 #1132 |
| Test | | #949 #978 #998 #1012 #1022 #1024 #1042 #1069 #1072 #1073 #1086 #1087 #1121 #1133 #1141 #1150 #1151 #1157 #1158 #1160 #1164 #1165 #1168 #1170 #1172 #1173 #1174 #1176 #1178 #1181 #1182 #1184 #1185 #1186 #1188 #1190 #1191 #1193 #1194 #1195 #1197 #1200 #1201 #1202 #1211 #1231 |
| Tài liệu | Hướng dẫn, bảng việc, đặc tả | #1153 #1156 #1171 #1175 #1187 #1214 #1224 #1229 |

PR gom, không có nội dung riêng ngoài phần đã ghi trên: #963 #982 #1002 #1003 #1008 #1013 #1026 #1032 #1039 #1051 #1056 #1061 #1078 #1092 #1095 #1103 #1111 #1118 #1124 #1130 #1147 #1220 #1227 #1232. Riêng #1130, #1147, #1220, #1227 và #1232 có thêm phần sửa khi ghép hoặc phần không có PR riêng, xem mô tả của từng PR.

## 3. Migration

App tự chạy lúc mở lần đầu. Cả năm chỉ động tới dữ liệu của app trên máy, không động tới dữ liệu của trạm.

| Số | Tên | Làm gì với dữ liệu cũ |
|---|---|---|
| 013 | `013_review` | Dựng lại bảng `finding_occurrences` để thêm cột reviewer; chép đủ dòng cũ |
| 014 | `014_board_accept_pr_head` | Thêm một cột, dòng cũ để trống |
| 015 | `015_session_inputs` | Bảng mới cho đính kèm |
| 016 | `016_session_archived_at` | Thêm cột; session đã lưu trữ từ trước lấy lúc nâng bản làm mốc |
| 017 | `017_pr_review_posts` | Bảng mới cho các lần đăng nhận xét lên PR |
| 018 | `018_workflow_kits` | Chỉ có nếu T-05-55 vào `int` trước |

Số migration không trùng với `main` (đang dừng ở 012).

## 4. Người dùng cần biết khi nâng bản

1. **Không quay lại bản cũ được.** Sau lần mở đầu tiên, app bản cũ từ chối mở dữ liệu đã nâng. App không tự sao lưu dữ liệu trước khi nâng. Ai muốn giữ đường lui thì thoát hẳn app rồi chép thư mục dữ liệu trước khi cài.
2. **Cả nhóm nâng bản xong rồi mới dùng khoá mới trong repo.** App bản cũ báo workflow lỗi khi gặp `fail_when`, `changes` hay bước `review`; bỏ qua vai trò có `instructions`; và không đọc workflow đuôi `.yml`.
3. **Workflow bắt đầu chạy vì đuôi `.yml`.** File `.yml` trước đây bị bỏ qua nay hiện trong danh sách. Vẫn phải xem và tin cậy trước khi chạy.
4. **`.aidev/roles.yaml` hỏng thì bị chặn.** Workflow dùng vai trò tuỳ chỉnh không tạo được session, kể cả vai trò khai ở Settings. Trước đây app bỏ qua file và chạy tiếp.
5. **`CLAUDE.md` và skill lấy ở branch base** của project, không lấy ở branch đang làm. Có file mà app không đọc được thì không tạo session và nói lý do. Session đã tạo giữ nguyên.
6. **Ngôn ngữ.** Windows tiếng Nhật mà chưa từng chọn ngôn ngữ thì app chuyển sang tiếng Nhật. Ai đã chọn thì không đổi.
7. **Đính kèm.** App giữ ảnh và file đã gửi trên máy; số ngày trước khi đề nghị dọn đặt ở Settings, và app luôn hỏi trước khi xoá.
8. **Review PR đang mở hiện chỉ dùng Claude.** Nhận xét chỉ lên GitHub khi người dùng chọn và bấm đăng.
9. **Trạm.** Không bắt buộc nâng cùng lúc, số phiên bản API không đổi. App mới nối trạm cũ vẫn lưu được thẻ, chỉ thiếu dấu "AI đề xuất" trong lịch sử. Nâng trạm để có dấu này.

## 5. Chỗ vướng

| Chỗ vướng | Cần làm |
|---|---|
| **15 ảnh chuẩn khác** ở lượt E2E 53076418502 (chuyến D), không ca chức năng nào đỏ: `vi/ja-new-session`, `-new-session-preview`, `-sessions`, `-workflows`, `-workflow-disk-change`, `-workflow-dry-run`, `-workflow-edit-issue`, và `ja-projects` | `main` bắt buộc "e2e packaged" xanh, nên PR cập nhật ảnh phải vào `int` trước |
| `main` bắt buộc nhánh PR có `main` mới nhất; `main` đang hơn `int` ba commit ghép (#1210, #1219), nội dung đã có đủ ở `int` | Ghép `main` vào `int` một lần ngay trước khi mở PR. Ghép sạch |
| `risk-level` báo **mức 2** | PR có migration, tách `guard` khỏi `kernel` và các phần đã xét mức 3, nên đề nghị ghi tay mức 3 để Owner duyệt |
| 1 480 file trong một PR | GitHub không hiện hết diff. Review theo bảng ở mục 2; từng phần đã được review ở PR của nó |

## 6. Chờ Owner

- **Sáu ADR mới còn ghi `proposed`, "Owner duyệt khi gộp":** ADR-033, 034, 035, 037, 040, 041. Cả sáu là tách hoặc thêm gói.
- **Đặc tả ghi "chờ Owner duyệt khi merge PR":** F05 R3 và AC-05-36 (T-05-66), 02 §3.9 và F12 R2, AC-12-54, 55 (T-05-67), và F06 R20 (T-06-65, dòng này đã có ở `main`). Các dòng đó vẫn ghi như vậy dù PR đã gộp vào `int`; Owner đã đồng ý dòng nào thì sửa chữ dòng đó trước khi vào `main`.
- **Chưa thử với dịch vụ thật:** `gh` thật với PR thật (T-10-42, T-10-66), và phần đo đính kèm với Claude thật (T-18-13).

## 7. Đề nghị thứ tự

1. Chuyến D, rồi các PR đang chờ sau D, vào `int`.
2. PR cập nhật ảnh chuẩn vào `int`; xem từng ảnh mới bằng mắt.
3. Ghép `main` vào `int`, chạy đủ Windows và E2E ở đúng đầu đó.
4. Tính lại bảng này, rồi mới mở PR `int` → `main`.

## 8. Đã kiểm

KIEMTRA
