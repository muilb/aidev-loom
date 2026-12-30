# AI giúp người dùng tạo workflow: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `6f447cd6`, cộng plan F05 (#844), F07 (#843) và F08 (#840) đang chờ duyệt.

## Tóm tắt

- **Người dùng thấy gì:** ở màn Workflows bấm "Nhờ AI soạn", chọn project, gõ điều mình cần. AI đọc repo, hỏi lại một lần, viết bản nháp. App tự kiểm và chạy thử bản nháp. Người dùng xem, bảo
  sửa bằng lời nếu cần, mở trong ô soạn rồi tự bấm Lưu.
- **Chạy bằng gì:** một workflow có sẵn tên `create-workflow`, chạy trên chính engine đang có. Nút ở màn Workflows chỉ là lối vào.
- **An toàn:** AI chỉ đọc và chỉ trả ra chữ. Không có đường nào để bản nháp tự được lưu hay tự chạy.
- **Khối lượng:** khoảng 10 task, làm sau phần lõi của F05.
- **Cần Owner chọn 2 câu**, ở mục 7.

## 1. Chạy bằng gì

| | (a) Một workflow có sẵn | (b) Một nút gọi AI ngay trong màn soạn |
|---|---|---|
| Hỏi lại, chờ trả lời, tắt app rồi mở lại làm tiếp | Có sẵn | Phải làm mới |
| Giới hạn token, đổi tài khoản khi hết lượt, lịch sử, Huỷ | Có sẵn | Phải làm mới |
| Bảo sửa bằng lời rồi viết lại | Có sẵn (nút "Yêu cầu sửa", tối đa 3 lần) | Phải làm mới |
| Bản nháp sai thì tự sửa | Có sẵn (`on_fail` quay lại bước trước) | Phải làm mới |
| Phải thêm | Hai loại bước nhỏ, một khối xem ở thẻ duyệt | Cả một luồng hội thoại thứ hai |
| Bất tiện | Người dùng chuyển sang màn session rồi quay lại màn soạn | Không phải chuyển màn |

**Chọn (a), thêm một nút ở màn Workflows làm lối vào.** Nút mở hộp Session mới với workflow `create-workflow` đã chọn sẵn.

Các bước của `create-workflow` (không dùng worktree, không ghi file, bắt buộc có project):

| # | Bước | Loại | Việc |
|---|---|---|---|
| 1 | `facts` | `workflow.facts` (**mới**) | Engine gom danh sách những thứ có thật (mục 3). Không gọi AI |
| 2 | `understand` | `agent`, chỉ đọc | Đọc repo, viết lại nhu cầu theo cách hiểu của mình, kèm tối đa 3 câu hỏi |
| 3 | `ask` | `input` | Một ô chữ để trả lời |
| 4 | `draft` | `agent`, chỉ đọc | Trả về YAML, các file prompt và lý do chọn từng bước, theo khuôn có sẵn (`output_schema`) |
| 5 | `check` | `workflow.draft` (**mới**) | Kiểm lỗi, kiểm luật ở mục 4, chạy thử với bước giả. Trượt thì quay lại `draft` kèm danh sách lỗi, tối đa 3 lần |
| 6 | `review` | `approval` | Hiện bản nháp. "Yêu cầu sửa" thì quay lại `draft` |

- **Hỏi đúng một lần.** Form của bước `input` cố định trong file và câu hỏi dài tối đa 500 ký tự, nên câu hỏi của AI hiện ở hội thoại ngay phía trên, còn form chỉ có ô trả lời. Còn thiếu ý thì người dùng
  dùng "Yêu cầu sửa" ở bước 6. Hỏi nhiều vòng tuỳ ý thì phải thêm kiểu lặp mới vào lõi, chưa cần.
- **Chạy thử gồm hai kiểu:** mọi bước đều đạt; và lần lượt từng bước có `on_fail` trượt một lần. Dùng đúng hàm chạy thử của F05, không tốn token.
- **Chạy thử chỉ chứng minh thứ tự bước đúng.** Nó không cho biết prompt có hay hay không. Muốn biết phải chạy thật.

## 2. Đường đi của bản nháp

1. Bản nháp nằm trong output của bước `draft`, trong DB của app. Không ghi vào repo, chưa ghi vào thư viện.
2. Ở thẻ duyệt, người dùng bấm "Mở trong ô soạn". Màn soạn mở bản nháp như một bản mới **chưa lưu**, sửa tay được.
3. Bấm **Lưu** thì đi đúng lệnh `workflow.save` của F05, vào `<AIDEV_HOME>/workflows/`. Engine kiểm lại lần nữa.
4. Muốn cả nhóm dùng thì bấm "Xuất YAML" rồi tự commit, như F05 R3.

