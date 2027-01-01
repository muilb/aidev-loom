# Tự viết bước soát bằng yml

Dành cho nhóm muốn agent soát code theo **luật riêng của nhóm**, không cần sửa app. File mẫu dùng được ngay: [`mau/soat-theo-luat-chung.yaml`](mau/soat-theo-luat-chung.yaml).

> Cả nhóm phải nâng cấp app lên bản có `fail_when` và `changes` trước khi đưa file này vào repo. App bản cũ không hiểu hai mục đó nên báo workflow lỗi và không chạy được.

## 1. Làm theo ba bước

1. Chép file mẫu vào `.aidev/workflows/` của repo.
2. Sửa ba luật trong `prompt` của bước `soat` thành luật của nhóm bạn.
3. Commit, rồi tạo session với workflow đó. Lần đầu, app hỏi bạn có tin cậy file này không.

## 2. Bốn mục làm nên bước soát

| Mục | Để làm gì |
|---|---|
| `changes` | App đưa phần code vừa đổi vào prompt. Agent chỉ đọc không tự chạy được lệnh git |
| `output_schema` | Bắt agent trả lời đúng khuôn, để app đọc được |
| `fail_when` | Điều kiện để bước **chưa đạt**, dựa trên câu trả lời đúng khuôn đó |
| `on_fail` | Chưa đạt thì quay lại bước nào, tối đa mấy lần |

### `changes`

| Giá trị | Agent nhận được |
|---|---|
| `session` | Toàn bộ thay đổi từ đầu session |
| `round` | Chỉ phần đổi từ lần soát trước. Lần đầu thì như `session` |
| `both` | Cả hai |
| `off` | Không có gì (mặc định) |

**Bước có `fail_when` nên dùng `both` hoặc `session`.** Với `round`, agent vẫn được app nhắc các lỗi còn mở (xem dưới), nhưng chỉ thấy phần code vừa sửa nên phải tự mở file để kiểm những lỗi kia.

`changes` chỉ gồm phần **đã commit**, nên cần có bước `git.commit` giữa bước viết code và bước soát. Thiếu bước đó thì màn Xem trước nhắc bạn.

### `findings` trong `output_schema`

Đặt tên khoá đúng như file mẫu thì app tách được từng lỗi: hiện từng dòng ở tab **Kiểm tra** và đưa từng lỗi cho bước sửa. `message` là bắt buộc; `file`, `line`, `severity`, `ref` có thể bỏ. Không khai `severity` thì mọi lỗi tính là mức lớn.

Khuôn khác vẫn chạy được, nhưng cả câu trả lời thành một lỗi duy nhất.

#### Lỗi của lần soát trước

Bước có `fail_when` chạy lại thì app **tự đưa** các lỗi còn mở của chính bước đó vào prompt; bạn không cần khai gì. Agent báo lại lỗi còn, bỏ ra lỗi đã sửa. Lỗi bạn đã bỏ qua thì không đưa vào.

Nên có khoá `ref` như file mẫu: agent ghi id của lỗi cũ vào đó, nên app nhận ra đúng lỗi cũ dù agent viết câu khác đi. Không có `ref` thì app nhận ra theo chữ; câu khác đi là thành lỗi mới, và app khó thấy là đang sửa đi sửa lại cùng một lỗi.

Danh sách quá dài thì app đưa lỗi nặng trước. Lỗi chưa đưa được thì vẫn mở, xem ở tab **Kiểm tra**.

### `fail_when`

Luôn bắt đầu bằng `output.structured.` rồi tới tên khoá trong `output_schema`:

```yaml
fail_when: output.structured.verdict == fail
fail_when: not output.structured.dat
```

Gõ sai tên khoá hay sai giá trị thì app báo lỗi ngay ở màn soạn.

### `summary`

`summary: session` đưa vào prompt một bản tóm tắt session: đề bài, từng bước đã chạy và kết quả, check, lỗi đã báo và cách xử lý, lý do mỗi lần bạn yêu cầu sửa, tên file đã đổi. **Không có code** và không tốn lượt AI để tóm tắt. Hợp với bước viết tổng kết hay mô tả PR:

```yaml
- id: tong-ket
  uses: agent
  with:
    role: planner
    profile: none
    prompt: Viết tổng kết ngắn cho người không đọc code.
    summary: session
```

Dùng được cả khi workflow không có worktree, và dùng chung với `changes` được. Không dùng được ở bước chat (`loop: input`). Mặc định là `off`. App bản cũ chưa hiểu mục này, nên cả nhóm phải nâng cấp trước.

## 3. Khi bước soát báo chưa đạt mà bạn không đồng ý

Session dừng khi đã sửa đủ số lần, hoặc khi hai lần soát liền nhau báo cùng các lỗi. Lúc đó:

1. Ở thẻ **Bước này báo chưa đạt**, bấm **Bỏ qua** ở từng lỗi bạn không đồng ý và ghi lý do.
2. Cho session chạy tiếp. Agent soát lại; nếu chỉ còn báo các lỗi bạn đã bỏ qua thì bước đạt.

Nếu cả câu trả lời là một lỗi duy nhất, việc bỏ qua chỉ có giá trị cho lần soát kế tiếp.

## 4. Giới hạn cần biết

- Bước này **không thay** `check` hay `review` trước khi tạo PR. Workflow có `git.pr` vẫn phải có một trong hai bước đó.
- Vai trò `reviewer` phải dùng model khác với `implementer`. Chỉ có một model thì đổi sang vai trò khác, ví dụ `planner`.
- File nhạy cảm như `.env` chỉ hiện tên. Diff quá dài thì bị cắt, và prompt nói rõ là đã cắt.
