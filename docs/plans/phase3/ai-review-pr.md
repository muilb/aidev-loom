# AI review một PR đang mở, và nhờ máy khác review: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `d04863e7`, cộng các PR F07 đang mở (#996 bước review chạy thật, #990 query `session.reviews`).

## Tóm tắt

- **Hôm nay chưa làm được.** Bước `review` của F07 chỉ soi phần vừa viết trong cùng session, trước khi có PR. Không có cách nào mở một session **trên code của một PR có sẵn**.
- **Phần còn thiếu chỉ là điểm bắt đầu.** Cho session bắt đầu từ một PR, thì mọi workflow chạy được trên PR đó: review, giải thích, viết thêm test. Không cần loại bước mới, không viết cứng việc review vào engine.
- **Đề xuất: làm A trước, rồi B. Để C lại** tới khi nhóm dùng thật.
  - **A:** ai cũng bấm được "Nhờ AI review" trên máy mình, kết quả nằm trong app. Không đổi trạm.
  - **B:** người bấm chọn nhận xét, xem đúng chữ rồi đăng lên PR bằng tài khoản của họ. App của người viết PR đọc lại bằng phần đã có (F10 R11).
  - **C:** thẻ có ô người review, máy của người đó tự nhận việc qua trạm.
- **"Giao cho máy khác" đã đạt được ở A cộng B:** đồng đội mở thẻ "Chờ review", bấm một nút, máy và gói AI của họ làm. C chỉ bớt lần bấm đó.
- **Cần Owner chọn 3 câu**, ở mục 7.

## 1. Đã có gì, thiếu gì

| Việc | Có sẵn | Thiếu |
|---|---|---|
| Agent đọc thay đổi, trả danh sách lỗi có khuôn | Bước `review` (F07 R1 đến R4), chọn model khác họ (`diversity`), nhiều reviewer (R5) | Đang làm, chưa gộp đủ |
| Hiện kết quả từng vòng | `session.reviews`, màn review (F07) | Như trên |
| Đọc PR từ GitHub | Trạng thái, commit cuối, góp ý (F10 R11), chỉ cho PR do máy này tạo | Đọc PR của người khác trong cùng repo |
| Đưa góp ý cho AI sửa | Chọn rồi giao (F10 R13 đến R16) | Không thiếu |
| Session trên code của PR | Tách session từ session cũ **trên máy này** (F10 R8) | Bắt đầu từ PR mà máy này không có session |
| Đăng lên GitHub | Chỉ tạo PR và sửa phần mô tả của app | Đăng góp ý. F10 §2 đang ghi là ngoài phạm vi |
| Chia việc qua trạm | Giữ thẻ, mã giữ, mất liên lạc (F17 R15, R26) | Chỉ có một người phụ trách, một lần giữ cho mỗi thẻ |

## 2. Phần chung cho cả ba phương án: session bắt đầu từ một PR

Màn Session mới và màn thẻ có thêm điểm bắt đầu **"Từ một PR"**. Đây là luật chung, workflow nào không có `git.pr` cũng dùng được.

| | Chốt lúc tạo session |
|---|---|
| Code trong worktree | Commit cuối của PR lúc bấm. PR có thêm commit sau đó thì session vẫn xem bản cũ, và màn ghi "PR đã có commit mới" |
| So với đâu | Điểm rẽ của PR khỏi branch base, nên agent chỉ thấy phần PR đổi |
| Cấu hình `.aidev/` | **Bản ở branch base, không phải bản trong PR.** Người gửi PR không đổi được workflow, prompt hay luật dùng để review chính PR đó |
| PR nào | Chỉ PR cùng repo với `origin`, kiểm như F10 R8b. PR từ bản sao (fork) đọc được qua `origin` |
| Đẩy lên đâu | Không đẩy. Workflow có `git.pr` hoặc bước ghi file thì không chọn được điểm bắt đầu này ở bản đầu |

Workflow có sẵn `review-pr` chỉ là một file yml ngắn, người dùng chép ra sửa được: một bước `review` với `threshold` và `context` (file đặc tả). Thêm tiêu chí của nhóm thì ghi `criteria_file`.
Nếu Owner chọn cách khác cho F07 (một luật chung ở bước `agent`), phần này không đổi: `review-pr` dùng bước `agent` có `output_schema`, và mục 2 vẫn đủ.

**Yêu cầu để đối chiếu:** tiêu đề và mô tả PR. PR của một thẻ thì thêm yêu cầu và điều kiện xong trên thẻ, là thứ người review cần soi nhất (F17 R21).

