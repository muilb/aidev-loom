# Nhờ chat tạo backlog: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `cd4cc592`, cộng bản phân tích AI tạo workflow (#849). Chưa thử với Claude thật.

## Tóm tắt

- **Trả lời câu hỏi:** hôm nay chưa được. Chat trả lời được danh sách việc bằng chữ, nhưng người dùng phải tự chép từng thẻ sang Bảng việc. Làm thêm thì được. Theo cách đề xuất ở mục 2.1 thì không phải sửa lõi.
- **Người dùng thấy gì:** đang chat trong một project, bấm **"Soạn thẻ"**. AI trả về các **thẻ nháp**. Người dùng xem trọn từng thẻ, sửa hay bỏ bớt, bảo AI sửa tiếp bằng lời, rồi bấm **"Đưa vào Backlog"**.
- **An toàn:** AI chỉ viết chữ. Chỉ nút bấm của người dùng mới tạo thẻ. Thẻ mới nằm ở Backlog, chưa máy nào chạy.
- **Đường đi:** làm ngay trong chat. Bảng việc có thêm nút "Nhờ AI soạn", mở đúng luồng này.
- **Khối lượng:** 7 task, không chờ #849 và không chờ F05. Làm sau #854.
- **Cần Owner chọn 2 câu**, ở mục 8.

## 1. Hiện trạng và ranh giới

| Đang có | Còn thiếu |
|---|---|
| Chat đọc được code của project, không ghi, không chạy lệnh (F04 R1) | Câu trả lời chỉ là chữ, app không hiểu đâu là thẻ |
| "Chạy workflow…" lấy câu trả lời cuối làm yêu cầu của session (F04 R7) | Chưa có lối tương tự sang Bảng việc |
| Form "Thêm việc" tạo **một** thẻ (F17 §5) | Chưa tạo được nhiều thẻ một lần |
| Bấm gửi lại sau khi rớt mạng không tạo thẻ trùng, trong 10 phút và khi app chưa tắt | Chưa giữ được qua lần mở lại app |

**Căn cứ chính là F17 §2:** "agent tạo hay chia thẻ" nằm **ngoài** phạm vi, và R9 ghi agent không có công cụ hay đường nào để tạo, nhận hoặc chuyển thẻ. Việc này giữ nguyên hai luật đó, và cùng tinh thần với INV-10:
- Khối thẻ trong câu trả lời chỉ là chữ để hiện. Không có công cụ nào cho agent.
- Lệnh tạo thẻ chỉ gọi được từ màn hình, do người bấm, và gửi đúng nội dung đang hiện.

**Đặc tả phải sửa**, một PR vào `main`:

| Chỗ | Sửa gì |
|---|---|
| F17 §2 | Phần Ngoài đang ghi "agent tạo hay chia thẻ". Giữ câu đó, thêm: "agent **soạn thẻ nháp** cho người dùng xem và tự tạo thì nằm trong phạm vi" |
| F17 | Thêm luật cho thẻ nháp: nội dung, giới hạn, tạo nhiều thẻ, tạo dở; kèm tiêu chí chấp nhận |
| F04 | Thêm nút "Soạn thẻ" và khối thẻ nháp trong hội thoại |
| INV-10 | Không đổi chữ |

## 2. Chọn đường nào

| | (a) Ngay trong chat | (b) Workflow có sẵn như #849 | (c) Nút ở Bảng việc, gọi AI riêng |
|---|---|---|---|
| Đúng với câu hỏi "mở chat rồi nhờ" | Có | Phải rời chat sang màn session | Không |
| Hỏi qua lại nhiều vòng, "tách thẻ 3 ra" | Có sẵn | Chỉ hỏi một lần, sửa tối đa 3 lần | Phải làm mới |
| Giới hạn token, lịch sử, dừng, đổi model | Có sẵn | Có sẵn | Phải làm mới |
| App tự bắt AI sửa khi thẻ sai khuôn | Người dùng bấm "Nhờ AI sửa lỗi" | Tự động | Phải làm mới |
| Phải chờ #849 | Không | Gần như có: khối xem ở thẻ duyệt, gói mới | Không |
| Ước lượng | 7 task | 9–10 task, sau #849 | trên 10 task |

**Đề xuất (a), kèm một nút ở Bảng việc làm lối vào.** Nút đó mở chat mới của project, bật sẵn "Soạn thẻ" và để người dùng gõ điều mình cần.

