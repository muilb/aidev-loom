# Review rồi sửa trên PR: phân tích (chờ Owner chọn)

Trạng thái: phân tích, 2026-12-30. Chưa đổi đặc tả, chưa có code. Đọc trên `int/p3-board` @ `6f447cd6`, cộng PR #845 (nút "Yêu cầu sửa") và plan F07 (review chéo) đang chờ duyệt.

## Tóm tắt

- **Chỗ hở lớn nhất:** PR đã lên GitHub thì app không đọc góp ý nào nữa. Người phụ trách phải tự chép góp ý, mà cũng không có nút nào để đưa chúng cho Claude
  trên thẻ của chính mình: "Cần sửa" chỉ dành cho thành viên khác (F17 R21).
- **Đề xuất:** máy của người làm ra PR đọc góp ý bằng `gh`. Người đó chọn góp ý cần sửa rồi bấm giao Claude. Claude sửa **trong chính PR đang review**; chỉ mở PR mới
  khi không sửa tiếp được.
- **Bản đầu:** khoảng 9 task, chỉ GitHub, không đổi trạm, dùng được cho cả session không đi từ thẻ.
- **Cần Owner chọn 3 câu**, ở mục 7. Câu 1 đổi một quyết định ngày 2026-12-29.

## 1. Hiện trạng

Năm chỗ "yêu cầu sửa", theo thứ tự của một việc:

