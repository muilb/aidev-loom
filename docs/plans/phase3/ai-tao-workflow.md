# AI giúp người dùng tạo workflow: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30, viết lại phần cách làm ngày 2026-12-31. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `3f313b8b`, chưa chạy thử với AI thật.

## Tóm tắt

- **Người dùng thấy gì:** trong chat của project, nói điều mình cần rồi bấm "Soạn workflow". AI đọc repo, hỏi lại nếu thiếu, viết bản nháp. App tự kiểm và chạy thử. Người dùng xem, bảo sửa bằng lời, mở trong
  ô soạn rồi tự bấm Lưu. Nút "Nhờ AI soạn" ở màn Workflows mở sẵn một chat như vậy.
- **Đề xuất làm ngay trong chat** (cách c, mục 1), dùng lại đường "Soạn thẻ" đã có. Không thêm loại bước, không thêm cú pháp workflow, không sửa lõi.
- **An toàn:** AI chỉ đọc và chỉ trả ra chữ. Không có đường nào để bản nháp tự được lưu hay tự chạy.
- **Đầu vào có thể là quy trình làm tay có sẵn** (mục 6): bản đầu nhận lệnh, skill và tài liệu trong repo, Markdown, `.txt`, `.csv`, chữ dán vào. Word và Excel ở đợt 2. Người dùng xem bảng "bước cũ → bước mới"
  kèm kết luận quy trình **hợp / hợp một phần / không hợp** trước khi lưu.
- **Đã đối chiếu với 8 quy trình thật** (mục 6). App còn thiếu 7 điểm để chạy trọn các quy trình đó, ghi riêng ở mục 6.6, **chưa tính** vào khối lượng.
- **Khối lượng:** bản đầu khoảng 11 task, sửa bản đã lưu thêm 1 đến 2 task, Word và Excel thêm 2 task. Cách (a) khoảng 15 task cho bản đầu.
- **Cần Owner chọn 3 câu**, ở mục 8.

## 1. Chạy bằng gì

Bản trước chỉ so (a) với (b) và chọn (a), vì lúc đó trong chat chưa có đường nào để AI trả về một khối cho app đọc. Nay đã có: "Soạn thẻ" (F04 R11, F17 R43) gửi kèm khuôn trả lời, đọc đúng một khối trong câu trả lời,
sai thì có nút "Nhờ AI sửa lỗi".

| | (a) Một workflow có sẵn `create-workflow` | (b) Nút gọi AI ngay trong màn soạn | (c) Soạn trong chat (**đề xuất**) |
|---|---|---|---|
| Hỏi lại, tắt app rồi mở lại làm tiếp | Có sẵn, nhưng chỉ hỏi được **một** lần | Phải làm mới | Có sẵn, hỏi bao nhiêu lần cũng được |
| Giới hạn token, đổi tài khoản khi hết lượt, lịch sử, dừng | Có sẵn | Phải làm mới | Có sẵn |
| Bảo sửa bằng lời | "Yêu cầu sửa", tối đa 3 lần | Phải làm mới | Nhắn tiếp trong chat |
| Bản nháp sai | Tự sửa, tối đa 3 lần (`on_fail`) | Phải làm mới | App hiện lỗi, người dùng bấm "Nhờ AI sửa lỗi" **một lần cho mỗi vòng** |
| Bắt buộc có project | Thêm trường `project: required` | Phải làm mới | Chat không có project thì không có nút, như "Soạn thẻ" |
| Loại bước mới | **2** (`workflow.facts`, `workflow.draft`), chỉ một workflow dùng | 0 | 0 |
| Phải thêm | Hai bước trên, một khối xem riêng ở thẻ duyệt | Cả một luồng hội thoại thứ hai | Một loại khối và màn xem nháp |
| Mất gì | Người dùng phải sang màn session rồi quay lại | | Không có vòng tự sửa; không có thẻ duyệt trong lịch sử (chat vẫn giữ mọi bản nháp) |

**Vì sao (c).** Nguyên tắc của Owner là engine workflow cần mềm dẻo: ưu tiên luật chung hơn là thêm loại bước. Cách (a) thêm hai loại bước không workflow nào khác dùng. Cách (c) không đụng engine workflow, và hợp với
việc soạn hơn vì phải hỏi qua lại nhiều lần. Muốn có vòng tự sửa thì sau này app tự bấm "Nhờ AI sửa lỗi" với số lần tối đa; bản đầu để người dùng bấm, vì mỗi lần sửa đều tốn token.