## 3. Ai bấm, lúc nào

| Cách | Được | Mất |
|---|---|---|
| Người viết PR tự nhờ | Biết lỗi trước khi phiền đồng đội | Cùng máy, cùng gói AI; thường trùng với bước `review` đã chạy trước khi có PR |
| **Người review tự bấm (đề xuất)** | Người đó đằng nào cũng phải xem PR; AI đọc trước, họ quyết sau | Phải có người bấm |
| Tự chạy khi PR mở | Không ai phải nhớ | Tốn token cho cả PR nháp; mỗi commit mới lại chạy; dễ thành tiếng ồn |

Mức nhận việc của F17 R12 áp thẳng vào được, nhưng chỉ có nghĩa ở phương án C: **mức 0** là hiện việc review và chờ bấm; **mức 1** là máy tự làm việc review đã nhận. Tự chạy khi PR mở chính là mức 1 cho mọi PR,
nên không làm riêng.

## 4. Giao qua trạm (chỉ phương án C)

- **Người review:** thẻ thêm ô "Nhờ review", khác người phụ trách. Trạm kiểm như R21.
- **Hai máy cùng nhận:** không xảy ra, nếu việc review cũng phải xin giữ như thẻ (R15, INV-24). Đây là **lần giữ thứ hai** trên cùng một thẻ, nên phải tách khỏi lần giữ của người viết code. Ở A và B thì hai người cùng bấm chỉ
  cho hai bản review, không hỏng gì.
- **Máy đó tắt:** như R26. Quá 30 phút thì ghi "mất liên lạc", ai cũng lấy lại được. Thẻ đứng yên ở "Chờ review", và người vẫn xác nhận xong được mà không cần chờ AI.
- **Máy nhận cần gì:** đã ghép project và có quyền đọc repo, `gh` đã đăng nhập, project và workflow đã tin cậy, agent đã đăng nhập. Thiếu thì ghi rõ lý do như R14.
- **Model khác họ với bên viết code:** nên có, không bắt buộc. Máy review không biết bên viết dùng model nào, trừ khi người viết gửi tên provider kèm lúc báo PR. Đó là một trường mới gửi ra trạm (INV-23), phải ghi vào F17 §6.
- **Nhận nội dung (INV-22):** việc review chạy AI bằng tiền của người review, nên họ phải nhận trước. Nhận gì: PR nào, workflow nào. Commit mới của PR không làm mất hiệu lực, vì review chỉ đọc.
- **AI không đổi cột của thẻ.** "Xác nhận xong" và "Cần sửa" vẫn do người bấm (R21, INV-10).

## 5. Kết quả đi đâu

| | Trong app của người bấm | Qua trạm về người viết | Góp ý trên GitHub |
|---|---|---|---|
| Người viết PR thấy | Không, trừ khi được chép cho | Có, chỉ người trong nhóm | Có, đúng chỗ họ đang xem |
| Gắn với dòng code | Có | Phải làm thêm | Có sẵn |
| Đưa cho AI sửa | Phải chép tay | Phải làm thêm đường mới | **Có sẵn** (F10 R11 đến R16) |
| Đổi luật nào | Không | Danh sách trường gửi ra trạm (INV-23, F17 R30: không gửi nội dung thay đổi) | F10 §2 |

Đăng lên GitHub là cách nối được với phần đã làm mà ít việc nhất. Luật đề xuất khi đăng:

1. **Người bấm duyệt trước.** Màn chọn hiện từng nhận xét, mặc định không chọn mức `info`; sửa được chữ; hiện đúng chữ sẽ đăng. Không có đường nào để agent hay engine tự đăng (INV-10).
2. **Đứng tên người bấm**, vì app dùng `gh` của họ. Chữ ghi rõ "AI review, … đã xem" để người đọc không hiểu nhầm.
3. **Một lần gửi, một bản review**, loại bình luận thường. App không bao giờ gửi "Approve" hay "Request changes".
4. **Dòng không nằm trong phần thay đổi** thì GitHub không nhận: đưa nhận xét đó vào phần chung, không bỏ.
5. **Không đăng hai lần.** Bản review mang một mã; mất mạng giữa chừng thì đọc lại PR để tìm mã đó trước khi gửi lại.
6. **PR có commit mới** từ lúc review thì hỏi lại trước khi đăng.
7. **Ở máy người viết**, góp ý có dấu này hiện nhãn "AI" và **không chọn sẵn**, như góp ý của bot (F10 R13).

## 6. Giới hạn phải giữ

