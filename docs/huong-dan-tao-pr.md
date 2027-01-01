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
| `env` | Tên các biến môi trường mà lệnh `create` cần, tối đa 10. Chỉ ghi tên, xem mục 4 |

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

Lệnh chạy trong thư mục làm việc của session. File chưa commit và file git bỏ qua đã được dọn trước đó, nên script riêng của nhóm phải nằm trong repo. Nhóm dùng `env` thì lệnh chạy từ bản sạch của branch base, xem mục 4.

## 4. Đăng nhập bằng biến môi trường

`glab auth login` là cách nên dùng. Chỉ cần mục này khi công cụ của nhóm lấy token từ biến môi trường, ví dụ `GITLAB_TOKEN`.

**Trong repo**, thêm **tên** biến vào khối `pr`, rồi đọc và tin cậy lại:

```yaml
pr:
  create: [glab, mr, create, ...]
  env: [GITLAB_TOKEN]
```

**Trên máy Windows của từng người**, đặt giá trị một lần:

1. Bấm phím Windows, gõ `environment variables` (Windows tiếng Nhật: `環境変数`), mở **Edit environment variables for your account** (`環境変数を編集`).
2. Ở khung trên, phần **User variables**, bấm **New…** (`新規`).
3. Ô **Variable name** ghi đúng tên trong `env`, ví dụ `GITLAB_TOKEN`. Ô **Variable value** dán token. Bấm **OK** ở cả hai cửa sổ.
4. Thoát hẳn app rồi mở lại. App chỉ đọc biến lúc khởi động.
5. Vào màn Projects, tab **Tổng quan**, dòng **Tạo PR**. Biến phải ghi **đã có trên máy**.

**Lệnh chạy từ bản sạch.** Khi có `env`, app không chạy lệnh trong thư mục của session, mà tạo một bản sạch tạm của branch base, đúng commit mà session bắt đầu từ đó, rồi xoá khi xong. Với `glab` thì không phải làm gì thêm. Với script riêng của nhóm:

- Script chạy là bản đã có ở branch base. Sửa script thì đưa vào branch base trước, session tạo sau đó mới dùng bản mới.
- Không có `.env`, `node_modules`, submodule và nội dung file LFS. Script nên chỉ dùng thư viện có sẵn, ví dụ `fetch` của Node.
- Không thấy thay đổi của session. Cần tên branch, tiêu đề hay nội dung PR thì nhận qua chỗ thế ở mục 2.
- Chỉ có remote `origin`, với đúng địa chỉ lúc tạo session. Địa chỉ của `origin` đã đổi từ lúc đó (cả nơi đẩy lên, và cách git viết lại địa chỉ) thì app không chạy lệnh mà đưa link. Cấu hình git chung của máy có thêm một remote kèm địa chỉ cũng vậy.
- Hook và cấu hình git riêng của repo không áp dụng ở đó. Đăng nhập `glab` riêng cho một repo cũng vậy, nên hãy đăng nhập chung cho máy hoặc dùng biến.

Cần biết thêm:

- Chỉ lệnh tạo PR nhận biến này, và chỉ khi lệnh đã được tin cậy. Agent, check và các bước khác không nhận.
- App không lưu và không hiện giá trị. Lệnh lỡ in giá trị ra thì app che lại.
- Thêm hay bớt một tên trong `env` thì app hỏi tin cậy lại.
- Giá trị ngắn hơn 6 ký tự không được truyền, và app ghi là chưa có.
- App không nhận khoá của AI (như `ANTHROPIC_API_KEY`), biến bắt đầu bằng `AIDEV_`, và biến làm đổi cách chạy chương trình hay git (như `PATH`, `GIT_SSH_COMMAND`). Khai các tên này thì file cấu hình báo lỗi.
- Đừng ghi token vào `project.yaml`: file này nằm trong repo.

## 5. Khi không ra PR

Branch vẫn ở trên remote và bước tạo PR vẫn đạt. Đầu trang session có link mở trang tạo PR, hai nút **Sao chép tiêu đề** và **Sao chép nội dung**, cùng lý do:

| Lý do | Làm gì |
|---|---|
| Lệnh chưa được tin cậy | Mở màn Projects, tin cậy project rồi tạo session mới. Nhóm dùng `env` mà session lấy base là branch `aidev/…` của máy khác thì cũng gặp lý do này: hãy tạo session từ branch base |
| Địa chỉ remote đã đổi, hoặc session tạo từ bản app cũ | Chỉ gặp khi nhóm dùng `env`. Chạy `git remote -v` trong repo để kiểm địa chỉ, rồi tạo session mới từ branch base |
| Cấu hình git chung của máy có remote kèm địa chỉ | Chỉ gặp khi nhóm dùng `env`. Chạy `git config --global --list` để tìm dòng `remote.….url` hoặc `url.….insteadof`, bỏ dòng đó rồi tạo session mới |
| Lệnh chạy lỗi | Mở **Xem lỗi lệnh in ra**. Thường là chưa cài hoặc chưa đăng nhập công cụ. App nêu tên biến mà máy còn thiếu, nếu có |
| Lệnh không trả về link PR dùng được | Xem lại mục 3: link ở dòng cuối, `https://`, đúng máy chủ |
| Lệnh chạy quá giờ | Chạy thử lệnh đó trong terminal, xem nó có đang hỏi gì không |

## 6. Giới hạn cần biết

- **Công cụ là file `.cmd` hoặc `.bat`** thì tiêu đề hay đối số có `"`, `%` hoặc `!` sẽ bị từ chối, và app đưa link thay cho PR. Nên dùng bản `.exe`.
- App chưa đọc được trạng thái PR ở host ngoài GitHub.