Chỗ yếu của (a): chat không ép được AI trả đúng khuôn, khác với bước `agent` thường. Bù lại app kiểm từng thẻ, thẻ nào sai thì nói rõ sai gì. Task 5 đo tỷ lệ đúng khuôn trước khi làm phần còn lại của giao diện.

**Cách chạy**
1. Người dùng gõ như thường rồi bấm "Soạn thẻ" thay cho "Gửi". Ô nhập trống thì hiểu là "từ những gì vừa nói".
2. Tin gửi đi gồm câu người dùng gõ, rồi tới phần kèm: khuôn trả lời và danh sách có thật (mục 3). Hội thoại hiện câu người dùng gõ và nhãn "Soạn thẻ", bấm vào nhãn thì xem được phần kèm (cách làm ở 2.1).
3. AI trả lời, trong đó có một khối thẻ nháp. App đọc khối này và hiện "8 thẻ nháp · [Xem và tạo]".
4. Bảo sửa bằng lời thì AI trả lại **cả danh sách** mới. Chỉ khối mới nhất tạo được thẻ, các khối cũ vẫn xem được.

Các lượt chat thường không kèm khuôn, nên không tốn thêm token.

### 2.1 Gửi kèm khuôn bằng cách nào

Hiện lệnh gửi tin chỉ nhận **một** đoạn chữ. Đoạn đó vừa được đưa cho AI, vừa là chữ hiện trong lịch sử. Muốn hai bên khác nhau thì phải chọn một trong hai cách:

| | (1) Phần kèm nằm trong tin, giao diện gập lại | (2) Lõi giữ riêng hai phần |
|---|---|---|
| Cách làm | Giao diện ghép câu người dùng và phần kèm thành một tin, có dấu ngăn cố định. Lúc hiện thì gập phần kèm sau nhãn | Lệnh gửi tin có thêm cờ. Lõi nhớ cờ tới lúc chạy lượt, bước `agent` ghép phần kèm lấy từ một cổng mới |
| Sửa lõi `kernel` | **Không** | **Có**, mức 2: Owner duyệt plan và PR |
| Lịch sử | Lưu đúng nguyên văn đã gửi cho AI | Chỉ lưu câu người gõ, phải ghi thêm phần kèm ở chỗ khác |
| Bất tiện | Phần kèm ăn vào trần 20 000 ký tự của một tin. Bản xuất, hay app bản cũ, hiện cả phần kèm | Không ăn vào trần |
| Khối lượng | 7 task | 8 task |

**Đề xuất (1).** Không đụng lõi, và lịch sử không giấu gì. Phần kèm tối đa 8 000 ký tự, người dùng còn 12 000; ô nhập báo số ký tự còn lại. Câu người dùng luôn đứng trước, nên tiêu đề chat, tìm kiếm và phần trích khi
mở phiên mới vẫn lấy đúng câu đó. Task 5 cho thấy 8 000 không đủ thì mới chuyển sang (2).

### 2.2 Dùng chung với #849


| Phần | Cách dùng chung |
|---|---|
| Đọc Word, Excel (`adapters/office-text`), giữ chữ theo session (`session_inputs`) | Bản đầu **không có**. Người dùng dán chữ (tối đa 20 000 ký tự một tin) hoặc dùng `@` cho file chữ trong project. #849 làm xong thì thêm nút chọn file vào chat, khoảng 1 task |
| Bảng đối chiếu "bước cũ → bước mới" | Không dùng. Ở đây mỗi thẻ có dòng "Từ đâu" là đủ |
| Hiện ký tự ẩn thành dạng thấy được | Dùng phần đã có của màn nhận (F17 R10b) |

Hai việc bổ sung nhau: #849 tạo **cách làm**, việc này tạo **danh sách việc**. Không việc nào phải chờ việc kia.

## 3. Một thẻ nháp gồm gì

| Mục | AI điền | Luật |
|---|---|---|
| Tiêu đề | Có | 1–200 ký tự |
| Yêu cầu | Có | Tự đủ nghĩa: agent làm thẻ **không** thấy cuộc chat này |
| Điều kiện xong | Có, ít nhất 1 | Tối đa 50 dòng, mỗi dòng 1 000 ký tự |
| Cỡ | S hoặc M, kèm một câu lý do | App tính ra trần token để người dùng thấy: S 500 000, M 2 000 000. Việc cỡ L thì AI phải chia nhỏ |
| Workflow | Chọn trong danh sách có thật của project | Tên không có thật → thẻ báo lỗi. Không chắc thì `implement` |
| Thứ tự | Theo thứ tự trong khối | Tạo từ trên xuống, xếp vào **cuối** Backlog |
| Phụ thuộc | "Làm sau thẻ 2, 3" và lý do | Xem dưới |
| Từ đâu | File trong repo, hoặc câu người dùng đã nói | Chỉ hiện để đối chiếu, không lưu vào thẻ |
| Người phụ trách, sprint | **Không** | AI không giao việc cho người. Người dùng chọn sau |