- **Chỉ đọc.** Bước `review` chạy profile `read-only`: không ghi, không mạng (F07 R7, R8). Claude ở profile này không có công cụ chạy lệnh. Codex vẫn chạy được lệnh đọc trong sandbox chỉ đọc (02 §7.1), nên workflow `review-pr` để mặc định
  Claude đứng trước, và phần việc này phải có test riêng cho Codex.
- **Không chạy code của PR.** `review-pr` không có bước `check`. Người dùng tự thêm `check` vào bản chép thì màn tạo session phải nói rõ "sẽ chạy code của PR này trên máy bạn", như F10 R8b đang làm.
- **Chữ trong PR là dữ liệu.** Tiêu đề, mô tả và code của PR nằm trong khung dữ liệu như F10 R14; che khoá trước khi lưu và hiện (INV-12).
- **Token.** Người bấm trả bằng gói của họ. Đề xuất trần 500 000 token, bằng thẻ cỡ S. PR quá 200 000 ký tự thay đổi thì F07 R1 đã có cách cắt; màn kết quả phải ghi phần nào chưa được xem.
- **Không coi là đã duyệt.** "AI không thấy lỗi" ghi đúng như vậy, không ghi "đạt".

## 7. Ba phương án

| | A. Review trên máy mình | B. A, thêm đăng góp ý | C. B, thêm giao qua trạm |
|---|---|---|---|
| Người dùng được gì | Bấm "Nhờ AI review" ở thẻ "Chờ review" hoặc dán link PR; xem lỗi theo file và dòng; chép ra Markdown | Chọn, sửa, đăng lên PR; người viết đưa AI sửa ngay trong app | Chỉ định người review; máy họ tự làm; bảng hiện "đang review", "5 nhận xét" |
| Việc phải làm | Điểm bắt đầu từ PR (khai báo, git, lõi); workflow `review-pr`; nút ở thẻ và Session mới; chép Markdown; thử tay | Màn chọn và xem trước; gửi một lần qua `gh`; chống đăng hai lần; nhãn "AI" ở phía đọc | Ô người review, lần giữ thứ hai, báo tiến độ, tự nhận việc, màn nhận; nâng phiên bản kết nối trạm |
| Số task ước | 6 đến 7 | Thêm 4 | Thêm 9 đến 11 |
| Chờ gì | Bước `review` của F07 vào `int` | A | B, và mọi máy cùng nâng cấp app với trạm |
| Đặc tả phải đổi | F10 R1 (điểm bắt đầu), F02 (chọn PR), 02 §3.9 (commit cấu hình), F07 §2, F17 R21 (nút) | F10 §2 bỏ "đăng bình luận" khỏi phần ngoài phạm vi, thêm luật mục 5; R13 | F17 R9, R12, R13, R15, R21, §6; INV-22, INV-23; giao thức trạm |
| Rủi ro chính | Lấy nhầm cấu hình từ PR | Đăng nhầm chỗ hoặc đăng trùng | Hai lần giữ trên một thẻ làm phức tạp phần khó nhất của F17 |

Có thể làm **một phần nhỏ của C trước**: thẻ chỉ thêm ô "Nhờ review" để người đó thấy việc của mình, vẫn tự bấm. Khoảng 3 task, vẫn phải nâng phiên bản trạm.

**Nên chọn: A rồi B.** Hai bản này đã cho đủ vòng: máy B review, đăng lên PR, máy A đọc, người viết chọn, AI sửa. C chỉ đáng làm khi thấy trong thực tế người review hay quên bấm.

### Cần Owner chọn

1. **Làm tới đâu?** **(đề xuất) A rồi B**; chỉ A; hay cả ba.
2. **App có được đăng góp ý lên GitHub không**, khi người dùng đã xem đúng chữ và tự bấm, đứng tên họ? **(đề xuất) Có.** Trả lời "không" thì dừng ở A, người dùng chép tay.
3. **Khi nào?** **(đề xuất)** sau khi bước `review` của F07 chạy được, trước các phần còn lại của F07 mà Owner đang cân nhắc; hay để sau Phase 3.

## 8. Chưa kiểm

- Chưa thử lệnh lấy commit của PR từ bản sao, và chưa đo thời gian với repo lớn.
- Chưa thử gửi bản review có nhận xét ở dòng ngoài phần thay đổi. Luật 4 ở mục 5 dựa trên tài liệu của GitHub.
- Số task là ước lượng theo cỡ việc của T-10-34 đến T-10-45, chưa tách thành task.