**Người dùng có tự làm bằng yml được không?** Không, vì đây là phần giao diện đọc câu trả lời của AI, không phải một workflow.

Đường đi trong chat:

| # | Ai | Việc |
|---|---|---|
| 1 | Người dùng | Nói điều mình cần, hoặc đưa quy trình cũ. Chỉ là chat thường: AI đọc repo và hỏi lại |
| 2 | Người dùng | Bấm "Soạn workflow". App gửi kèm khuôn trả lời và danh sách những thứ có thật (mục 3) |
| 3 | AI | Trả một câu ngắn và đúng một khối: YAML, các file prompt, lý do chọn từng bước. Còn thiếu ý thì hỏi, không trả khối |
| 4 | App | Kiểm khuôn, kiểm lỗi workflow theo project, kiểm luật ở mục 4, chạy thử với bước giả. Không tốn token |
| 5 | Người dùng | Xem bản nháp. Có lỗi thì bấm "Nhờ AI sửa lỗi"; muốn đổi thì nhắn tiếp rồi bấm lại "Soạn workflow" |

- **Chỉ khối mới nhất mở được**, và app chỉ đọc khối ở lượt "Soạn workflow", đúng luật của "Soạn thẻ". Một câu trả lời có từ hai khối trở lên là sai khuôn.
- **Phần kèm dài hơn của "Soạn thẻ".** Đo ngày 2026-12-31: khuôn workflow và khuôn các loại bước (`workflowJsonSchemas`) là 9 810 ký tự, nên trần phần kèm 8 000 ký tự của "Soạn thẻ" không đủ. Đề xuất trần riêng 16 000.
  Một tin chat tối đa 20 000, vậy ở tin bấm nút còn gõ được gần 4 000. Quy trình dài thì gửi trước bằng tin thường hoặc đính kèm.
- **Khuôn không được cắt bớt.** Thiếu chỗ thì cắt danh sách workflow đang có trước, và nói rõ với AI là đã cắt.
- **Chạy thử gồm hai kiểu:** mọi bước đều đạt; và lần lượt từng bước có `on_fail` trượt một lần. Dùng `workflow.dryRun` có sẵn.
- **Chạy thử chỉ chứng minh thứ tự bước đúng.** Nó không cho biết prompt có hay hay không. Muốn biết phải chạy thật.

## 2. Đường đi của bản nháp

1. Bản nháp nằm trong câu trả lời của AI, trong lịch sử chat. Không ghi vào repo, chưa ghi vào thư viện. Chuỗi giống khoá đã được che như mọi câu trả lời khác.
2. Ở màn xem nháp, người dùng bấm "Mở trong ô soạn". Màn Workflows mở bản nháp như một bản mới **chưa lưu**, sửa tay được. Đây là kho bản nháp mà nút "Nhân bản" đang dùng.
3. Bấm **Lưu** thì đi đúng lệnh `workflow.save` của F05, vào `<AIDEV_HOME>/workflows/`. Engine kiểm lại lần nữa.
4. Muốn cả nhóm dùng thì bấm "Xuất YAML" rồi tự commit, như F05 R3.

`workflow.save` chỉ gọi được từ giao diện, nên agent và `aidev-cli` không lưu được. `id` hay thư mục prompt trùng với workflow đã có thì app đặt tên khác, dùng chung phần chọn tên của "Nhân bản". Nút "Mở trong ô soạn" tắt khi
YAML không đọc được hoặc trái luật ở mục 4; lỗi khác thì vẫn mở được để sửa tay, và ô soạn vẫn chặn Lưu khi còn lỗi.

## 3. AI được đọc gì

| Nguồn | Ai đọc | Ghi chú |
|---|---|---|
| Cây thư mục và code của project | AI, bằng Read, Glob, Grep | Theo phạm vi đọc và luật chặn file nhạy cảm đang có. Đọc ở thư mục project, nên có thể thấy cả phần chưa commit |
| Loại bước có thật và khuôn `with` của từng loại | App, từ `workflow.schema` | Sinh từ `workflowJsonSchemas`, **không chép tay vào prompt**: engine thêm loại bước hay trường nào thì AI biết ngay |
| Vai trò gốc và vai trò tuỳ chỉnh | App, từ `roles.list` | Tên, nhãn, vai trò gốc. Không đưa chuỗi model |
| Tên các check trong `checks.yaml` | App, từ `project.checks` | Tên và nhãn, đủ để gọi `check` |
| `project.yaml`: hãng được phép, phiên bản app cần có | App, từ `project.config` | |
| `id`, tiêu đề các workflow đang có | App, từ `workflow.list` | Để không đặt trùng, và để nói "đã có workflow gần giống" |