**Yêu cầu và điều kiện xong cộng lại tối đa 20 000 ký tự**, đúng trần F17 R5. App đo bằng đúng hàm đang dùng cho thẻ, vượt thì thẻ báo lỗi, không tự cắt.

**Thẻ phụ thuộc nhau.** Thẻ hiện không có ô "phụ thuộc", và máy lấy thẻ theo thứ tự trong cột. Có một bẫy: thẻ 1 xong mới chỉ là **có PR**, chưa chắc đã gộp. Máy lấy tiếp thẻ 2 thì code vẫn chưa có phần của thẻ 1.
- Bản đầu: màn xem trước nhắc rõ thẻ nào phải chờ thẻ nào, và ghi thêm một dòng "Làm sau: <tiêu đề>. Nếu chưa thấy phần đó trong code thì dừng và báo." vào yêu cầu. Người dùng thấy dòng này và xoá được.
- Máy **chưa tự chặn**. Người phụ trách đừng nhận thẻ 2 trước khi PR của thẻ 1 được gộp.
- Muốn máy tự chặn thì phải thêm trường vào giao thức trạm và một migration ở trạm: câu 2, mục 8.

**Chia việc lớn.** AI được dặn: mỗi thẻ ra một PR chạy được riêng; cắt theo phần người dùng thấy được, không cắt theo tầng kỹ thuật; thẻ nào không viết nổi điều kiện xong kiểm được thì hỏi lại. **Tối đa 20 thẻ một lần.**
Việc lớn hơn thì AI trả 20 thẻ đầu và nêu phần còn lại bằng chữ.

**Tránh trùng**
- Phần kèm có số và tiêu đề các thẻ chưa xong, thẻ mới nhất trước, lấy cho tới khi hết chỗ (khoảng 80 đến 100 thẻ). Còn thẻ chưa đưa vào thì nói rõ với AI là danh sách bị thiếu.
- App tự so tiêu đề (bỏ hoa thường, dấu câu, khoảng trắng) với **mọi** thẻ trên bảng, kể cả thẻ đã xong. Trùng thì thẻ nháp mang nhãn "Giống WS-12" và mặc định bỏ chọn.
- Trùng ý mà khác chữ thì app không biết chắc. Người dùng là người quyết.

**Dữ liệu người khác viết.** Tiêu đề thẻ và nội dung repo được đưa vào trong khung dữ liệu, như các bước hiện nay. Một file trong repo vẫn có thể xúi AI viết thẻ xấu, nên phải có mục 4.

## 4. Xem trước khi tạo

