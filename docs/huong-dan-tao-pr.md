# Tạo PR trên GitLab và host khác

Dành cho nhóm không dùng GitHub. Push xong, app mở được PR bằng công cụ dòng lệnh của host (ví dụ `glab` của GitLab), không cần sửa app. File mẫu: [`mau/project-gitlab.yaml`](mau/project-gitlab.yaml).

Không khai gì thì app vẫn push branch, rồi đưa link mở trang tạo PR của host cùng tiêu đề và nội dung để bạn dán. Repo GitHub thì app tự dùng `gh`.

## 1. Làm theo bốn bước

1. Cài `glab` trên máy, mở terminal, chạy `glab auth login` và chọn máy chủ GitLab của nhóm. Mỗi người làm một lần trên máy mình.
2. Chép khối `pr` của file mẫu vào `.aidev/project.yaml` của repo. Chưa có file đó thì chép cả file mẫu.
3. Commit, đưa vào nhánh gốc của project, bấm **Fetch lại** ở màn Projects.
4. Mở màn tin cậy. Lệnh hiện cạnh nhãn **lệnh tạo PR**, đúng như trong file. Đọc rồi bấm tin cậy. Ai đổi lệnh này thì app hỏi lại.

## 2. Các mục của `pr`

| Mục | Để làm gì |
|---|---|
| `host` | `auto` (mặc định, đoán theo địa chỉ remote), `github`, `gitlab`, `bitbucket` hoặc `other`. GitLab đặt ở tên miền riêng thì ghi `gitlab` |
| `new_url` | Mẫu link trang tạo PR, chỉ dùng với `host: other`. Có ba chỗ thế: `{web}`, `{base}`, `{branch}` |
| `create` | Lệnh tạo PR, viết thành danh sách: tên chương trình, rồi từng đối số |

Bốn chỗ thế dùng được trong `create`:

| Chỗ thế | App điền |
|---|---|
| `{branch}` | Branch vừa push |
| `{base}` | Branch gốc |
| `{title}` | Tiêu đề PR |
| `{body_file}` | Đường dẫn file chứa nội dung PR. App xoá file này khi lệnh chạy xong |

Chỗ thế phải đứng sau một phần chữ trong cùng đối số: `--title={title}` đúng, `{title}` đứng riêng là sai.

## 3. Lệnh cần làm gì

- **Thoát với mã 0 và in link PR ở dòng cuối.** Link phải là `https://` và cùng máy chủ với remote `origin`. `glab mr create` làm sẵn việc này.
- **Không hỏi lại.** Không có ai trả lời, và quá 120 giây thì app dừng lệnh. Với `glab`, `--yes` bỏ câu hỏi xác nhận.
- **Không push.** App đã push rồi, nên file mẫu có `--push=false`.

Muốn thêm nhãn, người review hay để bản nháp thì thêm đối số của công cụ đó, ví dụ `--draft` hoặc `--label=aidev`.

Lệnh chạy trong thư mục làm việc của session. File chưa commit và file git bỏ qua đã được dọn trước đó, nên script riêng của nhóm phải nằm trong repo.

## 4. Khi không ra PR

Branch vẫn ở trên remote và bước tạo PR vẫn đạt. Đầu trang session có link mở trang tạo PR, hai nút **Sao chép tiêu đề** và **Sao chép nội dung**, cùng lý do:

| Lý do | Làm gì |
|---|---|
| Lệnh chưa được tin cậy | Mở màn Projects, tin cậy project rồi tạo session mới |
| Lệnh chạy lỗi | Mở **Xem lỗi lệnh in ra**. Thường là chưa cài hoặc chưa đăng nhập công cụ |
| Lệnh không trả về link PR dùng được | Xem lại mục 3: link ở dòng cuối, `https://`, đúng máy chủ |
| Lệnh chạy quá giờ | Chạy thử lệnh đó trong terminal, xem nó có đang hỏi gì không |

## 5. Giới hạn cần biết

- **Đăng nhập bằng biến môi trường chưa dùng được.** App chưa truyền `GITLAB_TOKEN` cho lệnh này. Hãy dùng `glab auth login`. Đừng ghi token vào `project.yaml`: file này nằm trong repo.
- **Công cụ là file `.cmd` hoặc `.bat`** thì tiêu đề hay đối số có `"`, `%` hoặc `!` sẽ bị từ chối, và app đưa link thay cho PR. Nên dùng bản `.exe`.
- App chưa đọc được trạng thái PR ở host ngoài GitHub.
