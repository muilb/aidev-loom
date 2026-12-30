# Lập sprint cho người quản lý dự án: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `cd4cc592`. Đọc cùng [nhờ chat tạo backlog (#870)](https://github.com/muilb/aidev-loom/pull/870); phần đọc file Word và Excel lấy từ [#849](https://github.com/muilb/aidev-loom/pull/849).
"PMO" ở đây là người lập sprint, không phải một vai trò trong app.

## Tóm tắt

- **PMO thấy gì:** ở Bảng việc bấm **"Lập sprint"**. Chọn thẻ từ Backlog, gán người cho nhiều thẻ một lần, thấy ngay thẻ nào còn thiếu gì và mỗi người đang có bao nhiêu việc. Xong thì bấm một nút đưa cả nhóm sang "Sẵn sàng".
- **Danh sách việc từ đâu cũng được:** nhờ AI soạn (#870), lấy từ file, hoặc đã có trong Backlog. Cả ba đều về Backlog trước, rồi đi chung một màn lập sprint.
- **File Excel dùng được ngay ở bản đầu** bằng cách chép ô rồi dán vào app, hoặc lưu thành CSV. Không phải đợi phần đọc `.xlsx` của #849.
- **Màn lập sprint chạy được không cần AI.** AI gợi ý nhóm và thứ tự là phần thêm, làm sau cùng.
- **Không đổi trạm.** Bản kế hoạch đang soạn nằm ở engine trên máy PMO, người khác chưa thấy. App thêm một migration nhỏ để giữ bản đó.
- **Khối lượng:** 9 task, cộng 7 task của #870. Màn lập sprint (4 task) làm trước được, không chờ #870 hay #849.
- **Cần Owner chọn 4 câu**, ở mục 9.

## 1. Bức tranh chung với #870

```
 Chưa có danh sách ─ nhờ AI trong chat (#870) ─┐
 Có file hoặc bảng ─ đổi từng dòng (mục 2) ────┼─► Thẻ nháp ─► Backlog ─► Lập sprint ─► Sẵn sàng ─► Người phụ trách tự nhận
 Đã có trong Backlog ──────────────────────────┴────────────────►┘          (mục 3)                      (như hiện nay)
```

| Phần | Ở tài liệu nào |
|---|---|
| Màn "Thẻ nháp": xem trọn, sửa, bỏ bớt, báo trùng, đưa nhiều thẻ vào Backlog, đứt mạng thì tạo tiếp | #870, mục 4. Dùng chung cho cả chat và file |
| Đổi file thành thẻ nháp | Tài liệu này, mục 2 |
| Chọn thẻ, gán người, đưa cả nhóm sang "Sẵn sàng" | Tài liệu này, mục 3 |
| Nhận và chạy việc | Không đổi (F17 R10–R13) |

**Ranh giới giữ nguyên (INV-10, F17 §2 và R9).** AI chỉ viết chữ đề xuất. Mọi thay đổi trên bảng là do người bấm từ màn hình. PMO đưa thẻ sang "Sẵn sàng" chưa làm máy nào chạy: **từng người phụ trách vẫn phải đọc và bấm nhận trên máy mình.**

## 2. Danh sách nằm ở file

App đổi từng dòng thành một thẻ nháp, **không qua AI**, nên chữ giữ đúng như người viết.

### 2.1 Đưa vào bằng cách nào

| Đầu vào | Bản đầu | Ghi chú |
|---|---|---|
| Chép ô từ Excel rồi dán | Có | Excel đưa ra dạng chữ có cột. Ô nhiều dòng vẫn giữ được |
| CSV | Có | Tự nhận dấu phẩy, chấm phẩy, tab. Đọc được UTF-8 và Shift-JIS, vì Excel tiếng Nhật hay lưu CSV kiểu này. Đọc ra chữ lỗi thì cho chọn lại cách đọc |
| Markdown | Có | Bảng: mỗi dòng một thẻ. Danh sách: mỗi mục cấp một là một thẻ, mục con thành phần yêu cầu |
| Word | Dán bảng thì được; dán đoạn văn thì chuyển sang chat | Văn xuôi không có dòng và cột để đổi từng dòng, phải nhờ AI như #870 |
| Mở thẳng file `.xlsx`, `.docx` | **Đợt 2** | Xem mục 5 và câu 3 |

### 2.2 Cột nào vào ô nào

App đoán theo tên cột (Việt, Nhật, Anh), PMO xem và sửa lại. Có dòng đầu tiên làm ví dụ ngay dưới mỗi cột.

| Ô của thẻ | Đổi thế nào |
|---|---|
| Tiêu đề | Bắt buộc. Quá 200 ký tự thì báo lỗi ở dòng đó, không tự cắt |
| Yêu cầu | Ghép được nhiều cột, mỗi phần giữ tên cột ở đầu |
| Điều kiện xong | Xuống dòng trong ô thì thành từng điều kiện. Bỏ dấu gạch đầu dòng, chữ còn lại giữ nguyên |
| Cỡ | Chỉ nhận đúng S, M, L. "3 ngày", "5 điểm" thì để trống và hiện chữ gốc bên cạnh, app không tự quy đổi |
| Người phụ trách | Khớp đúng tên một thành viên thì điền. Không khớp thì hỏi một lần cho mỗi tên lạ: "Tanaka là ai?" |
| Workflow | Khớp tên có thật, còn lại là `implement` |
| Thứ tự | Theo thứ tự dòng |

**PMO thấy đủ, không mất gì:**
- **Cột chưa dùng tới** ("Hạn", "Mã khách", "Ghi chú"…) hiện thành danh sách. Mỗi cột có nút "Thêm vào yêu cầu".
- **Dòng chưa dùng tới**: dòng trống, dòng tiêu đề nhóm, dòng thiếu tiêu đề. Ghi số dòng và lý do.
- **Dòng thiếu điều kiện xong** vẫn vào Backlog được, vì F17 cho phép. Thẻ mang nhãn "thiếu điều kiện xong" và chỉ bị chặn khi lập sprint.
- **Chữ bị đổi ở đúng một trường hợp:** chuỗi giống khoá bí mật được che trước khi gửi lên trạm. Màn thẻ nháp hiện bản đã che.

**Giới hạn:** 200 dòng một lần. Nhiều hơn thì chọn khoảng dòng. Không dùng mức 20 thẻ của #870, vì mức đó là để AI viết cho kỹ.

**Đưa lại cùng file:** mã gửi của mỗi thẻ tính từ nội dung file, số dòng và nội dung thẻ, nên bấm lại không sinh thẻ trùng. File đã sửa thì so tiêu đề với bảng như #870 và mặc định bỏ chọn dòng trùng. **Chưa** đồng bộ hai chiều với file.

## 3. Màn lập sprint

**Một màn riêng trong Bảng việc**, chiếm trọn vùng bảng như màn "Nhận các việc của tôi". Không dùng hộp thoại, vì phải nhìn vài chục thẻ và mở xem từng thẻ.

```
┌ Lập sprint · web-shop ─────────────────────────────────────────────────────────────────┐
│ Tên [Sprint 4]   Từ [05/01] tới [16/01]   Mục tiêu [Khách tự xuất được đơn hàng]        │
├─ Backlog (31) ─────────────────────────┬─ Trong sprint (9) ────────────────────────────┤
│ [ ] WS-31 Đổi logo            Cỡ S     │ 1 WS-21 Xuất CSV      Cỡ S  [Bình ▾]           │
│ [ ] WS-32 Tách màn tìm kiếm   Cỡ L ⚠   │ 2 WS-22 Lọc theo ngày Cỡ S  [Bình ▾]           │
│ …                                      │ 3 WS-24 Nhập từ Excel Cỡ M  [chưa có ▾] ⚠      │
├────────────────────────────────────────┴───────────────────────────────────────────────┤
│ An     3 thẻ (1 M, 2 S) · đang làm dở 1 · tối đa 3 000 000 token                       │
│ Bình   5 thẻ (5 S)      · đang làm dở 0 · tối đa 2 500 000 token                       │
│ Còn thiếu: WS-24 chưa có người phụ trách                       [Đưa 9 thẻ sang Sẵn sàng] │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- Chọn nhiều thẻ rồi gán người, đặt cỡ **một lần**. Thứ tự đổi bằng kéo thả hoặc bàn phím.
- **Phần còn thiếu do app tính**, bằng đúng một hàm (`readyGaps` của F17 R5) dùng chung cho thẻ trên bảng, màn này, thẻ nháp của #870 và lúc engine gửi: yêu cầu, điều kiện xong, người phụ trách, cỡ, quá dài. Bấm vào thì mở thẻ để điền.
- **Khối lượng chỉ là số đếm** của sprint này: số thẻ theo cỡ, thẻ dở mang sang, trần token cộng lại. Không quy ra ngày công, không vẽ biểu đồ, không xếp hạng. F17 §2 đang loại điểm số và biểu đồ, việc này không đổi.
- App nhắc khi sprint chỉ có một thành viên, vì "Chờ review" cần người khác xác nhận (R21).

### 3.1 Bản kế hoạch nằm ở đâu

| | (1) Nháp trên máy PMO (đề xuất) | (2) Thêm trạng thái "Dự kiến" chung |
|---|---|---|
| Người khác thấy khi đang soạn | Không | Có |
| Đổi trạm và giao thức | Không | Có: thêm cột, luật chuyển, migration ở trạm; app và trạm cập nhật cùng lúc |
| Hai người cùng lập | Ai bấm trước được trước. Bản của người kia báo thẻ nào đã được đưa đi | Nhìn thấy nhau |
| Thêm khối lượng | 0 | khoảng 3–4 task |

Bản nháp chỉ giữ **lựa chọn của kế hoạch**: thẻ nào, thứ tự, người, cỡ, tên và ngày sprint. Sửa yêu cầu hay điều kiện xong thì lưu thẳng vào thẻ ở Backlog, để cả nhóm thấy ngay. Bản nháp do **engine giữ trong DB của app** (một bảng mới, một migration), nên đóng màn hay tắt app, mở lại vẫn còn và gửi tiếp được. Muốn bàn trước với nhóm thì có nút "Chép" ra Markdown.

### 3.2 Đang có sprint mở

Mỗi project chỉ có một sprint mở (R8), nên vẫn soạn trước được sprint sau trong lúc sprint này chạy. Lúc bấm đưa đi, PMO chọn:
- **Đóng sprint cũ và mở sprint mới**: dùng hộp đóng sprint đang có. Thẻ dở mang sang được cộng vào khối lượng ngay từ lúc soạn.
- **Thêm vào sprint đang mở**: dùng khi bổ sung giữa chừng.

### 3.3 Đưa cả nhóm đi

Một lần bấm, một lệnh của app. Engine gửi lần lượt: mở sprint nếu chưa có, rồi với từng thẻ thì ghi người và cỡ (lệnh 1), chuyển sang "Sẵn sàng" (lệnh 2). Gửi theo thứ tự đã xếp nên cột "Sẵn sàng" đúng thứ tự đó.

**Mã gửi cố định, như #870.** Lúc bấm, engine sinh một mã cho **mỗi lệnh** (mở sprint, và hai lệnh của từng thẻ) rồi lưu cùng bản nháp **trước khi gửi lệnh đầu tiên**. Gửi lại luôn dùng đúng mã cũ, kể cả sau khi tắt mở app. Trạm nhớ mã đã nhận trong
30 ngày và trả lại kết quả cũ, nên không có sprint mở hai lần hay thẻ bị chuyển hai lần. PMO sửa bản nháp của thẻ chưa đi thì thẻ đó nhận mã mới, vì nội dung lệnh đã khác.

| Chuyện gì xảy ra | Xử lý |
|---|---|
| Có người sửa thẻ trong lúc PMO soạn | Dòng đó hiện "vừa đổi", PMO xem lại. Thẻ đã rời Backlog hoặc bị huỷ thì ra khỏi kế hoạch và app nói rõ |
| Có người sửa đúng lúc đang gửi | Trạm từ chối riêng thẻ đó (R28). Các thẻ khác vẫn đi. Cuối cùng app liệt kê thẻ chưa đi và lý do |
| Đứt mạng giữa chừng | Dừng ngay, ghi "Đã đưa 5/9". Nối lại, bấm "Đưa tiếp 4 thẻ": gửi lại đúng mã cũ, lệnh nào trạm đã làm thì trả kết quả cũ |
| Đứt giữa hai lệnh của **cùng một thẻ** | Thẻ còn ở Backlog nhưng đã có người phụ trách và cỡ mới, ai cũng thấy. Chưa máy nào chạy vì thẻ chưa "Sẵn sàng". Dòng đó ở màn lập sprint ghi "Đã giao cho Bình, chưa sang Sẵn sàng"; bấm "Đưa tiếp" thì chỉ còn lệnh chuyển. PMO bỏ thẻ ra khỏi kế hoạch thì app hỏi có trả lại người phụ trách cũ không |
| Còn thẻ thiếu mục | Khoá nút. PMO điền nốt hoặc bỏ thẻ đó ra |

**Một điều phải nói trước khi bấm:** theo bảng R9, thẻ đã "Sẵn sàng" **không kéo lẻ về Backlog được**, chỉ huỷ hoặc đợi lúc đóng sprint. Hộp xác nhận ghi rõ câu này.

**Không gói cả nhóm vào một lệnh của trạm** ở bản đầu. Làm vậy thì hoặc đi hết hoặc không thẻ nào đi, nhưng phải đổi giao thức; mà đi được một nửa cũng không hại, vì chưa máy nào chạy khi chưa có người nhận.

### 3.4 AI gợi ý (đợt sau)

Nút "Nhờ AI gợi ý" mở chat của #870 với danh sách thẻ Backlog kèm theo. AI trả một khối gồm: mục tiêu sprint, nhóm thẻ, thứ tự kèm lý do, thẻ nào phải sau thẻ nào, thẻ nào nên tách.
- App chỉ nhận số thẻ có thật và đang ở Backlog. Kết quả đổ vào **bản nháp** ở 3.1; PMO xem, sửa rồi mới bấm.
- Thẻ nên tách thì AI **chỉ nói bằng chữ** nên tách thế nào. App không tự tách, không tự tạo thẻ. PMO muốn tách thì tự tạo thẻ mới, hoặc nhờ chat soạn thẻ nháp như #870 rồi tự bấm tạo.
- Điều kiện xong còn thiếu thì AI viết đề xuất cho từng thẻ, hiện cạnh chữ cũ, PMO bấm nhận từng thẻ.
- AI **không** đề xuất người làm (mục 4).
- Phần kèm tối đa 8 000 ký tự như #870, nên gửi số việc, tiêu đề, cỡ của khoảng 80 đến 100 thẻ. Yêu cầu đầy đủ chỉ gửi cho thẻ PMO chọn.

## 4. Gợi ý người làm

**Đề xuất: bản đầu không có.** PMO tự chọn. App giúp phần tay chân: gán nhiều thẻ một lần, lấy tên từ cột "Người làm" của file, và hiện khối lượng từng người.

Lý do là app không có căn cứ tốt:

| Có thể dựa vào | Vấn đề |
|---|---|
| Ai từng làm thẻ gần giống | Trạm chỉ có tiêu đề và yêu cầu, không biết thẻ đụng phần code nào. Người làm nhiều sẽ bị giao thêm mãi |
| Lịch sử git | Tên và email trong git không khớp với thành viên trạm. Phải lấy thêm dữ liệu về từng người |
| Thời gian làm, số lần bị trả lại, token đã dùng | Đây chính là chấm điểm người. **Không dùng**, ở bản nào cũng vậy |
| Ai đang ít việc | Dùng được, và đã thấy ngay ở phần khối lượng |

Sau này muốn có thì hướng đúng là để **từng người tự ghi** phần mình muốn nhận, ví dụ "màn hình", "báo cáo", rồi app so với thẻ. Khi đó dữ liệu do chính họ viết và sửa được.

## 5. Đọc file Word và Excel

Phần đọc thẳng `.docx`, `.xlsx` đang ở đợt 2 của #849 (task 14 và 18). Tài liệu này **không đổi** xếp hàng đó.

| | Giữ như đang xếp (đề xuất) | Kéo lên sớm |
|---|---|---|
| Excel | Chép ô rồi dán, hoặc lưu CSV | Chọn file, chọn sheet |
| Được | Không chờ gì, không thêm gói | Đỡ một thao tác; ô gộp và nhiều sheet xử lý tốt hơn |
| Giá | Phải mở Excel để chép | Làm sớm 2 task của #849 cộng 1 task nối vào màn này. Hai task đó dùng lại được cho #849 nên không mất công, chỉ đổi thứ tự |

## 6. Ai được lập sprint

Hiện nay **mọi thành viên** đều sửa Backlog, mở và đóng sprint được. Đề xuất giữ như vậy ở bản đầu. **Owner chưa nói gì về điểm này**, nên đưa vào câu 4.
- Bảng đã ghi ai làm gì, lúc nào, không sửa được (R34). Lập nhầm thì biết ai để hỏi.
- **Thêm quyền sau này:** người giữ trạm đặt vai trò cho thành viên bằng dòng lệnh; **trạm** kiểm ở các lệnh mở, đóng sprint và chuyển sang "Sẵn sàng", app chỉ ẩn nút. Khoảng 3 task: migration ở trạm, kiểm quyền và đổi giao thức, giao diện. Màn lập sprint không phải làm lại.

**Điều PMO cần có trên máy:** app, khoá nối trạm, và **bản clone của repo**, vì app chỉ ghép bảng việc với project đã đăng ký trên máy. Không cần đăng nhập Claude hay Codex nếu không dùng phần AI, và máy PMO không tự chạy việc nào khi PMO không nhận thẻ. PMO không có quyền đọc repo thì **chưa dùng được**: mở bảng không cần repo là việc riêng, chưa tính ở đây.

## 7. Thứ tự và khối lượng

| # | Việc | Nơi | Cỡ | Chờ |
|---|---|---|---|---|
| 1 | Đặc tả F17 và khai báo: bản kế hoạch, lệnh đưa cả nhóm, bảng giữ nháp và migration, tiêu chí chấp nhận; ADR gói mới | `docs`, `contracts`, `adapters/store` | M | — |
| 2 | Engine: giữ bản nháp và mã gửi; **phần gửi theo loạt** (mã cố định, dừng, đi tiếp, báo từng mục) mà #870 dùng lại; đưa cả nhóm sang "Sẵn sàng" | gói mới | M | 1 |
| 3 | Màn lập sprint: chọn thẻ, gán nhiều thẻ, còn thiếu gì, khối lượng | `apps/ui` | M | 1 |
| 4 | Mở lại bản nháp, thẻ đổi giữa chừng, đóng và mở sprint, gửi và gửi tiếp; E2E | `apps/ui`, `apps/desktop` | M | 2, 3 |
| 5 | Đọc chữ dán, CSV, Markdown thành bảng; ghép cột thành thẻ nháp; hàm thuần, bộ file mẫu tiếng Việt và Nhật | `contracts` | M | #870 task 1, 2 |
| 6 | Màn ghép cột, "chưa dùng tới", hỏi tên lạ; nối vào màn thẻ nháp | `apps/ui` | M | 5, #870 task 4, 6, 7 |
| 7 | Tin "Gợi ý sprint" và đọc khối trả lời | `contracts` | S | #870 task 3 |
| 8 | Đổ gợi ý vào bản kế hoạch, điều kiện xong đề xuất | `apps/ui` | M | 4, 7 |
| 9 | Thử với Claude và Codex thật trên bảng 30 thẻ, **chạy trên máy Owner** vì cần tài khoản thật | tài liệu | S | 7 |

**Xếp hàng đề xuất:** #854 → task 1–4 (lập sprint) → #870 → task 5, 6 (file) → task 7–9 (AI gợi ý). #849 đi riêng.
- Lập sprint đứng trước vì dùng được ngay với Backlog đang có, không phụ thuộc AI trả lời đúng khuôn hay không.
- File đứng sau #870 vì dùng chung màn thẻ nháp. Chỉ có 2 task là riêng của file.
- Muốn có file sớm hơn thì làm phần không AI của #870 trước (task 1, 2, 4 và màn thẻ nháp), chat để sau.

**Gói mới.** `service-board` đang 1 262/1 600 dòng. Còn phải thêm vòng review (~70), tạo nhiều thẻ của #870 (100–150) và đưa cả nhóm ở đây (~130), nên sẽ sát hoặc vượt trần. Đề xuất gói `service-board-plan`, trần 500, chứa phần gửi theo loạt dùng chung và **cả hai** lệnh hàng loạt, kèm một ADR.
Vì vậy câu "không gói mới" ở mục 6 của #870 đổi theo khi hai việc cùng được duyệt.

Một migration ở app (bản nháp và mã gửi), lấy số còn trống kế tiếp. Trạm không có migration, giao thức trạm và lõi `kernel` không đổi.

**Đặc tả phải sửa:** F17 §2 (phần Trong thêm "lập sprint" và "đổi danh sách từ file"; phần Ngoài giữ câu "agent tạo hay chia thẻ" và thêm: "agent **gợi ý bằng chữ** nên chọn, xếp hay tách thẻ nào thì nằm trong phạm vi; app không tự tách hay tạo thẻ, chỉ thao tác của người dùng mới ghi vào bảng"), F17 thêm một mục luật và tiêu chí chấp nhận, F17 §5 thêm màn. INV-10 không đổi chữ.

## 8. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| PMO tưởng bấm xong là máy chạy | Màn sau khi đưa đi ghi "Đang chờ An, Bình nhận việc", kèm số thẻ đã nhận |
| Đưa nhầm cả loạt, không kéo về được | Hộp xác nhận nói rõ; đóng sprint đưa cả nhóm về Backlog một lần được |
| Danh sách từ file viết quá ngắn, agent làm sai | Nhãn "thiếu điều kiện xong"; người phụ trách đọc trọn thẻ trước khi nhận (R10b) |
| File có thông tin nội bộ | Nhắc trước khi đưa lên trạm; chỉ cột PMO chọn mới được gửi; nội dung file gốc không lưu |
| Hiểu số token là thời gian làm | Chú thích ngay cạnh số: "giới hạn, không phải ước lượng" |

## 9. Cần Owner chọn

**Câu 1. Làm phần nào trước?**
- **A (đề xuất): màn lập sprint trước**, rồi chat soạn thẻ (#870), rồi file. Có thứ dùng được sau 4 task.
- B: chat soạn thẻ (#870) trước. Hợp khi việc khó nhất hiện nay là nghĩ ra danh sách.
- C: file trước. Hợp khi nhóm đang có sẵn danh sách ở Excel.

**Câu 2. App có gợi ý ai làm thẻ nào không?**
- **A (đề xuất): không.** PMO tự chọn, app hiện khối lượng từng người.
- B: có, dựa trên phần mỗi người tự ghi là muốn nhận. Thêm khoảng 3 task và phải đổi trạm.

**Câu 3. File Excel đưa vào thế nào ở bản đầu?**
- **A (đề xuất): chép ô rồi dán, hoặc lưu CSV.** Phần mở thẳng file vẫn ở đợt 2 của #849.
- B: mở thẳng `.xlsx`, `.docx` ngay. Kéo 2 task của #849 lên trước, thêm 1 task nối vào màn này.

**Câu 4. Ai được lập sprint?**
- **A (đề xuất): mọi thành viên**, như hiện nay. Bảng ghi lại ai đã làm.
- B: chỉ người được giao quyền. **Đây là mở rộng phạm vi:** F17 §2 đang để "phân quyền theo vai trò" ở phần Ngoài. Thêm khoảng 3 task, app và trạm phải cập nhật cùng lúc.