```
┌ 8 thẻ nháp cho web-shop ─────────────────────────────────── 7 chọn · 1 bỏ ┐
│ [x] 1  Xuất đơn hàng ra CSV                       Cỡ S · tới 500 000 token │
│ [x] 2  Lọc CSV theo ngày          Làm sau thẻ 1   Cỡ S · tới 500 000 token │
│ [ ] 3  Đổi màu nút                Giống WS-07     Cỡ S                     │
│ [x] 4  Nhập đơn từ Excel          ⚠ thiếu điều kiện xong                   │
├────────────────────────────────────────────────────────────────────────────┤
│ Thẻ 1 · Yêu cầu, Điều kiện xong, Workflow: hiện trọn vẹn, sửa được         │
├────────────────────────────────────────────────────────────────────────────┤
│ [Nhờ AI sửa lỗi]                                [Đưa 7 thẻ vào Backlog]    │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Hiện trọn vẹn** từng thẻ: chữ thuần, không cắt bớt. Ký tự không nhìn thấy hiện thành dấu có mã, thẻ có ký tự đó mặc định bỏ chọn, như F17 R10b. Chữ giống khoá bí mật được che ngay ở đây, đúng như lúc gửi lên trạm.
- Phải mở xem từng thẻ hay không: **không bắt buộc** ở bước này, vì thẻ chưa chạy. App ghi "đã xem 3/7" để nhắc.
- **Thẻ có lỗi** thì nút tạo khoá cho tới khi sửa hoặc bỏ chọn thẻ đó.
- Sửa tay thì chỉ sửa ở màn này, không quay lại hội thoại. Đóng màn khi đang sửa dở thì app hỏi trước.
- Tạo xong, thẻ **đi đúng đường của mọi thẻ**: chọn người phụ trách, đưa vào sprint, rồi người phụ trách đọc trọn nội dung và bấm nhận trên máy mình (F17 R9–R11). Không có lối tắt "tạo và chạy luôn".
- Thẻ do AI soạn không mang nhãn riêng trên bảng. Người bấm tạo là người viết, và chịu trách nhiệm nội dung.

**Tạo nhiều thẻ, đứt mạng giữa chừng**

- Màn hình gọi **một lệnh mới** của app. Engine gửi lần lượt từng thẻ lên trạm bằng lệnh tạo thẻ đang có, nên **trạm không phải đổi**, trạm bản cũ vẫn dùng được.
- Mỗi thẻ nháp có một mã gửi **cố định**. Trạm chỉ nhận mã dạng ULID (26 ký tự), nên app băm session, lượt và số thứ tự rồi viết kết quả đúng dạng đó. Trạm nhớ mã đã nhận trong 30 ngày và trả lại kết quả cũ. Nhờ
  vậy bấm lại, mất câu trả lời hay mở lại app **trên cùng máy** đều không tạo thẻ trùng.
- **Trạm nhớ mã theo từng máy.** Cùng mã mà gửi từ máy khác thì trạm coi là lệnh mới và **tạo thẻ trùng**. Chat chỉ nằm trên một máy, nên việc này chỉ xảy ra khi chép dữ liệu app sang máy khác, hoặc khi máy rời trạm rồi
  vào lại. Cách xử:
  - Thẻ nào đã có ghi nhận "Đã tạo" trong lịch sử chat thì không gửi lại nữa. Ghi nhận này đi theo dữ liệu app.
  - Ngay trước khi gửi, app tải bảng mới nhất và so tiêu đề một lần nữa. Đã có thẻ cùng tiêu đề thì dừng và hỏi, không tự tạo.
  - Còn sót một trường hợp: mất câu trả lời, đổi máy, và thẻ trên bảng đã bị đổi tên. Rất hiếm, người dùng huỷ thẻ thừa.
- Đứt ở thẻ 4 thì dừng ngay, không bỏ qua để làm thẻ 5, để giữ thứ tự. Màn hình ghi "Đã tạo 3/7", ba thẻ đầu có số việc; nút đổi thành "Tạo tiếp 4 thẻ". Không tự xoá thẻ đã tạo.
- Engine ghi vào lịch sử session thẻ nháp nào đã thành thẻ nào, nên mở lại chat vẫn thấy "Đã tạo WS-21". Dùng bảng event đang có, không cần migration. Thẻ nháp đã tạo thì khoá, muốn sửa thì sửa trên bảng.
- **Trần 5 000 thẻ mỗi project** của trạm: kiểm chỗ còn lại trước khi gửi, thiếu thì báo và không tạo thẻ nào. Người khác vừa thêm làm đầy giữa chừng thì xử như đứt mạng, kèm đúng lý do.

## 5. Ai dùng được

| Trường hợp | Xử lý |
|---|---|
| Chat không có project | Không có nút "Soạn thẻ". Thẻ luôn thuộc một project |
| Chưa nối trạm, hoặc project chưa ghép | **Vẫn soạn và xem được.** Nút tạo khoá, ghi lý do và dẫn tới Settings › Trạm hoặc trang project. Nối xong quay lại chat này tạo tiếp |
| Đang mất mạng tới trạm | Như trên, giữ nguyên thẻ nháp. Không xếp hàng tạo ngầm |
| Khoá máy đã bị thu hồi, không còn là thành viên | Không tạo được. Trạm là bên quyết, không chỉ ẩn nút |
| Trạm khác phiên bản | Chỉ xem, như F17 R33 |

**Chỉ một máy, một người:** dùng được khi cài trạm trên chính máy đó. Soạn, tạo, nhận và chạy thẻ đều được. **Nhưng thẻ sẽ dừng ở "Chờ review"**, vì F17 R21 đòi người khác xác nhận xong. Đây là luật đang có của bảng, không phải do việc này.
Chưa có trạm mà vẫn muốn mang danh sách đi thì có nút "Chép" (chữ Markdown).

## 6. Thứ tự và khối lượng

| # | Việc | Nơi | Cỡ |
|---|---|---|---|
| 1 | Đặc tả F17, F04 và khai báo: khuôn thẻ nháp, lệnh tạo nhiều thẻ, event "đã tạo", dấu ngăn phần kèm | `docs`, `contracts` | M |
| 2 | Đọc khối thẻ nháp từ câu trả lời và kiểm từng thẻ; hàm thuần, engine và giao diện dùng chung | `contracts` | S |
| 3 | Ghép tin "Soạn thẻ": khuôn, workflow có thật, thẻ đang mở, giới hạn 8 000 ký tự; hàm thuần, giao diện gọi | `contracts` | S |
| 4 | Engine: lệnh tạo nhiều thẻ, mã gửi cố định dạng ULID, so tiêu đề ngay trước khi gửi, dừng giữa chừng, ghi event | `service-board` | M |
| 5 | Thử với Claude và Codex thật trên 3 repo: bao nhiêu lần đúng khuôn, tốn bao nhiêu token, thẻ có dùng được không | tài liệu | S |
| 6 | Giao diện: nút "Soạn thẻ", gập phần kèm, khối thẻ trong hội thoại, màn xem trước, "Nhờ AI sửa lỗi" | `apps/ui` | M |
| 7 | Giao diện: tạo, tạo tiếp phần dở, nút "Nhờ AI soạn" ở Bảng việc, "Chép"; E2E bản đóng gói | `apps/ui`, `apps/desktop` | M |

- **Phụ thuộc:** 1 → 2 → 3 → 5 → 6 → 7; task 4 làm song song với 3 và phải xong trước 7. Tất cả dựa trên F17 đã gộp, không dựa trên F05, F07, F08 hay #849.
- **Xếp hàng:** sau vòng review và sửa trên PR (#854). Task 5 làm ngay sau 3: AI trả sai khuôn nhiều thì chuyển sang đường (b) trước khi làm giao diện.
- **Không migration, không gói mới.** Lõi `kernel` không đổi khi theo cách (1) ở mục 2.1. Theo cách (2) thì lõi đổi, thêm một task mức 2, thành 8 task. `service-board` đang 1 262/1 600 dòng, task 4 thêm khoảng 100–150 (ước lượng).
- Trần chat đang là 300 000 token và 40 lượt. Cần đo ở task 5 xem đủ không; bản đầu không đổi trần.

## 7. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Thẻ nghe hay nhưng thiếu bối cảnh, agent làm sai | Dặn AI viết yêu cầu tự đủ nghĩa; mục "Từ đâu"; người phụ trách đọc lại khi nhận |
| Tạo hàng loạt làm rác bảng của cả nhóm | Tối đa 20 thẻ một lần, chỉ vào Backlog, báo trùng |
| File trong repo xúi AI viết thẻ xấu | Xem trọn nội dung hai lần (lúc tạo và lúc nhận), hiện ký tự ẩn, AI không có đường tạo thẻ |
| Thẻ sau chạy khi thẻ trước chưa gộp | Nhắc ở màn xem trước và trong yêu cầu; câu 2, mục 8 |
| Câu trả lời bị cắt giữa chừng (hết token, bấm Dừng) | Khối chưa đóng thì không đọc, báo "chưa viết xong", không tạo nửa danh sách |

## 8. Cần Owner chọn

**Câu 1. Làm theo đường nào?**
- **A (đề xuất): ngay trong chat**, có thêm nút ở Bảng việc mở đúng luồng này. 7 task, làm được ngay sau #854.
- B: workflow có sẵn, chung khung với #849. AI trả đúng khuôn chắc hơn, nhưng phải chờ #849 được duyệt và làm xong, và ít nói qua lại hơn.

**Câu 2. Máy có tự chặn thẻ sau khi thẻ trước chưa gộp không?**
- **A (đề xuất): bản đầu chỉ nhắc.** Không đụng tới trạm.
- B: làm luôn. Thẻ có ô "Làm sau", máy không tự lấy khi thẻ trước chưa "Xong". Thêm khoảng 3 task, đổi giao thức nên app và trạm phải cập nhật cùng lúc. App chưa tự biết PR đã gộp, nên vẫn dựa vào việc có người bấm "Xác nhận xong".