`workflow.save` chỉ gọi được từ giao diện, nên agent và `aidev-cli` không lưu được. `id` trùng với workflow đã có thì không ghi đè: màn soạn đề nghị tên khác.

## 3. AI được đọc gì

| Nguồn | Ai đọc | Ghi chú |
|---|---|---|
| Cây thư mục và code của project | Agent, bằng Read, Glob, Grep | Theo phạm vi đọc và luật chặn file nhạy cảm đang có. Đọc ở thư mục project, nên có thể thấy cả phần chưa commit |
| Loại bước có thật và khuôn `with` của từng loại | Engine, từ bảng dùng chung của F05 (T-05-18) | Bước `review` tự có mặt khi F07 xong |
| Vai trò gốc và vai trò tuỳ chỉnh | Engine | Tên, nhãn, vai trò gốc. Không đưa chuỗi model |
| Tên các check trong `checks.yaml` | Engine, ở commit cấu hình | Tên và nhãn, đủ để gọi `check` |
| `project.yaml`: hãng được phép, phiên bản app cần có | Engine, ở commit cấu hình | |
| `id`, tiêu đề, mô tả các workflow đang có | Engine | Để không đặt trùng, và để nói "đã có workflow gần giống" |

- Danh sách do engine đưa thì chắc đúng; AI không phải đoán tên từ code.
- **Repo chưa có `checks.yaml`:** app bắt buộc có bước kiểm tra trước khi tạo PR, nên bản nháp không tạo PR được. AI nói rõ điều này và chỉ sang nút "Đề xuất từ repo" của F08, không tự bịa tên check.
- Tên check, nhãn vai trò và nội dung repo là chữ của người khác viết, nên đưa vào prompt trong khung dữ liệu như các bước hiện nay.

## 4. Bản nháp được dùng những gì, ai duyệt

App đã có sẵn một rào quan trọng: **workflow không có chỗ nào để viết lệnh máy**. Lệnh chỉ nằm trong `checks.yaml` đã được tin cậy. Quyền cao nhất một workflow xin được là "agent sửa file trong
worktree" và "tạo PR". Thứ cần xem kỹ là **chữ trong prompt**, vì một file trong repo có thể xúi AI viết prompt xấu.

| Mục | Bản nháp do AI viết |
|---|---|
| Loại bước | Các loại engine đang có, trừ `policy` (app tự chèn) và hai loại mới ở mục 1 |
| Vai trò | Chỉ vai trò đã khai báo. Không tạo vai trò mới |
| Quyền | `read-only`, `none`, `workspace-write`. Luật hiện có vẫn áp: ghi file thì phải có worktree và vai trò gốc `implementer` |
| Model | Không ghi model cụ thể, để theo Settings |
| Ngân sách | Không vượt mức mặc định của app |
| Tạo PR | Phải có bước kiểm tra **và** bước người duyệt ở trước (câu 1, mục 7) |
| Gọi `/lệnh` của repo | Không |

Luật trong bảng chỉ áp cho bước `check` của `create-workflow`. Sau khi mở trong ô soạn, người dùng sửa thế nào cũng được, theo luật chung của F05.

**Ai duyệt:** người đang ngồi máy, hai lần. Thẻ duyệt để xem và bảo sửa. Nút Lưu để đưa vào thư viện. Sau đó workflow chạy được ngay, đúng luật F05 đã chốt cho bản lưu từ editor.

**Màn hình hiện gì:** thẻ duyệt và màn soạn cùng có một khung ngắn, do engine tính từ YAML, **không lấy từ lời AI**:

```
Workflow này được phép
  ✎ sửa file trong worktree      bước: code
  ⇪ tạo PR lên GitHub            bước: pr
  ☑ dừng chờ bạn duyệt           bước: approve (trước pr)
  ☰ prompt do AI viết: 2 file    [xem toàn văn]
```

Bấm Lưu lần đầu với bản do AI viết thì hộp xác nhận hiện lại khung này kèm toàn văn prompt, ký tự ẩn hiện thành dạng thấy được. Các lần lưu sau như thường.

## 5. Sửa workflow có sẵn bằng lời

**Chưa có trong bản đầu.** Bản đầu có "Yêu cầu sửa" cho chính bản nháp đang soạn, nên đã sửa được bằng lời trước khi lưu.