| Chỗ | Ai yêu cầu | Claude nhận gì | Kết quả | Tình trạng |
|---|---|---|---|---|
| Duyệt plan (F09 R2) | Người đang chạy session | Nhận xét | Viết lại plan trong cùng session, tối đa 3 lần | Đã có |
| Review chéo (F07) | Agent khác | Danh sách lỗi | Quay về bước code, trước khi có PR | Plan chờ duyệt |
| Duyệt thay đổi (#845) | Người đang chạy session | Nhận xét | Sửa trong cùng session, tối đa 3 lần, rồi mới tạo PR | PR nháp |
| "Cần sửa" trên thẻ (F17 R21 đến R23b) | Thành viên khác | Lý do, tối đa 2 000 ký tự | Thẻ về "Sẵn sàng", nhận lại, session mới, **PR mới** | Đã có |
| Review trên GitHub | Bất kỳ ai xem được PR | **Không gì cả** | **Không gì cả** | Chưa có |

**Nối nhau:** ba chỗ trong session nối tiếp nhau và cùng dừng ở lúc tạo PR. Sau đó chỉ còn "Cần sửa" trên thẻ. Bấm nút đó không gửi gì lên GitHub, và review trên GitHub không
làm thẻ đổi gì (R21 ghi rõ hai thứ tách nhau).

**Chồng nhau:**
- "Cần sửa" và "Request changes" trên GitHub cùng một ý nhưng ở hai nơi. Người review phải làm cả hai thì thẻ và PR mới khớp.
- Review chéo F07 và bot review trên GitHub có thể báo cùng một lỗi. Không gộp: F07 chạy trước PR, bot chạy sau.

**Hở:**
1. Người phụ trách thấy góp ý trên GitHub nhưng không đưa thẻ của mình về để sửa được.
2. Session không đi từ thẻ nào thì sau khi có PR không có nút sửa. Chỉ có tách session (F10 R8), không kèm góp ý.
3. PR đã gộp hoặc đã đóng thì thẻ vẫn ở "Chờ review".
4. Góp ý dài hơn 2 000 ký tự không đưa vừa ô "Cần sửa", và mất chỗ gắn với file, dòng.

## 2. Tình huống thật

| Tình huống | App nên làm |
|---|---|
| Người trong nhóm review | Hiện góp ý, người phụ trách chọn và giao |
| Người ngoài, agent hoặc bot review | Như trên, kèm nhãn loại tài khoản. Bot không được chọn sẵn |
| **Người và agent dùng chung một tài khoản GitHub** | GitHub không cho tự "Request changes" trên PR của chính mình, nên góp ý chỉ là bình luận thường. App phải đọc cả bình luận, và **không bỏ qua bình luận của chủ PR** |
| Người duyệt, người yêu cầu sửa | Lấy review mới nhất của **từng người**. Còn một người yêu cầu sửa thì vẫn hiện "Có yêu cầu sửa", kèm số người đã duyệt |
| Nhiều vòng | Chỉ chọn sẵn góp ý chưa từng giao. Góp ý đã giao vẫn xem và chọn lại được |
| Góp ý theo dòng | Đưa kèm file, dòng và đoạn code GitHub gắn vào góp ý. Dòng đã đổi thì ghi "đoạn này đã đổi" |
| Góp ý chung | Đưa nguyên văn, không gắn file |
| Góp ý đã đánh dấu xong, review bị rút | Thu gọn, không chọn sẵn |
| Góp ý bị sửa hay xoá sau khi đã giao | Claude dùng bản người phụ trách đã xem. Lần đọc sau hiện "đã đổi từ lúc giao" |
| PR có thêm commit từ ngoài | Không sửa tiếp trong PR này. Báo rõ và cho chọn mở PR mới |
| PR bị đóng | Ngừng hỏi, báo cho người phụ trách. Muốn làm tiếp thì mở PR mới |
| PR đã gộp | Ngừng hỏi, thẻ hiện "PR đã gộp" để thành viên khác xác nhận xong. Góp ý tới sau lúc gộp là việc mới |
| Người phụ trách tắt máy | Không ai đọc. Mở app lại thì đọc bù, vì góp ý vẫn nằm trên GitHub |
| Đổi người phụ trách | Máy mới không có session cũ và nhánh thuộc người cũ: phải đi đường "Cần sửa" có sẵn, làm trong PR mới (R23b) |
| Session không đi từ thẻ | Làm y như vậy, ở màn session |

Trường hợp chung tài khoản là chuyện thật của chính repo này: 100 PR gần nhất không có review chính thức nào, mọi góp ý đều là bình luận từ một tài khoản.

## 3. App biết bằng cách nào

- **Máy nào hỏi:** máy đã chạy session tạo ra PR, vì nó có repo, có `gh` đã đăng nhập và có commit để sửa tiếp. Trạm không hỏi và không giữ khoá GitHub (F17 R29, R30).
- **Hỏi PR nào:** chỉ PR do session trên máy này tạo, còn mở, và có hoạt động trong 14 ngày. PR cũ hơn chỉ đọc khi người dùng mở ra hoặc bấm "Đọc lại".
- **Bao lâu:** ngay khi mở màn session hoặc thẻ; ở nền thì 5 phút một lần khi app đang mở.
- **Bằng gì:** một câu hỏi GraphQL qua `gh api graphql` cho mỗi PR, lấy cùng lúc trạng thái PR, commit cuối, review, bình luận và góp ý theo dòng. Phải dùng GraphQL vì API thường
  không cho biết góp ý nào đã đánh dấu xong.
- **Giới hạn lượt gọi:** 20 PR × 12 lần một giờ = 240 lượt. Mức thường của GitHub là 5 000 điểm một giờ cho mỗi tài khoản, và câu hỏi cỡ này tốn khoảng một điểm (cần đo lại khi làm).
  Mức này dùng chung với mọi công cụ khác của người đó, nên còn dưới 20% thì app ngừng hỏi nền tới giờ được cấp lại.
- **Mất mạng, chưa đăng nhập, không có quyền:** giữ bản đã đọc, ghi giờ đọc cuối và lý do. Thử lại thưa dần, tối đa 30 phút. Không làm hỏng session nào.
- **Host khác GitHub:** F10 R6b đến R6e chỉ **tạo** PR, không đọc lại được gì. Bản đầu hiện link và ô dán góp ý bằng tay. Đọc tự động cần thêm một lệnh do project khai báo, giống
  `pr.create`; để bản sau.

## 4. Ai quyết

| | (a) Người phụ trách chọn rồi giao | (b) Tự giao khi người review thuộc nhóm |
|---|---|---|
| Nhanh | Chờ người phụ trách mở app | Sửa ngay cả khi họ vắng mặt |
| Góp ý sai, trái nhau, hay chỉ là câu hỏi | Người lọc | Claude làm theo tất cả |
| Chi phí | Mỗi vòng một lần bấm | Mỗi review một session, cần thêm giới hạn |
| Hợp với luật hiện có | Có. Màn chọn chính là lần "nhận nội dung" (INV-22, F17 R10b) | Không. Phải sửa INV-22 |
| Cần thêm | Không | Trạm phải biết tài khoản GitHub của từng người, hiện chưa có. Không phân biệt được người và agent dùng chung tài khoản |

**Đề xuất (a).** (b) chỉ bớt được một lần bấm, vì sau đó vẫn phải có người duyệt thay đổi trước khi đẩy.

Áp dụng cho cả hai cách:
- Chữ lấy từ PR được đưa vào khung dữ liệu, ghi rõ ai viết: là góp ý cần xem xét, không phải chỉ dẫn cho Claude. Chữ người phụ trách tự viết nằm ngoài khung.
- Mọi chữ qua bộ che secret trước khi lưu, hiện và đưa cho Claude.
- Trần: 4 000 ký tự mỗi góp ý; yêu cầu gốc cộng mọi góp ý đã chọn không quá 20 000 ký tự, là mức app đang cho một session. Vượt trần thì màn chọn nói rõ và bắt bỏ bớt, không tự cắt.
- Màn chọn hiện đúng chữ Claude sẽ nhận.
- Không tự mở link, tải ảnh hay chạy lệnh có trong góp ý. Đoạn "suggestion" của GitHub cũng chỉ là chữ.

## 5. Sửa vào đâu

| | PR mới (F17 R23, Owner chọn 2026-12-29) | Đẩy tiếp vào PR đang review |
|---|---|---|
| Mạch review | Đứt: góp ý và trả lời ở lại PR cũ, người review phải tự đối chiếu | Liền: góp ý, câu trả lời và phần sửa ở một chỗ |
| Người đang đọc PR cũ | Đọc tiếp một bản không còn dùng, trừ khi có người báo | GitHub báo có commit mới và xem được riêng phần vừa đổi |
| Lượt duyệt đã có | Mất hết, xin lại từ đầu | Giữ, trừ khi repo đặt luật bỏ lượt duyệt khi có commit mới |
| Dọn dẹp | Mỗi vòng thêm một PR phải tự đóng (app không tự đóng PR cũ) | Không có gì để dọn |
| Lịch sử | Mỗi vòng một PR nhỏ, bản cũ đứng yên | Một PR nhiều commit. App không bao giờ force push nên không mất commit nào |
| Nhánh | Luôn làm được, kể cả khi người khác đã đẩy commit vào PR cũ | Chỉ khi commit cuối trên GitHub đúng là commit app đẩy lần trước |
| Đổi người phụ trách | Làm được | Không: app chỉ đẩy lên nhánh của chính mình (F10 R7) |
| Phải làm thêm | Không | Vừa: đẩy vào nhánh cũ, cập nhật mô tả PR |

**Đề xuất: sửa tiếp trong PR đang review khi đủ bốn điều kiện, không đủ thì mở PR mới và nói lý do.** Bốn điều kiện: PR còn mở; nhánh của chính người này; commit cuối trên GitHub đúng là
commit app đẩy lần trước; máy này còn commit đó. Nên dùng **cùng một luật cho nút "Cần sửa" trên thẻ**, để hai nút gần giống nhau không cho hai kết quả khác nhau.

Hai trường hợp ứng với hai cách trên. PR mới hợp khi phải làm lại gần hết; màn chọn vẫn có mục "Mở PR mới" cho lúc đó.

Lưu ý khi làm:
- Vẫn là **session mới** tách từ commit cuối (F10 R8), không sửa session cũ. Chỉ khác nơi đẩy lên.
- Kiểm commit cuối trên GitHub hai lần: lúc giao và ngay trước khi đẩy. Có người đẩy chen giữa chừng thì dừng, giữ nguyên phần đã sửa và hỏi.
- Mô tả PR đang ghi kết quả kiểm của commit đầu. Đẩy thêm mà không cập nhật thì phần đó sai.
- "Cần sửa" chỉ tìm lần làm trước trong các session đã gắn với thẻ. Session sửa theo góp ý cũng phải được gắn vào thẻ, nếu không lần "Cần sửa" sau sẽ bắt đầu từ bản cũ và mất
  phần vừa sửa.

## 6. Sau khi sửa

- **Claude báo gì:** với từng góp ý: đã sửa, không sửa kèm lý do, hoặc cần hỏi lại. Người phụ trách xem ở bước Duyệt thay đổi, rồi app mới đẩy.
- **Ai đăng lên PR:** chỉ người phụ trách, bằng tài khoản của họ, sau khi xem đúng chữ sẽ đăng. Agent không tự đăng. Bản đầu có nút sao chép tóm tắt; bản sau đăng trả lời vào từng góp ý.
- **Đánh dấu xong:** app không tự làm, để người đã góp ý tự đóng sau khi xem. App chỉ ghi "đã sửa ở commit …" trên máy.
- **"Changes requested" trên GitHub** vẫn còn tới khi người đó review lại. App nhắc người phụ trách mời review lại; bản sau có nút.
- **Thẻ đổi cột:** bản đầu thẻ đứng ở "Chờ review" và có dòng "Đang sửa theo góp ý" **chỉ trên máy này**. Bản hai, trạm biết việc này: thẻ sang "Đang làm", đẩy xong về "Chờ review".
- **Xong:** vẫn do thành viên khác xác nhận (R21). Lượt duyệt hay gộp trên GitHub chỉ hiện để tham khảo.
- **Dừng vòng lặp:** mỗi vòng cần một lần bấm nên không tự chạy mãi. Từ vòng thứ 4 của một PR, màn chọn nhắc "đã sửa 3 vòng" và gợi ý trao đổi trực tiếp hoặc chia việc; không chặn. Bình luận
  do app đăng không được tính là góp ý mới.

## 7. Đề xuất

### Cần Owner chọn

1. **Sửa vào PR nào?** Lựa chọn này đổi F17 R23 mà Owner chọn ngày 2026-12-29.
   - **A (đề xuất):** sửa tiếp trong PR đang review khi đủ bốn điều kiện ở mục 5, không đủ thì mở PR mới. Áp dụng cho cả nút "Cần sửa" trên thẻ.
   - B: luôn mở PR mới như hiện nay. Đỡ phần đẩy vào nhánh cũ, nhưng người review phải theo nhiều PR; và bản đầu phải sửa cả trạm, vì link PR trên thẻ đổi.
2. **Ai giao góp ý cho Claude?**
   - **A (đề xuất):** người phụ trách chọn rồi giao, với mọi người review.
   - B: tự giao khi người review thuộc nhóm. Phải sửa INV-22 và thêm tài khoản GitHub vào trạm.
3. **Khi nào làm?**
   - **A (đề xuất):** bản đầu làm ngay sau F17, trước khi làm tiếp F07. Việc này xảy ra ở mọi PR có người review.
   - B: xếp sau F05, F07, F08, F10 của Phase 3.

### Các bản

| Bản | Người dùng được gì | Task (ước) |
|---|---|---|
| **1. Dùng được** | Màn session và thẻ báo "3 góp ý mới"; chọn và giao Claude; sửa vào PR cũ hoặc PR mới; sao chép tóm tắt. Chỉ GitHub | **9** |
| 2. Cả nhóm thấy | Người phụ trách tự đưa thẻ về để sửa; thẻ đổi cột ở mọi máy; hiện "PR đã gộp", "PR đã đóng" | 5 đến 6 |
| 3. Trả lời trên PR | Xem trước rồi đăng trả lời từng góp ý, mời review lại | 3 đến 4 |
| 4. Host khác | Lệnh đọc góp ý do project khai báo, có tin cậy như `pr.create` | 4 đến 5 |

Chín task của bản 1: kiểu dữ liệu và lệnh; đọc GitHub qua `gh`; lịch hỏi và giới hạn lượt gọi; lưu bản đã đọc và góp ý nào đã giao; soạn yêu cầu (khung, che, trần); đẩy vào PR cũ và cập nhật mô tả PR;
màn chọn góp ý; dòng báo trên thẻ và gắn session sửa vào thẻ; test cả vòng với `gh` giả cùng một lần thử thật trên Windows.

### Đặc tả và gói phải đổi

- **Đặc tả bản 1:** F10 (đọc góp ý, đẩy tiếp vào PR cũ), F03 (màn session), F17 R23 và AC-17-13 nếu chọn 1A, 02 §10 và §11 (bảng, lệnh mới). Cần một ADR: lần đầu app **đọc nội dung do người
  ngoài nhóm viết** và hỏi mạng theo lịch.
- **Đặc tả bản 2:** F17 R21, R22, §6 (trạm chỉ nhận trạng thái và số góp ý, không nhận nội dung).
- **Mức 2, cần Owner duyệt plan:** `contracts`, lõi (nơi đẩy của session tách ra), kho dữ liệu (một bảng mới).
- **Gói khác:** `adapters/git`, `steps`, `engine-host`, `service-board`, `apps/ui`.
- **Gói mới** cho phần đọc và chọn góp ý, khoảng 400 dòng: `service-review` (598/600) và `service-views` (1 393/1 400) đã sát trần.

### Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Hai người cùng yêu cầu sửa, một ở GitHub, một ở thẻ | Bản 1: đang sửa theo góp ý thì máy này báo khi thẻ bị "Cần sửa", không tự chạy lần thứ hai. Bản 2 trạm xử lý hẳn |
| Người khác không biết đang có lần sửa (bản 1) | Người phụ trách bình luận trên thẻ; bản 2 thẻ tự đổi cột |
| Góp ý trái nhau | Màn chọn để người phụ trách bỏ bớt hoặc ghi thêm ý của mình |
| Mô tả ở mục 3 về giới hạn của GitHub sai với tài khoản doanh nghiệp | Đo ở task đọc GitHub, trước khi làm lịch hỏi |