- Đều là truy vấn đang có, đọc lúc bấm nút. AI không phải đoán tên từ code, và bước 4 ở mục 1 kiểm lại theo project.
- Bước `review` chưa có trong danh sách loại bước (F07 đang chờ Owner). Có rồi thì tự hiện ra ở đây.
- **Repo chưa có `checks.yaml`:** trước bước tạo PR, app đòi có bước `check` **hoặc** `review`.
  - Trước khi F07 xong thì chỉ có `check`, nên bản nháp chưa tạo PR được.
  - Sau khi F07 xong thì dùng `review` là tạo PR được, nhưng không có gì chạy test. AI phải nói rõ điều đó.
  - Cả hai trường hợp đều chỉ sang nút "Đề xuất từ repo" của F08, không tự bịa tên check.
- Tên check, nhãn vai trò và nội dung repo là chữ của người khác viết, nên đưa vào prompt trong khung dữ liệu như các bước hiện nay.

## 4. Bản nháp được dùng những gì, ai duyệt

App đã có sẵn một rào quan trọng: **workflow không có chỗ nào để viết lệnh máy**. Lệnh chỉ nằm trong `checks.yaml` đã được tin cậy. Quyền cao nhất một workflow xin được là "agent sửa file trong
worktree" và "tạo PR". Thứ cần xem kỹ là **chữ trong prompt**, vì một file trong repo có thể xúi AI viết prompt xấu.

| Mục | Bản nháp do AI viết |
|---|---|
| Loại bước | Các loại engine đang có, trừ `policy` (app tự chèn) |
| Vai trò | Chỉ vai trò đã khai báo. Không tạo vai trò mới |
| Quyền | `read-only`, `none`, `workspace-write`. Luật hiện có vẫn áp: ghi file thì phải có worktree và vai trò gốc `implementer` |
| Model | Không ghi model cụ thể, để theo Settings |
| Ngân sách | Không vượt mức mặc định của app |
| Tạo PR | Phải có bước kiểm tra **và** bước người duyệt ở trước (câu 1, mục 8) |
| Viết code | Quy trình cũ có người duyệt **trước khi code** thì bản nháp giữ bước duyệt ở đúng chỗ đó, không dồn về trước PR |
| Gọi `/lệnh`, skill của repo | Được, khi file có thật ở commit cấu hình. Vẫn phải được tin cậy trước khi chạy (AC-05-20) |

Luật trong bảng là một hàm thuần, chỉ áp cho khối do AI trả về. Luật "có người duyệt trước PR" dùng lại hàm của lưu ý `pr_without_approval` đang có ở Xem trước. Sau khi mở trong ô soạn, người dùng sửa thế nào cũng được, theo luật chung của F05.

**Ai duyệt:** người đang ngồi máy, hai lần. Màn xem nháp để xem và bảo sửa. Nút Lưu để đưa vào thư viện. Sau đó workflow chạy được ngay, đúng luật F05 đã chốt cho bản lưu từ editor.

**Màn hình hiện gì:** màn xem nháp và màn soạn cùng có một khung ngắn, do app tính từ YAML, **không lấy từ lời AI**:

```
Workflow này được phép
  ✎ sửa file trong worktree      bước: code
  ⇪ tạo PR lên GitHub            bước: pr
  ☑ dừng chờ bạn duyệt           bước: approve (trước pr)
  ☰ prompt do AI viết: 2 file    [xem toàn văn]
```

Bấm Lưu lần đầu với bản do AI viết thì hộp xác nhận hiện lại khung này kèm toàn văn prompt, ký tự ẩn hiện thành dạng thấy được. Các lần lưu sau như thường.

## 5. Sửa workflow có sẵn bằng lời

**Chưa có trong bản đầu.** Bản đầu sửa được bằng lời chính bản nháp đang soạn, tới khi người dùng bấm Lưu.