Sửa bản đã lưu thì cần thêm ba thứ: đưa bản cũ vào prompt, giữ chú thích và cách viết của người dùng, và màn so sánh cũ mới để thấy AI đã đổi gì. Màn so sánh dùng lại được của F05 R10 (T-05-31). Ước
lượng thêm 2 đến 3 task, làm ngay sau bản đầu.

## 6. Thứ tự và khối lượng

| Dùng lại | Từ đâu | Cần trước khi bắt đầu |
|---|---|---|
| Bảng loại bước, kiểm lỗi có số dòng, kiểm theo project | F05: T-05-18, 20, 21 | Có |
| Chạy thử | F05: T-05-26 | Có |
| Lưu, màn soạn, tab prompt | F05: T-05-22, 28, 30 | Chỉ phần giao diện cần |
| Danh sách lỗi đưa về bước trước | Đang có; F07 dời sang gói riêng (T-07-03) | Nên làm sau T-07-03 để khỏi sửa hai lần |
| Bước `review` | F07 | Không |
| Đề xuất `checks.yaml` | F08 §4.3 | Không. Chưa có thì chỉ hiện lời nhắn, chưa có nút |

Xếp hàng: **lõi F05, rồi phần engine của việc này song song với giao diện F05, rồi phần giao diện của việc này.** Không chặn F07 hay F08.

Task dự kiến, mỗi task một PR:

| # | Việc | Nơi |
|---|---|---|
| 1 | Đặc tả và khai báo: hai loại bước, khối xem `workflow` ở thẻ duyệt, nguồn lỗi mới | `docs/v2`, `contracts` |
| 2 | Bước `workflow.facts` | `steps`, `engine-host` |
| 3 | Bước `workflow.draft`: kiểm lỗi và luật ở mục 4 | `steps`, `workflow-library` |
| 4 | Chạy thử trong bước đó | `workflow-library` |
| 5 | File `create-workflow.yaml` và hai prompt; giữ riêng `id` này như `chat` | `workflows/` |
| 6 | Kịch bản không giao diện: đạt ngay, sai rồi tự sửa, hết lượt | `apps/cli` |
| 7 | Khung "được phép" và khối xem bản nháp ở thẻ duyệt | `apps/ui` |
| 8 | "Mở trong ô soạn" và hộp xác nhận lúc lưu lần đầu | `apps/ui` |
| 9 | Nút "Nhờ AI soạn" ở màn Workflows, E2E bản đóng gói | `apps/ui`, `apps/desktop` |
| 10 | Thử với Claude thật trên 3 repo: bao nhiêu bản đạt ngay, tốn bao nhiêu token, prompt có dùng được không | tài liệu |

Lõi `kernel` dự kiến không đổi. Task 10 nên chạy thử sớm bằng bản nháp prompt, ngay sau task 3: nếu AI viết không đạt thì biết trước khi làm giao diện.

**Rủi ro**

| Rủi ro | Giảm thiểu |
|---|---|
| Workflow đúng khuôn nhưng prompt chung chung, chạy kém | Prompt của AI bắt buộc nhắc tên thư mục, lệnh kiểm tra có thật trong repo; đo ở task 10 |
| File trong repo xúi AI viết prompt xấu | AI chỉ trả chữ; khung "được phép" do engine tính; xem toàn văn prompt trước lần lưu đầu; tạo PR phải có người duyệt |
| Người dùng cần thứ workflow không làm được, ví dụ hẹn giờ | Bước 2 nói thẳng là chưa làm được, không bịa bước |
| Một nhu cầu đã có workflow sẵn | Bước 2 báo tên workflow gần giống để người dùng dừng sớm |

## 7. Cần Owner chọn

**Câu 1. Bản nháp do AI viết mà có tạo PR thì có bắt buộc có bước người duyệt trước đó không?**
- **A (đề xuất): bắt buộc.** Muốn bỏ thì người dùng tự xoá bước đó trong ô soạn, lúc đó app vẫn nhắc như hiện nay.
- B: không bắt buộc, chỉ nhắc. Hợp với người muốn máy tự làm từ đầu tới PR, nhưng người mới dễ bấm qua lời nhắc.

**Câu 2. Sửa workflow có sẵn bằng lời: làm khi nào?**
- **A (đề xuất): ngay sau bản đầu.** Có bản dùng được sớm hơn, và biết AI viết tốt tới đâu trước khi cho nó sửa bản người dùng đang dùng.
- B: làm luôn trong bản đầu, thêm 2 đến 3 task và phải chờ màn so sánh của F05.
