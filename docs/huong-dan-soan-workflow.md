# Nhờ AI soạn workflow

Workflow là file YAML ghi các bước app chạy: agent viết code, app kiểm, bạn duyệt, tạo PR (pull request: đề nghị gộp phần code đã sửa vào nhánh chung). Bạn không cần biết YAML: kể việc bằng lời, AI viết nháp, bạn đọc rồi mới lưu. Chữ **đậm** là chữ trên màn hình của app.

## 1. Soạn bản đầu tiên

1. Vào **Workflows**, chọn project, bấm **Nhờ AI soạn**. App mở hộp **Session mới**, đã chọn sẵn chat của project đó.
2. Gõ việc bạn hay làm vào ô yêu cầu rồi bấm **Bắt đầu**. Ví dụ:

   > Tôi hay phải sửa lỗi nhỏ. Agent sửa xong thì app chạy test. Test trượt thì quay lại sửa, tối đa hai lần. Trước khi tạo PR phải cho tôi xem.

3. App mở chat và AI trả lời. Lúc này mới có nút **Soạn workflow** cạnh ô nhập: bấm nút đó thay cho **Gửi**. Để trống ô nhập thì AI dùng những gì vừa nói trong chat.
4. Có nháp thì bấm **Xem bản nháp**. Lúc này chưa có file nào được tạo.

Đang ở một chat có sẵn của project thì bấm luôn **Soạn workflow**, không cần qua màn Workflows. Chat không gắn project thì không có nút này.

## 2. Đọc bản nháp

| Phần | Xem để biết |
|---|---|
| **AI giải thích** | Vì sao có từng bước |
| **Workflow này được phép** | Bước nào sửa file, bước nào tạo PR, bước nào dừng chờ bạn duyệt. App tự tính từ nội dung workflow, không lấy theo lời AI |
| **Chạy thử** | Các bước có đi tới cuối không. Phần này không gọi agent và không tốn token, nên không cho biết prompt có tốt không |
| **Toàn văn prompt và YAML** | Đúng chữ sẽ gửi cho agent |

- **Bản nháp có lỗi:** bấm **Nhờ AI sửa lỗi**, app gửi đúng các lỗi đó vào chat.
- **Muốn đổi:** nói tiếp trong chat rồi bấm **Soạn workflow** lần nữa. Dùng bản mới nhất ở dưới cùng.
- **Chưa chạy thử, cần giá trị cho…:** đây không phải lỗi. Nhập một giá trị mẫu vào ô thì app chạy thử tiếp.
- **App chưa làm được:** AI ghi phần nào trong yêu cầu chưa có bước nào làm được. Đọc kỹ phần này trước khi dùng.

## 3. Lưu và chạy

1. Bấm **Mở trong ô soạn**. Bạn sửa thẳng ở đây được; chỗ sai hiện ở **Lỗi và cảnh báo**.
2. Bấm **Lưu**. App hiện lại toàn văn và hỏi lần cuối. Đọc xong thì bấm **Đã đọc, lưu**.
3. Bấm **Session mới**, chọn workflow vừa lưu. Lần đầu nên thử với một việc nhỏ.

Workflow lưu trên máy bạn và dùng được cho mọi project. Muốn cả nhóm dùng chung thì bấm **Xuất YAML**, chọn thư mục `.aidev/workflows/` của repo, commit rồi đưa vào nhánh gốc của project. Sau đó mỗi người mở **Projects**, vào **Tổng quan** của project, bấm **Fetch lại**, rồi xem và tin cậy workflow đó một lần.

## 4. Nhờ AI sửa workflow đã lưu

1. Vào **Workflows**, chọn project, mở workflow của bạn, bấm **Nhờ AI sửa**. Đang sửa dở thì lưu hoặc bỏ phần đó trước, vì AI chỉ thấy bản đang lưu.
2. App mở hộp **Session mới**, đính kèm sẵn workflow. Nói điều cần đổi, bấm **Bắt đầu**, rồi bấm **Soạn workflow** trong chat.
3. Bấm **Xem bản nháp**, rồi **So với bản đang lưu**. Dòng có dấu − là của bản đang lưu, dòng có dấu + là của bản AI sửa.
4. Đồng ý thì bấm **Nhận và mở trong ô soạn**, rồi **Lưu**. Trước lúc bấm **Lưu**, bản đang lưu chưa đổi gì.

Muốn giữ cả hai bản thì bấm **Mở thành workflow mới**.

**Đọc kỹ các dòng nhắc ⚠ ở đầu màn so sánh.** Chúng nêu tên bước kiểm tra hoặc bước duyệt mà bản sửa làm yếu đi:

| Dòng nhắc | Nghĩa là |
|---|---|
| **Bản sửa bỏ bước “…”, bước này trước đây luôn chạy.** | Bước đó không còn, hoặc đã đổi sang loại khác hay tên khác |
| **Bước “…” trước đây luôn chạy, theo bản sửa thì có lúc sẽ không chạy.** | AI thêm điều kiện cho bước đó |
| **Theo bản sửa, PR được tạo trước khi chạy bước “…”.** | Kiểm tra hoặc duyệt thì PR đã có rồi |
| **Theo bản sửa, bước “…” không đạt thì workflow vẫn chạy tiếp.** | Bước trượt cũng không dừng workflow |
| **File workflow đã đổi từ lúc bạn nhờ AI…** | Bản của AI có thể làm mất phần bạn vừa sửa |

