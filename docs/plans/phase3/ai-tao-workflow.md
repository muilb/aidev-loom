# AI giúp người dùng tạo workflow: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `6f447cd6`, cộng plan F05 (#844), F07 (#843) và F08 (#840) đang chờ duyệt.

## Tóm tắt

- **Người dùng thấy gì:** ở màn Workflows bấm "Nhờ AI soạn", chọn project, gõ điều mình cần. AI đọc repo, hỏi lại một lần, viết bản nháp. App tự kiểm và chạy thử bản nháp. Người dùng xem, bảo
  sửa bằng lời nếu cần, mở trong ô soạn rồi tự bấm Lưu.
- **Chạy bằng gì:** một workflow có sẵn tên `create-workflow`, chạy trên chính engine đang có. Nút ở màn Workflows chỉ là lối vào.
- **An toàn:** AI chỉ đọc và chỉ trả ra chữ. Không có đường nào để bản nháp tự được lưu hay tự chạy.
- **Đầu vào có thể là quy trình làm tay có sẵn** (mục 6): bản đầu nhận lệnh, skill và tài liệu trong repo, Markdown, `.txt`, `.csv`, chữ dán vào. Word và Excel ở đợt 2. Người dùng xem bảng "bước cũ → bước mới"
  kèm kết luận quy trình **hợp / hợp một phần / không hợp** trước khi lưu.
- **Đã đối chiếu với 8 quy trình thật** (mục 6). App còn thiếu 7 điểm để chạy trọn các quy trình đó, ghi riêng ở mục 6.6, **chưa tính** vào khối lượng.
- **Khối lượng:** bản đầu khoảng 16 task, làm sau phần lõi của F05; đợt 2 thêm 2 task đọc Word và Excel.
- **Cần Owner chọn 2 câu**, ở mục 8.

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
  dùng "Yêu cầu sửa" ở bước 6. Hỏi nhiều vòng tuỳ ý thì chưa làm: bước `agent` đã có kiểu nói chuyện nhiều lượt
  (`loop: input`, chat đang dùng), nhưng chưa có cách kết thúc để đi sang bước sau. Thêm phần đó là sửa lõi, chưa cần cho bản đầu.
- **Bắt buộc có project thì phải thêm cách khai.** Hiện app chỉ đòi project khi workflow dùng worktree, mà `create-workflow` không dùng. Đề xuất thêm trường `project: required` ở đầu file workflow
  và kiểm ở cổng danh mục workflow, là nơi lõi hỏi workflow kèm project, nên dự kiến không phải sửa lõi. Hộp Session mới dùng cùng trường này để khoá nút Tạo khi chưa chọn project.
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
| Loại bước | Các loại engine đang có, trừ `policy` (app tự chèn) và hai loại mới ở mục 1 |
| Vai trò | Chỉ vai trò đã khai báo. Không tạo vai trò mới |
| Quyền | `read-only`, `none`, `workspace-write`. Luật hiện có vẫn áp: ghi file thì phải có worktree và vai trò gốc `implementer` |
| Model | Không ghi model cụ thể, để theo Settings |
| Ngân sách | Không vượt mức mặc định của app |
| Tạo PR | Phải có bước kiểm tra **và** bước người duyệt ở trước (câu 1, mục 8) |
| Viết code | Quy trình cũ có người duyệt **trước khi code** thì bản nháp giữ bước duyệt ở đúng chỗ đó, không dồn về trước PR |
| Gọi `/lệnh`, skill của repo | Được, khi file có thật ở commit cấu hình. Vẫn phải được tin cậy trước khi chạy (AC-05-20) |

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

## 6. Khi đầu vào là quy trình làm tay có sẵn