Sửa bản đã lưu thì gửi kèm bản đang có vào chat, rồi mở câu trả lời ở ô soạn của chính workflow đó. Màn so sánh cũ mới của F05 đã có nên dùng lại được. Còn hai việc:
- **Chỗ chứa bản đang có.** YAML và prompt của một workflow thường không vừa phần còn lại của tin 20 000 ký tự, nên phải đi bằng đường đính kèm file chữ của F18 (60 000 ký tự mỗi tin).
- **Giữ chú thích và cách viết của người dùng.** AI trả lại cả file, nên màn so sánh phải là chỗ người dùng xem trước khi nhận.

Ước lượng 1 đến 2 task, làm ngay sau bản đầu và sau khi chat nhận được file (T-18-11).

## 6. Khi đầu vào là quy trình làm tay có sẵn

**Có trong bản đầu, trừ Word và Excel.** Các con số ở mục này đã chỉnh theo lần đối chiếu với 8 quy trình đang dùng
([số liệu của người dùng thử](https://github.com/muilb/aidev-loom/issues/748#issuecomment-8208289871), đo trên file và làm tròn; phần khả năng của app là đọc code, chưa chạy thử):
- Quy trình chạy được trong app đều là Markdown và lệnh trong repo. Excel chủ yếu là checklist định kỳ, hướng dẫn hoặc sơ đồ.
- Bộ lệnh lớn nhất có 12 file, khoảng 290 000 ký tự; không file nào quá 64 KB.
- Mỗi bước cũ thành khoảng 1,5 đến 2 bước mới, vì thêm commit, duyệt và kiểm tra.

### 6.1 Đọc được loại file nào

| Đầu vào | Khi nào | Cách đọc |
|---|---|---|
| Lệnh, skill và tài liệu trong repo | Bản đầu | App đọc **mục lục** (đường dẫn, cỡ, các tiêu đề) ở commit cấu hình; phần kèm chỉ mang đường dẫn và cỡ cho vừa trần. AI tự mở phần cần |
| Markdown, `.txt`, `.csv` ngoài repo, chữ dán vào | Bản đầu | Đính kèm vào chat bằng F18, hoặc dán thẳng |
| Word `.docx`, Excel `.xlsx` | **Đợt 2** | App tự chuyển thành chữ. Hai loại này là file nén chứa XML. App lấy tiêu đề, đoạn văn, danh sách, bảng; với Excel lấy từng sheet, từng dòng. Không chạy macro, không tính công thức |
| Hình, sơ đồ vẽ trong Word và Excel | Đợt 2, một phần | Lấy được chữ trong khung, **không** biết mũi tên nối đâu. Đã gặp file chỉ khoảng 1 500 ký tự trong ô nhưng hơn 300 hình và đường nối: file như vậy app báo "đây là sơ đồ, hãy tả lại bằng chữ" |
| `.doc`, `.xls`, PDF, ảnh chụp, file có mật khẩu | Không | Báo rõ và nhờ dán chữ, hoặc lưu lại thành loại đọc được |

**Word và Excel:** Owner chọn đợt 2, ngày 2026-12-30, theo tin của người dùng thử ở link trên; Duet đang xác nhận lại với Owner. Trong lúc chờ, người dùng dán chữ hoặc lưu thành `.csv`.

**Giới hạn đề xuất**

| Giới hạn | Mức | Vì sao |
|---|---|---|
| Lệnh, skill, tài liệu trong repo | 60 file, không giới hạn tổng số chữ | Prompt chỉ mang mục lục, nên bộ 290 000 ký tự vẫn dùng được |
| File ngoài repo | Theo F18: 5 file và 60 000 ký tự **mỗi tin**, file gốc tới 10 MB | Quy trình dài hơn thì chia nhiều tin. Với Excel thì tính sau khi người dùng chọn sheet |
| File nén bung ra (đợt 2) | 100 MB | Đã gặp file 6 MB bung thành 34 MB |
| Tổng prompt và lệnh mà bản nháp gọi | 256 KB, trần đang có | **Kiểm ngay ở bản nháp**: một chuỗi 9 lệnh thật đã khoảng 275 KB. Vượt thì đề nghị tách workflow |

- Vượt giới hạn thì app hiện cỡ từng phần cho người dùng bỏ bớt, không tự cắt.
- **Nhận file là việc của F18, ở đây không làm riêng.** ADR-032 đã chọn một gói chung `service-attachments`: chọn file, giới hạn, đọc bảng mã, giữ chữ theo session (`session_inputs`), dọn dữ liệu. File đi theo chat như mọi
  đính kèm và được dọn cùng cách, sau số ngày đặt ở F18 R19 (app không có lệnh xoá session).
- **Chữ của file được che khoá ngay lúc nhận** (F18 R8). Bản đã che là bản duy nhất được xem, lưu và gửi cho AI.
- **F18 chưa xong thì vẫn dùng được** với repo và chữ dán vào: mỗi tin chat 20 000 ký tự.
- **Xem lại chữ đã chuyển** trước khi gửi, và dòng nhắc hãng nào sẽ nhận: đều là phần của F18.

**Đọc Word và Excel bằng gì (đợt 2).** Repo chưa có thư viện đọc file nén hay XML. Cỡ đo bằng esbuild, đã nén tên, ngày 2026-12-30:

| Cách | Thêm vào engine | Được gì, mất gì |
|---|---|---|
| **Tự đọc bằng `zlib` có sẵn của Node** (đề xuất) | khoảng 300–400 dòng (ước lượng) | Không thêm thư viện. Đặt được trần dung lượng ngay lúc bung file. Chỉ lấy chữ, không cần định dạng. Phải tự lo các dạng file lạ, nên cần bộ file mẫu từ nhiều chương trình |
| `fflate` (MIT) mở file nén, `saxes` (ISC) đọc XML | 5 965 B + 28 738 B | Thêm hai thư viện nhỏ (`saxes` kéo thêm một gói). Bớt phần đọc file nén và XML, vẫn phải tự viết phần hiểu Word và Excel |
| `mammoth` (BSD-2) cho Word, `exceljs` (MIT) cho Excel | 353 908 B + 1 075 397 B | Ít code nhất, hiểu nhiều dạng file. Kéo theo nhiều gói phụ thuộc, và làm nhiều thứ không cần tới như định dạng, ghi file |

Chọn cách đầu vì chỉ cần chữ. Nếu bộ file mẫu cho thấy tự đọc sai nhiều thì chuyển sang cách hai; phần còn lại không phải đổi, vì việc đọc file nằm sau một cổng riêng, gắn vào bước nhận file của F18. Thêm thư viện thì phải hỏi Owner trước.

### 6.2 Tách bước và gán loại

| Việc trong quy trình cũ | Bước mới |
|---|---|
| Đọc, phân tích, viết tài liệu, viết code, viết test | `agent` |
| Hỏi thông tin, điền giá trị | `input` |
| Sếp hay đồng đội duyệt, ký | `approval` |
| Chạy build, test, lint | `check`, khi repo có check đó |
| "Nếu thuộc loại A thì làm X, loại B thì làm Y" | `decide` và `when` |
| Người khác xem lại, soát theo danh sách | `review` (có sau F07) |
| Commit, mở PR | `git.commit`, `git.pr` |
| "Chưa đạt thì làm lại" | `on_fail` quay về bước trước, có số lần tối đa |
| **Việc app không làm được:** gửi mail, họp, thao tác trên hệ thống khác, đưa lên môi trường chạy thật | **Người làm:** bước `input` ghi rõ việc cần làm; người dùng làm xong thì điền kết quả rồi đi tiếp |

Bước người làm tự nó không tốn token và không giữ chỗ chạy của session khác. Bước không gán được thì **không bịa** thành bước `agent`. Câu "app chưa làm được việc này" hiện trong bảng đối chiếu.

`approval` là người đang mở app bấm. App không biết đó có phải đúng người có quyền duyệt trong quy trình cũ không; chỗ nào cần đúng người thì bảng ghi chú như vậy.

### 6.3 Bảng đối chiếu

Nằm trong cùng khối AI trả về, chỉ khi người dùng đưa quy trình cũ. Hiện ở màn xem nháp, trên bản nháp YAML:

| # | Bước cũ | Ở đâu | Bước mới | Ghi chú |
|---|---|---|---|---|
| 1 | Lập bảng phân tích ảnh hưởng | `quy-trinh.xlsx`, sheet 2, dòng 5 | `impact` (agent) | Dùng skill có sẵn |
| 2 | Trưởng nhóm duyệt | sheet 2, dòng 6 | `approve-impact` (approval) | Người mở app bấm |
| 3 | Gửi mail cho khách | sheet 2, dòng 9 | `send-mail` (người làm) | App chưa gửi mail được |

AI viết bảng, **app kiểm bảng**:
- Bước mới phải có trong YAML, và mỗi bước trong YAML phải có trong bảng hoặc ghi "thêm mới".
- Câu trích của bước cũ phải có thật trong chữ người dùng dán hoặc file đính kèm, để AI không tự nghĩ ra bước. Với file trong repo, app kiểm file có thật và nằm trong mục lục, chưa so từng câu.
- **Kết luận chung** ở đầu bảng:
  - **Hợp:** mọi bước gán được.
  - **Hợp một phần:** có bước app chưa làm được. Bảng nêu từng bước đó và người dùng phải tự làm.
  - **Không hợp:** ví dụ checklist định kỳ, hướng dẫn, hoặc phần lớn là việc ngoài máy. AI nói rõ lý do và **không viết bản nháp**.
  AI đề xuất kết luận. App không cho ghi "hợp" khi trong bảng còn bước app chưa làm được.
- Phần nào của quy trình cũ không dòng nào nhắc tới (file trong repo thì tính theo tiêu đề ở mục lục) thì hiện ở mục **"Chưa dùng tới"**. Đây là cách người dùng thấy bước bị bỏ sót; app không tự biết phần đó có quan trọng không.

### 6.4 Quy trình dài

**Nhắc sớm** khi quy trình cũ có từ 15 bước, vì 15 bước cũ thường thành 23 đến 30 bước mới; và khi có vòng lặp không biết trước số lần.

**Tách** khi có một trong các dấu hiệu: hơn 30 bước (trần của app); đổi người làm giữa chừng; phải chờ PR được gộp rồi mới làm tiếp; hoặc có phần dùng lại ở nơi khác. Chờ duyệt vài ngày **không** cần tách, vì
session chờ được.

**Nối nhau:** hiện app chưa có cách để workflow này tự gọi workflow kia. Bước `fanout` của Phase 4 chỉ dành cho một việc lặp trên nhiều đối tượng. Bản đầu làm như sau:
- Kết quả của phần trước nằm trong repo (tài liệu, code đã gộp). Phần sau bắt đầu bằng cách đọc file đó.
- Bảng đối chiếu ghi mỗi bước thuộc phần nào. Bước cuối của mỗi phần nhắc tên workflow tiếp theo.
- Mỗi lần bấm viết **một** bản nháp. Lần đầu viết phần 1 kèm danh sách các phần; muốn viết phần tiếp thì nhắn tiếp trong chat đó.

### 6.5 Chỉ dẫn dài, lệnh và skill có sẵn

- Chỉ dẫn dài thì vào file prompt riêng cho từng bước, giữ gần nguyên văn. Trần đang có: 64 KB một file, 256 KB cả workflow.
- Lệnh và skill đã có trong repo thì **gọi lại, không chép**: prompt ghi `/tên-lệnh`, hoặc bước khai `skills: [tên]`. Sửa skill ở repo thì workflow dùng theo bản mới, sau khi được tin cậy lại.
- **Quét phần lệnh dựa vào** trước khi soạn: script, file mẫu, agent con, hook, câu hỏi giữa lượt, model chỉ định. Engine quét, không nhờ AI, và đưa kết quả vào phần kèm cùng mục lục. Quét theo mẫu chữ nên
  có thể sót; bảng ghi rõ điều này.
  - Chỗ nào hook đang là **lớp chặn** thì bản nháp thay bằng bước người duyệt.
- **Giới hạn phải báo trước cho người dùng:**
  - Chỉ chạy với Claude, không chạy với Codex.
  - Agent trong app không có MCP, không vào web bằng tool riêng, không gọi agent con, và không dùng `hooks` của repo. Skill nào cần những thứ đó thì ghi "có thể chạy không đủ" trong bảng.
  - Lệnh và skill chỉ có ở máy cá nhân, chưa có trong repo: phải đưa vào repo trước, hoặc đưa nội dung vào file prompt.

### 6.6 App còn thiếu gì để chạy quy trình thật

Xếp theo mức quan trọng. Đây là **việc riêng, chưa tính vào khối lượng** ở mục 7, và chưa có task.

| # | Còn thiếu | Trong lúc chờ |
|---|---|---|
| 1 | Agent chưa báo được "tôi dừng vì thiếu điều kiện", nên bước có thể vẫn tính là đạt | Đặt bước người duyệt hoặc `check` ngay sau bước dễ thiếu điều kiện |
| 2 | Lệnh ở repo này mà code ở repo khác: một session chỉ có một worktree | Đưa lệnh vào repo có code |
| 3 | Vòng "AI soát, trượt thì sửa" cần bước `review` (F07) | Nên có F07 trước khi thử với quy trình thật (task 11) |
| 4 | Lặp theo danh sách phần việc: `fanout` ở Phase 4 | Chạy workflow một lần cho mỗi phần |
| 5 | Bước duyệt chưa bật hay tắt theo kết quả bước trước, ví dụ "việc lớn thì trưởng nhóm duyệt" | Luôn bật bước duyệt |
| 6 | Bước `input` chưa nhận file hay ảnh | Để file trong repo, ghi đường dẫn |
| 7 | Lệnh cũ dựa vào hook, agent con, hỏi giữa lượt | Mới báo trước được, nhờ phần quét ở 6.5 |

## 7. Thứ tự và khối lượng

| Dùng lại | Từ đâu | Trạng thái |
|---|---|---|
| Khuôn loại bước, kiểm lỗi có số dòng, kiểm theo project, chạy thử | F05: T-05-18, 20, 21, 26 | Đã vào `int` |
| Lưu, chạy workflow của người dùng, màn soạn, tab prompt | F05: T-05-22, 25, 28, 30 | Đã vào `int` |
| Ghép phần kèm, đọc khối trong câu trả lời, "Nhờ AI sửa lỗi", chỗ gắn bộ đọc khối vào hội thoại | F17: đường "Soạn thẻ" và gợi ý sprint | Đã vào `int` |
| Nhận file chữ trong chat | F18: tới T-18-11 | Đang làm. Chỉ cần cho file ngoài repo |
| Bước `review` | F07 | Chờ Owner. Không cần để bắt đầu |
| Đề xuất `checks.yaml` | F08 §4.3 | Không cần để bắt đầu |

**Thành phần dùng chung.** Đọc khối và ghép phần kèm hiện nằm ở `contracts/src/board/`. Có thêm một chỗ dùng ngoài Bảng việc thì dời ra thư mục riêng, không chép. Bộ đọc của "Soạn thẻ" và của gợi ý sprint gần giống nhau, và mỗi bên có
khung "khối sai ở đâu" riêng: gom lại rồi mới thêm loại thứ ba. Task 2 làm việc này, không đổi hành vi.

**Code engine ít.** Chỉ có mục lục và phần quét (task 8). `service-workflow-library` đang 853 / 1 000 dòng nên phần đó dự kiến cần một gói nhỏ riêng, kèm ADR.

Task dự kiến, mỗi task một PR:

| # | Việc | Nơi |
|---|---|---|
| 1 | Đặc tả (F04, F05) và khai báo: loại phần kèm mới, khuôn khối, ghép tin, đọc khối, luật ở mục 4 | `docs`, `contracts` |
| 2 | Gom phần dùng chung của "Soạn thẻ" và gợi ý sprint | `contracts`, `apps/ui` |
| 3 | Thử sớm với AI thật trên 3 repo, dán phần kèm bằng tay: bao nhiêu bản đạt ngay, tốn bao nhiêu token, prompt có dùng được không, câu trả lời dài có bị ngắt không | tài liệu |
| 4 | Nút "Soạn workflow" trong chat, khối trong hội thoại, "Nhờ AI sửa lỗi" | `apps/ui` |
| 5 | Màn xem nháp: lỗi, kết quả chạy thử, khung "được phép", toàn văn prompt | `apps/ui` |
| 6 | "Mở trong ô soạn", chọn tên không trùng, hộp xác nhận lúc lưu lần đầu | `apps/ui` |
| 7 | Nút "Nhờ AI soạn" ở màn Workflows, E2E bản đóng gói | `apps/ui`, `apps/desktop` |
| 8 | Mục lục lệnh, skill, tài liệu của repo; quét phần lệnh dựa vào: script, mẫu, agent con, hook, model; tổng 256 KB | gói mới, `engine-host` |
| 9 | Bảng đối chiếu và kết luận: khuôn, phần app kiểm bảng | `contracts` |
| 10 | Màn hình bảng đối chiếu và mục "Chưa dùng tới" | `apps/ui` |
| 11 | Thử với quy trình thật | tài liệu |
| 12 | *(ngay sau bản đầu)* Sửa workflow có sẵn bằng lời, 1 đến 2 PR | `apps/ui` |
| 13 | *(đợt 2)* Gói `adapters/office-text`: mở file nén, trần 100 MB khi bung, đọc `.docx` | gói mới |
| 14 | *(đợt 2)* Đọc `.xlsx`: nhiều sheet, chọn sheet, ô gộp, nhận ra file chỉ là sơ đồ; bộ file mẫu; nối vào phần nhận file của F18 | `adapters/office-text`, `service-attachments`, `apps/ui` |

Task 1 đến 7 đã dùng được cho người chưa có quy trình nào. Task 8 đến 11 là phần nhập quy trình cũ. Gói `adapters/office-text` trần 500 dòng, ước lượng 300–400.

**Nếu Owner chọn (a):** thêm hai loại bước, trường `project: required`, file `create-workflow.yaml`, khối xem ở thẻ duyệt và kịch bản không giao diện; bớt task 2 và nút trong chat. Khoảng 15 task cho bản đầu, đã trừ phần nhận file
nay thuộc F18. Các mục 3, 4 và 6 không đổi.

**Rủi ro**

| Rủi ro | Giảm thiểu |
|---|---|
| Workflow đúng khuôn nhưng prompt chung chung, chạy kém | Phần kèm bắt buộc nhắc tên thư mục, lệnh kiểm tra có thật trong repo; đo ở task 3 |
| Câu trả lời quá dài nên bị ngắt giữa khối, vì YAML và mọi prompt nằm trong một khối | App báo khối viết dở, không mở nửa bản. Phần kèm yêu cầu gọi lại lệnh của repo thay vì chép. **Chưa đo**, task 3 phải trả lời trước khi làm giao diện |
| File trong repo xúi AI viết prompt xấu | AI chỉ trả chữ; khung "được phép" do app tính; xem toàn văn prompt trước lần lưu đầu; tạo PR phải có người duyệt |
| Người dùng cần thứ workflow không làm được, ví dụ hẹn giờ | Phần kèm yêu cầu nói thẳng là chưa làm được, không bịa bước |
| Chat mở ở cửa sổ riêng, còn ô soạn ở cửa sổ chính, mà mỗi cửa sổ giữ bản nháp riêng | Task 6 phải chuyển bản nháp sang cửa sổ chính; có test cho trường hợp này |
| Quy trình bị đọc thiếu, nhất là sơ đồ vẽ trong Excel | Xem lại chữ đã nhận, mục "Chưa dùng tới", và lời báo khi file có hình |
| Quy trình chứa thông tin nội bộ | Dòng nhắc hãng nhận và che khoá của F18; chữ dán thẳng vào chat thì như mọi tin chat |
| Một nhu cầu đã có workflow sẵn | AI có danh sách workflow, báo tên bản gần giống để người dùng dừng sớm |

## 8. Cần Owner chọn

Cả ba câu **chờ Owner chọn**.

**Câu 1. Bản nháp do AI viết mà có tạo PR thì có bắt buộc có bước người duyệt trước đó không?**
- **A (đề xuất): bắt buộc.** Muốn bỏ thì người dùng tự xoá bước đó trong ô soạn, lúc đó app vẫn nhắc như hiện nay.
- B: không bắt buộc, chỉ nhắc. Hợp với người muốn máy tự làm từ đầu tới PR, nhưng người mới dễ bấm qua lời nhắc.

**Câu 2. Sửa workflow có sẵn bằng lời: làm khi nào?**
- **A (đề xuất): ngay sau bản đầu.** Có bản dùng được sớm hơn, và biết AI viết tốt tới đâu trước khi cho nó sửa bản người dùng đang dùng.
- B: làm luôn trong bản đầu, thêm 1 đến 2 task và phải chờ chat nhận được file (F18).

**Câu 3. Làm bằng cách nào?**
- **(c) (đề xuất): ngay trong chat.** Không thêm loại bước, hỏi lại thoải mái, khoảng 11 task. Bản nháp sai thì người dùng phải bấm "Nhờ AI sửa lỗi".
- (a): một workflow có sẵn. App tự sửa tối đa 3 lần, có thẻ duyệt trong lịch sử. Đổi lại thêm hai loại bước chỉ một workflow dùng, chỉ hỏi lại được một lần, khoảng 15 task.