Nhắc không phải là lỗi: đúng ý bạn thì cứ nhận. Không đúng ý thì quay lại chat, nói rõ bước cần giữ rồi bấm **Soạn workflow** lần nữa. Nếu bản sửa làm cho PR có thể được tạo trước khi chắc đã kiểm tra hoặc có người duyệt, mà bản đang lưu không như vậy, app coi là lỗi và chưa cho nhận.

## 5. Muốn sửa tay

Mở workflow có sẵn, bấm **Nhân bản** rồi sửa bản sao. Ô soạn gợi ý tên mục khi gõ, **Chạy thử** cho bạn chọn bước nào trượt để xem workflow rẽ đi đâu.

### Khi một bước hỏng: `on_fail`

| Viết | Session làm gì | Dùng cho |
|---|---|---|
| không viết, hoặc `stop` | Dừng | Bước phải xong thì mới đi tiếp |
| `{ goto: code, max_attempts: 3, feedback: findings }` | Quay lại bước trước để sửa, tối đa 3 lần | Bước kiểm tra, bước soát |
| `continue` | Kết quả chưa đạt thì vẫn đi tiếp. Hết hạn mức, mất đăng nhập hay AI dừng giữa chừng thì vẫn dừng | Bước kiểm tra chỉ để tham khảo |
| `ignore` | Đi tiếp dù bước hỏng vì lý do gì | Bước phụ: có thì tốt, không có cũng được |

Ví dụ bước phụ viết tóm tắt ở cuối:

```yaml
  - id: tom-tat
    uses: agent
    on_fail: ignore
    with: { role: planner, profile: read-only, prompt: "Tóm tắt thay đổi cho người đọc." }
```

`ignore` chỉ dùng được ở bước `agent` không sửa file, không có `fail_when`, và không có bước sau nào dùng kết quả của nó. Dùng sai chỗ thì ô soạn báo ngay. Bạn bấm dừng thì session vẫn dừng. App bản cũ không hiểu `ignore`, nên cả nhóm nâng cấp app trước khi đưa vào repo.

Máy chưa có agent cho vai trò của bước `ignore` thì session vẫn chạy được: hộp Session mới báo trước bước nào sẽ bị bỏ qua, và Hội thoại ghi lại. Cũng không cần agent cho bước có `when: params.…` đang tắt. Mọi bước khác thiếu agent thì chưa tạo được session.

### Ghi lại điều đáng nhớ: `notes`

Thêm một bước `agent` ở cuối, AI xem lại cả session và viết tối đa 3 ghi nhớ: cách làm tốt, hoặc điều đã hỏng và lần sau nên làm gì.

```yaml
  - id: ghi-nho
    uses: agent
    on_fail: ignore
    with:
      role: planner
      profile: none
      memory: off
      summary: session
      notes: true
      prompt: "Ghi lại điều đáng nhớ cho lần sau. Không có gì thì trả danh sách rỗng."
```

Nên để ghi nhớ ở một bước riêng có `on_fail: ignore` như trên: bước đó hỏng thì session vẫn xong. Gắn `notes: true` vào bước viết code thì AI trả sai khuôn là cả bước bị tính hỏng.

- `summary: session` đưa cho AI bản tóm tắt do app dựng: các bước đã chạy, check, lỗi đã thấy, file đã đổi, và tiêu đề các bài học đã có trong kho về những file đó. Không có code.
- `memory: off` chỉ bỏ memory mà app chèn vào prompt, không bỏ phần tiêu đề bài học trong `summary: session`. Muốn bỏ cả hai thì tắt memory ở project.
- App che khoá, bỏ khối code và tự ghi nguồn trước khi lưu. Ghi nhớ nằm ở máy này và không vào prompt của agent nào.
- Session làm lại bước thì ghi nhớ mới thay ghi nhớ cũ, trừ cái bạn đã sửa.
- Session thất bại trước khi tạo PR thì app tự ghi một dòng "dừng ở bước nào, vì sao", không gọi AI.
- Bước khác tự viết `output_schema` có khoá `notes` đúng khuôn cũng được lưu.
- `implement` và `implement-review` của app có sẵn bước này sau khi tạo PR. Không muốn dùng cho một session thì tắt công tắc "Ghi nhớ tạm sau khi xong" lúc tạo. Workflow bạn tự viết hay đã nhân bản từ trước không tự có thêm bước: muốn có thì chép đoạn yml ở trên vào.
- Tắt cho cả project: `consolidate: off` trong `.aidev/memory.yaml`. Tắt cho cả nhóm: `memory_proposals: deny` trong phần `restrict` của `.aidev/project.yaml`. Khi tắt, bước có `notes: true` được bỏ qua và không tốn token.
- Bản này mới lưu ghi nhớ. Màn để xem và chọn thành bài học sẽ có ở bản sau.

- Bước soát theo luật của nhóm: [Tự viết bước soát](huong-dan-buoc-soat.md).
- Vai trò có hướng dẫn riêng: [Viết vai trò riêng](huong-dan-vai-tro-rieng.md).
- Có sẵn nhiều file workflow: [Nhập kit workflow](huong-dan-nhap-kit.md).
- Cho AI đọc một PR đang mở: [Nhờ AI review một PR](huong-dan-review-pr.md).

<!-- Người sửa sau: chữ đậm chép từ apps/ui/src/locales/vi (f04, f05). Đặc tả: F05 R12, F04 R12. -->