**Có trong bản đầu, trừ Word và Excel.** Các con số ở mục này đã chỉnh theo lần đối chiếu với 8 quy trình đang dùng
([số liệu của người dùng thử](https://github.com/muilb/aidev-loom/issues/748#issuecomment-8208289871), đo trên file và làm tròn; phần khả năng của app là đọc code, chưa chạy thử):
- Quy trình chạy được trong app đều là Markdown và lệnh trong repo. Excel chủ yếu là checklist định kỳ, hướng dẫn hoặc sơ đồ.
- Bộ lệnh lớn nhất có 12 file, khoảng 290 000 ký tự; không file nào quá 64 KB.
- Mỗi bước cũ thành khoảng 1,5 đến 2 bước mới, vì thêm commit, duyệt và kiểm tra.

### 6.1 Đọc được loại file nào

| Đầu vào | Khi nào | Cách đọc |
|---|---|---|
| Lệnh, skill và tài liệu trong repo | Bản đầu | Engine đưa **mục lục** (đường dẫn, cỡ, các tiêu đề), đọc ở commit cấu hình. AI tự mở phần cần |
| Markdown, `.txt`, `.csv` ngoài repo, chữ dán vào | Bản đầu | Giữ nguyên chữ, đưa vào prompt |
| Word `.docx`, Excel `.xlsx` | **Đợt 2** | App tự chuyển thành chữ. Hai loại này là file nén chứa XML. App lấy tiêu đề, đoạn văn, danh sách, bảng; với Excel lấy từng sheet, từng dòng. Không chạy macro, không tính công thức |
| Hình, sơ đồ vẽ trong Word và Excel | Đợt 2, một phần | Lấy được chữ trong khung, **không** biết mũi tên nối đâu. Đã gặp file chỉ khoảng 1 500 ký tự trong ô nhưng hơn 300 hình và đường nối: file như vậy app báo "đây là sơ đồ, hãy tả lại bằng chữ" |
| `.doc`, `.xls`, PDF, ảnh chụp, file có mật khẩu | Không | Báo rõ và nhờ dán chữ, hoặc lưu lại thành loại đọc được |

**Word và Excel:** Owner chọn đợt 2, ngày 2026-12-30, theo tin của người dùng thử ở link trên; Duet đang xác nhận lại với Owner. Trong lúc chờ, người dùng dán chữ hoặc lưu thành `.csv`.

**Giới hạn đề xuất**

| Giới hạn | Mức | Vì sao |
|---|---|---|
| Lệnh, skill, tài liệu trong repo | 60 file, không giới hạn tổng số chữ | Prompt chỉ mang mục lục, nên bộ 290 000 ký tự vẫn dùng được |
| File ngoài repo | 5 file, mỗi file 10 MB, tổng 120 000 ký tự sau khi chuyển | Chữ này vào thẳng prompt. Với Excel thì tính sau khi người dùng chọn sheet |
| File nén bung ra (đợt 2) | 100 MB | Đã gặp file 6 MB bung thành 34 MB |
| Tổng prompt và lệnh mà bản nháp gọi | 256 KB, trần đang có | **Kiểm ngay ở bước `check`**: một chuỗi 9 lệnh thật đã khoảng 275 KB. Vượt thì đề nghị tách workflow |

- Vượt giới hạn thì app hiện cỡ từng phần cho người dùng bỏ bớt, không tự cắt.
- **Người dùng chọn file ở hộp Session mới.** Yêu cầu của session tối đa 20 000 ký tự, nên chữ của file ngoài repo không đi qua ô yêu cầu. App giữ chữ đã chuyển theo session, bước `facts` đưa
  vào prompt trong khung dữ liệu. File gốc không bị sửa và không vào repo.
- **Chỗ giữ chữ chưa có, phải thêm một bảng** (`session_inputs`: session, tên file, chữ, mã băm), tức là một migration, lấy số còn trống kế tiếp. Dọn hoặc xoá session thì xoá cùng. Lịch sử kiểm tra chỉ ghi
  tên loại file và mã băm, không ghi nội dung.
- **Xem lại chữ đã chuyển** trước khi chạy. Hộp thoại nhắc: nội dung này sẽ gửi cho hãng AI đang chọn.

**Đọc Word và Excel bằng gì (đợt 2).** Repo chưa có thư viện đọc file nén hay XML. Cỡ đo bằng esbuild, đã nén tên, ngày 2026-12-30:

| Cách | Thêm vào engine | Được gì, mất gì |
|---|---|---|
| **Tự đọc bằng `zlib` có sẵn của Node** (đề xuất) | khoảng 300–400 dòng (ước lượng) | Không thêm thư viện. Đặt được trần dung lượng ngay lúc bung file. Chỉ lấy chữ, không cần định dạng. Phải tự lo các dạng file lạ, nên cần bộ file mẫu từ nhiều chương trình |
| `fflate` (MIT) mở file nén, `saxes` (ISC) đọc XML | 5 965 B + 28 738 B | Thêm hai thư viện nhỏ (`saxes` kéo thêm một gói). Bớt phần đọc file nén và XML, vẫn phải tự viết phần hiểu Word và Excel |
| `mammoth` (BSD-2) cho Word, `exceljs` (MIT) cho Excel | 353 908 B + 1 075 397 B | Ít code nhất, hiểu nhiều dạng file. Kéo theo nhiều gói phụ thuộc, và làm nhiều thứ không cần tới như định dạng, ghi file |

Chọn cách đầu vì chỉ cần chữ. Nếu bộ file mẫu cho thấy tự đọc sai nhiều thì chuyển sang cách hai; phần còn lại không phải đổi, vì việc đọc file nằm sau một cổng riêng. Thêm thư viện thì phải hỏi Owner trước.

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

Hiện ở thẻ duyệt, trên bản nháp YAML:

| # | Bước cũ | Ở đâu | Bước mới | Ghi chú |
|---|---|---|---|---|
| 1 | Lập bảng phân tích ảnh hưởng | `quy-trinh.xlsx`, sheet 2, dòng 5 | `impact` (agent) | Dùng skill có sẵn |
| 2 | Trưởng nhóm duyệt | sheet 2, dòng 6 | `approve-impact` (approval) | Người mở app bấm |
| 3 | Gửi mail cho khách | sheet 2, dòng 9 | `send-mail` (người làm) | App chưa gửi mail được |

AI viết bảng, **app kiểm bảng** ở bước `check`:
- Bước mới phải có trong YAML, và mỗi bước trong YAML phải có trong bảng hoặc ghi "thêm mới".
- Câu trích của bước cũ phải có thật trong file gốc, để AI không tự nghĩ ra bước.
- **Kết luận chung** ở đầu bảng:
  - **Hợp:** mọi bước gán được.
  - **Hợp một phần:** có bước app chưa làm được. Bảng nêu từng bước đó và người dùng phải tự làm.
  - **Không hợp:** ví dụ checklist định kỳ, hướng dẫn, hoặc phần lớn là việc ngoài máy. AI nói rõ lý do và **không viết bản nháp**.
  AI đề xuất kết luận. App không cho ghi "hợp" khi trong bảng còn bước app chưa làm được.
- Phần nào của file không dòng nào nhắc tới thì hiện ở mục **"Chưa dùng tới"**. Đây là cách người dùng thấy bước bị bỏ sót; app không tự biết phần đó có quan trọng không.

### 6.4 Quy trình dài

**Nhắc sớm** khi quy trình cũ có từ 15 bước, vì 15 bước cũ thường thành 23 đến 30 bước mới; và khi có vòng lặp không biết trước số lần.

**Tách** khi có một trong các dấu hiệu: hơn 30 bước (trần của app); đổi người làm giữa chừng; phải chờ PR được gộp rồi mới làm tiếp; hoặc có phần dùng lại ở nơi khác. Chờ duyệt vài ngày **không** cần tách, vì
session chờ được.

**Nối nhau:** hiện app chưa có cách để workflow này tự gọi workflow kia. Bước `fanout` của Phase 4 chỉ dành cho một việc lặp trên nhiều đối tượng. Bản đầu làm như sau:
- Kết quả của phần trước nằm trong repo (tài liệu, code đã gộp). Phần sau bắt đầu bằng cách đọc file đó.
- Bảng đối chiếu ghi mỗi bước thuộc phần nào. Bước cuối của mỗi phần nhắc tên workflow tiếp theo.
- Mỗi lần chạy viết **một** bản nháp. Lần đầu viết phần 1 kèm danh sách các phần; muốn viết phần tiếp thì chạy lại và chọn phần đó.

### 6.5 Chỉ dẫn dài, lệnh và skill có sẵn

- Chỉ dẫn dài thì vào file prompt riêng cho từng bước, giữ gần nguyên văn. Trần đang có: 64 KB một file, 256 KB cả workflow.
- Lệnh và skill đã có trong repo thì **gọi lại, không chép**: prompt ghi `/tên-lệnh`, hoặc bước khai `skills: [tên]`. Sửa skill ở repo thì workflow dùng theo bản mới, sau khi được tin cậy lại.
- **Quét phần lệnh dựa vào** trước khi soạn: script, file mẫu, agent con, hook, câu hỏi giữa lượt, model chỉ định. Engine quét, không nhờ AI, và đưa kết quả vào bảng đối chiếu. Quét theo mẫu chữ nên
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
| 3 | Vòng "AI soát, trượt thì sửa" cần bước `review` (F07) | Nên có F07 trước khi thử với quy trình thật (task 17) |
| 4 | Lặp theo danh sách phần việc: `fanout` ở Phase 4 | Chạy workflow một lần cho mỗi phần |
| 5 | Bước duyệt chưa bật hay tắt theo kết quả bước trước, ví dụ "việc lớn thì trưởng nhóm duyệt" | Luôn bật bước duyệt |
| 6 | Bước `input` chưa nhận file hay ảnh | Để file trong repo, ghi đường dẫn |
| 7 | Lệnh cũ dựa vào hook, agent con, hỏi giữa lượt | Mới báo trước được, nhờ phần quét ở 6.5 |

## 7. Thứ tự và khối lượng

| Dùng lại | Từ đâu | Cần trước khi bắt đầu |
|---|---|---|
| Bảng loại bước, kiểm lỗi có số dòng, kiểm theo project | F05: T-05-18, 20, 21 | Có |
| Chạy thử | F05: T-05-26 | Có |
| Lưu, màn soạn, tab prompt | F05: T-05-22, 28, 30 | Chỉ phần giao diện cần |
| Session dùng được workflow của người dùng | F05: T-05-25 | Cần để chạy bản vừa lưu, tức là trước task 9 và 10 |
| Danh sách lỗi đưa về bước trước | Đang có; F07 dời sang gói riêng (T-07-03) | Nên làm sau T-07-03 để khỏi sửa hai lần |
| Bước `review` | F07 | Không |
| Đề xuất `checks.yaml` | F08 §4.3 | Không. Chưa có thì chỉ hiện lời nhắn, chưa có nút |

Xếp hàng: **lõi F05, rồi phần engine của việc này song song với giao diện F05, rồi phần giao diện của việc này.** Không chặn F07 hay F08.

**Gói mới.** `service-workflow-library` trần 1 000 dòng, sau F05 đã khoảng 700–800, nên không đặt thêm vào đó được. Đề xuất hai gói, kèm một ADR:

| Gói | Trần | Việc |
|---|---|---|
| `service-workflow-draft` | 800, ước lượng 500–650 | Luật cho bản nháp, khung "được phép", chạy thử bản nháp, giữ chữ của quy trình, quét lệnh, kiểm bảng đối chiếu |
| `adapters/office-text` (đợt 2) | 500, ước lượng 300–400 | Chuyển `.docx` và `.xlsx` thành chữ. Không biết gì về workflow, nên sau này chỗ khác dùng lại được |

Task dự kiến, mỗi task một PR:

| # | Việc | Nơi |
|---|---|---|
| 1 | Đặc tả và khai báo: hai loại bước, trường `project: required`, khối xem `workflow` ở thẻ duyệt, nguồn lỗi mới; ADR cho hai gói | `docs`, `contracts` |
| 2 | Bước `workflow.facts`, và chặn tạo session khi thiếu project | `steps`, `engine-host`, `workflow-catalog` |
| 3 | Gói `service-workflow-draft` và bước `workflow.draft`: kiểm lỗi, luật ở mục 4 | `steps`, gói mới |
| 4 | Chạy thử trong bước đó | gói mới |
| 5 | File `create-workflow.yaml` và hai prompt; giữ riêng `id` này như `chat` | `workflows/` |
| 6 | Kịch bản không giao diện: đạt ngay, sai rồi tự sửa, hết lượt | `apps/cli` |
| 7 | Khung "được phép" và khối xem bản nháp ở thẻ duyệt | `apps/ui` |
| 8 | "Mở trong ô soạn" và hộp xác nhận lúc lưu lần đầu | `apps/ui` |
| 9 | Nút "Nhờ AI soạn" ở màn Workflows, E2E bản đóng gói | `apps/ui`, `apps/desktop` |
| 10 | Thử với Claude thật trên 3 repo: bao nhiêu bản đạt ngay, tốn bao nhiêu token, prompt có dùng được không | tài liệu |
| 11 | Nhập quy trình: lệnh chọn file, giới hạn cỡ, đọc Markdown, `.txt`, `.csv`; mục lục lệnh, skill và tài liệu của repo | `contracts`, `engine-host`, `service-workflow-draft` |
| 12 | Giữ chữ theo session: bảng `session_inputs`, migration, xoá cùng session | `adapters/store`, `service-workflow-draft`, `service-audit` |
| 13 | Quét phần lệnh dựa vào: script, mẫu, agent con, hook, model; kiểm tổng 256 KB ở bản nháp | `service-workflow-draft` |
| 14 | *(đợt 2)* Gói `adapters/office-text`: mở file nén, trần 100 MB khi bung, đọc `.docx` | gói mới |
| 15 | Bảng đối chiếu, kết luận hợp hay không, và phần app kiểm bảng | `steps`, `service-workflow-draft` |
| 16 | Màn hình: chọn file, xem chữ đã chuyển, bảng đối chiếu, mục "Chưa dùng tới" | `apps/ui` |
| 17 | Thử với quy trình thật | tài liệu |
| 18 | *(đợt 2)* Đọc `.xlsx`: nhiều sheet, chọn sheet, ô gộp, nhận ra file chỉ là sơ đồ; bộ file mẫu; nối vào màn chọn file | `adapters/office-text`, `apps/ui` |

Task 11, 12 và 13 chờ task 3, vì cần gói mới. Đợt 2 (14 và 18) không phụ thuộc F05, làm được bất cứ lúc nào sau khi plan được duyệt.

Lõi `kernel` dự kiến không đổi. Task 10 nên thử sớm bằng bản nháp prompt, ngay sau task 3: nếu AI viết không đạt thì biết trước khi làm giao diện. Lần thử sớm đó chép file bằng tay, chưa cần T-05-25.

**Rủi ro**

| Rủi ro | Giảm thiểu |
|---|---|
| Workflow đúng khuôn nhưng prompt chung chung, chạy kém | Prompt của AI bắt buộc nhắc tên thư mục, lệnh kiểm tra có thật trong repo; đo ở task 10 |
| File trong repo xúi AI viết prompt xấu | AI chỉ trả chữ; khung "được phép" do engine tính; xem toàn văn prompt trước lần lưu đầu; tạo PR phải có người duyệt |
| Người dùng cần thứ workflow không làm được, ví dụ hẹn giờ | Bước 2 nói thẳng là chưa làm được, không bịa bước |
| Quy trình bị đọc thiếu, nhất là sơ đồ vẽ trong Excel | Xem lại chữ đã chuyển, mục "Chưa dùng tới", và lời báo khi file có hình |
| Quy trình chứa thông tin nội bộ | Nhắc trước khi gửi cho hãng AI; chữ chỉ nằm trong dữ liệu của app, xoá cùng session |
| Một nhu cầu đã có workflow sẵn | Bước 2 báo tên workflow gần giống để người dùng dừng sớm |

## 8. Cần Owner chọn

Cả hai câu **chờ Owner chọn**.

**Câu 1. Bản nháp do AI viết mà có tạo PR thì có bắt buộc có bước người duyệt trước đó không?**
- **A (đề xuất): bắt buộc.** Muốn bỏ thì người dùng tự xoá bước đó trong ô soạn, lúc đó app vẫn nhắc như hiện nay.
- B: không bắt buộc, chỉ nhắc. Hợp với người muốn máy tự làm từ đầu tới PR, nhưng người mới dễ bấm qua lời nhắc.

**Câu 2. Sửa workflow có sẵn bằng lời: làm khi nào?**
- **A (đề xuất): ngay sau bản đầu.** Có bản dùng được sớm hơn, và biết AI viết tốt tới đâu trước khi cho nó sửa bản người dùng đang dùng.
- B: làm luôn trong bản đầu, thêm 2 đến 3 task và phải chờ màn so sánh của F05.
