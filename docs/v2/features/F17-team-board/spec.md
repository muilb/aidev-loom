# F17 — Bảng việc nhóm
Trạng thái: approved (Owner chọn hướng 2026-12-27: nhóm tự chạy trạm tin, nhận việc một lần cho cả sprint, làm ở đầu Phase 3; duyệt bản này và giữ hai điểm R13, R23b ngày 2026-12-29 trong chat Claude Duet, PR #746; R10b, R32b, AC-17-24 … AC-17-35 thêm khi viết plan, chờ Owner duyệt khi merge PR; R32 năm ý về sao lưu và khôi phục, Owner chốt 2026-12-29; §5 cách hiện bảng, chi tiết thẻ và mục Trạm, AC-17-34 bốn giá trị, Owner chốt sáu điểm 2026-12-29 sau khi xem ảnh; R12, R14, R17, R24, đóng chi tiết thẻ bằng `Esc` (§5), `actor` của event audit (§6), AC-17-36 … AC-17-39, Owner duyệt khi merge PR #814; R20 lý do không gửi được, R24 chọn 8 bảng nghe trực tiếp, R23b và AC-17-23 không còn commit của lần trước, §5 nhớ project đang chọn, Owner duyệt khi merge PR #817; R11 thẻ bị trả lại phải nhận lại, AC-17-40, Owner chốt 2026-12-29; R14 không tải được bảng, R11 một người dùng hai máy, chờ Owner duyệt khi merge PR; §5 ẩn và hiện cột, AC-17-41, Owner chốt 2026-12-29 sau khi xem ảnh; R23 sửa tiếp trong PR đang review, R23c, AC-17-13, AC-17-42 đến AC-17-45, Owner chốt hướng 2026-12-30, chờ Owner duyệt câu chữ khi merge PR; R17 huỷ cả session sửa theo góp ý, Owner chọn ngày 2026-12-30; R13 đếm cả session chờ trả lời, đúng như đang chạy, chờ Owner duyệt khi merge PR; §2 lập sprint, §4.7 R36 đến R41, AC-17-46 đến AC-17-52, theo đề xuất, Owner duyệt khi gộp PR này; R42–R49, AC-17-53 đến AC-17-61 thẻ nháp và AI gợi ý, theo đề xuất, Owner duyệt khi merge PR; R21b, AC-17-62, AC-17-63 (nhờ AI review PR của thẻ, F10 R17–R24), chờ Owner duyệt khi gộp PR; §4.9 R50–R52, AC-17-64 … AC-17-67 ghi nhớ tạm và bài học, Owner chốt 2027-01-01, bốn điều ở đầu F15 §4.5 (ADR-043))   Phase: 3   Owner: Lê Bá Mùi   Liên quan: ADR-019, INV-10, INV-12, INV-21, INV-22, INV-23, INV-24, NFR-07, NFR-09, NFR-10, F02, F03, F09, F10, F12, F13, F16

## 1. Mục tiêu
Nhóm 2 tới 5 người làm chung một sprint trên một bảng việc. Mỗi người nhận việc một lần, máy của họ tự chạy lần lượt và dừng chờ duyệt trước khi tạo PR.

## 2. Phạm vi
- Trong: trạm tin (dịch vụ nhỏ nhóm tự chạy trên một máy luôn bật, ADR-019), bảng năm cột, một sprint đang mở cho mỗi project, lập sprint (chọn thẻ, gán người, đưa cả nhóm sang "Sẵn sàng"), thẻ nháp từ chat hoặc từ bảng dán và file, AI gợi ý sprint bằng chữ, nhận việc mức 0 và mức 1, người khác xác nhận xong, xem bảng khi mất mạng, sao lưu trạm.
- Ngoài: tự nhận việc theo điều kiện, máy chung chạy việc cho cả nhóm, agent tạo hay chia thẻ (agent **viết thẻ nháp hoặc gợi ý** để người dùng xem rồi tự bấm thì nằm trong phạm vi), tổng kết sprint do agent tự chốt (agent chỉ viết ghi nhớ tạm, người chọn: R50–R52), bước giao việc trong workflow, nhiều sprint song song, điểm số và biểu đồ, phân quyền theo vai trò, đồng bộ GitHub Projects hay Jira, tự biết PR đã merge, dùng trên điện thoại hay trình duyệt, báo tin sang Teams hay Slack, chứng chỉ HTTPS do công ty cấp.

Từ dùng trong spec này:
- **Trạm**: dịch vụ giữ bảng việc. **Người giữ trạm**: thành viên cài trạm, gửi mã mời, thu hồi máy, xem sao lưu.
- **Thẻ**: một việc trên bảng. **Người phụ trách**: thành viên chịu trách nhiệm thẻ đó; không bao giờ là agent.
- **Thẻ nháp**: việc đang soạn, chưa có trên bảng, chỉ người soạn thấy.
- **Kế hoạch**: bản sprint đang soạn, chỉ nằm trên máy người lập. **Đưa đi**: chuyển các thẻ trong kế hoạch sang "Sẵn sàng".
- **Nhận**: người phụ trách đồng ý cho máy mình làm đúng nội dung thẻ đang thấy. **Giữ thẻ**: trạm ghi nhận một máy đang làm thẻ; mỗi lần giữ có một **mã giữ**.

## 3. User story
- Là thành viên, tôi muốn nhận các việc của mình một lần, để máy tự làm trong lúc tôi làm việc khác.
- Là người review, tôi muốn thấy việc nào đã có PR, để xem và xác nhận xong.
- Là người lập sprint, tôi muốn chọn thẻ và giao người cho cả sprint ở một màn, để không phải mở từng thẻ.
- Là người viết việc, tôi muốn nhờ AI soạn thẻ hoặc dán bảng từ Excel, để không phải gõ từng thẻ.
- Là cả nhóm, chúng tôi muốn biết ai đang làm gì, để không làm trùng.

## 4. Hành vi

### 4.1 Tham gia trạm
- R1. Người giữ trạm tạo mã mời dùng một lần, hết hạn sau 24 giờ, và gửi kèm **dấu nhận dạng** (SHA-256) của chứng chỉ trạm. App nhập địa chỉ trạm và mã, rồi nhận khoá riêng cho máy đó.
- R2. App chỉ nối qua HTTPS. Trạm **tự tạo chứng chỉ** lúc cài. Lần đầu nối, app hiện dấu nhận dạng của chứng chỉ trạm; người dùng so với dấu người giữ trạm đã gửi rồi xác nhận **một lần** trên máy đó. App chỉ gửi mã mời sau khi đã xác nhận, và từ đó chỉ nối với đúng chứng chỉ này.
- R2b. Chứng chỉ khác với bản đã xác nhận → không nối, không gửi gì, không có nút bỏ qua; app nói rõ trạm có chứng chỉ khác. Người giữ trạm chủ động tạo lại chứng chỉ thì từng người xác nhận dấu mới ở Settings › Trạm như lần đầu; khoá của máy giữ nguyên.
- R3. Mỗi máy ghép project của mình với project trên trạm một lần, ở màn Projects › Tổng quan (F12 R23). App gợi ý theo địa chỉ repo, người dùng xác nhận. Trạm chưa có project đó thì tạo mới ngay lúc ghép: thành viên nào cũng tạo được, bản đầu chưa chia quyền theo vai trò.
- R4. Khoá bị thu hồi → app ngừng lấy việc, xoá khoá và báo cho người dùng. Session đang chạy vẫn chạy tiếp.

### 4.2 Thẻ và sprint
- R5. Thẻ được sang "Sẵn sàng" khi có đủ: yêu cầu, ít nhất một điều kiện xong, người phụ trách, cỡ S hoặc M, và một sprint đang mở. Việc giao cho agent còn có trần 20 000 ký tự, tính chung yêu cầu, điều kiện xong và lý do cần sửa (R22). Mỗi project có tối đa 5 000 thẻ, tính cả thẻ đã xong và đã huỷ; đủ thì trạm không tạo thêm và báo rõ.
- R6. Cỡ quyết định giới hạn token của session: **S** tối đa 500 000, **M** tối đa 2 000 000. Trần session trong cài đặt của app (F12 R9) thấp hơn thì lấy trần của app. Cỡ **L** không chạy được, phải tách nhỏ.
- R7. Cỡ M mà workflow có tham số duyệt plan (`approvePlan` kiểu boolean, như built-in `implement`) → tham số đó luôn bật.
- R8. Mỗi project có tối đa một sprint đang mở. Đóng sprint thì chọn cho từng thẻ chưa xong: thẻ "Sẵn sàng" về backlog hoặc sang sprint sau; thẻ "Đang làm" hoặc "Chờ review" chỉ sang sprint sau, không về backlog, và vẫn giữ máy đang chạy. Có thẻ sang sprint sau thì mở luôn sprint sau lúc đóng. Thẻ về backlog đổi thẳng trạng thái theo mục này, không theo bảng ở R9; lịch sử ghi là do đóng sprint.
- R9. Chuyển trạng thái chỉ theo bảng dưới. Trạm và app dùng chung một hàm kiểm trong `contracts`; trạm là bên quyết cuối.

  | Từ | Sang | Ai làm | Điều kiện |
  |---|---|---|---|
  | Backlog | Sẵn sàng | Thành viên | Đủ các mục ở R5 |
  | Sẵn sàng | Đang làm | App của người phụ trách | Thẻ đã được nhận ở đúng nội dung hiện tại (R11); trạm cho máy này giữ thẻ (R15) |
  | Đang làm | Chờ review | App, sau khi người phụ trách duyệt và PR đã tạo | Có link PR (R19) |
  | Đang làm | Sẵn sàng | Người phụ trách; hoặc thành viên khác khi máy mất liên lạc (R26) | Ghi lý do |
  | Chờ review | Xong | Thành viên khác người phụ trách | Đã xem PR và điều kiện xong (R21) |
  | Chờ review | Sẵn sàng | Thành viên khác người phụ trách | Ghi phần cần sửa (R22) |
  | Bất kỳ, trừ Xong | Huỷ | Thành viên | Hỏi xác nhận |

  - Mọi thành viên đều sắp được backlog; bản này chưa chia quyền theo vai trò.
  - Huỷ thẻ đang có máy giữ → mã giữ hết hiệu lực (như R26, R27). Trạm không dừng session trên máy đó; app của máy đó báo cho người dùng quyết.
  - Agent không có công cụ hay đường nào để tạo, nhận hoặc chuyển thẻ (INV-10).

### 4.3 Nhận và chạy việc
- R10. "Nhận các việc của tôi" hiện từng thẻ: yêu cầu, điều kiện xong, workflow, cỡ. Bỏ chọn được từng thẻ. App lưu mã băm của đúng nội dung và bản workflow đã hiện.
- R10b. Màn nhận hiện **trọn vẹn** yêu cầu và điều kiện xong, đúng chữ sẽ đưa cho agent: chữ thuần, không cắt bớt, không thu gọn. Ký tự không nhìn thấy (ví dụ ký tự đổi hướng chữ, khoảng trắng không bề rộng) hiện thành dấu có mã; thẻ có ký tự như vậy mang dòng cảnh báo, mặc định không được chọn, và người phụ trách chọn riêng thẻ đó mới nhận được.
- R11. Yêu cầu, điều kiện xong, workflow hoặc cỡ bị đổi sau khi nhận → lần nhận mất hiệu lực, thẻ hiện "Cần nhận lại". File workflow trong repo đổi cũng vậy. Đổi thứ tự hay bình luận thì không.
  - Có người bấm "Trả lại" → lần nhận của thẻ đó cũng mất hiệu lực, dù là người phụ trách trả lại thẻ của mình hay thành viên khác trả lại thẻ của máy mất liên lạc (R26). Máy chỉ chạy tiếp thẻ đó khi người phụ trách bấm nhận lại.
  - App tự trả thẻ vì không tạo được session (R15) thì lần nhận vẫn còn ở máy đó.
  - Cùng một người đã nhận thẻ ở hai máy: thẻ bị trả lại ở một máy, kể cả do app tự trả, thì máy kia cũng phải nhận lại. Máy kia kiểm lịch sử thẻ ngay trước khi bắt đầu; không kiểm được thì không bắt đầu.
- R12. Mức nhận việc lưu trên máy của từng người; trạm và người khác không đổi được.
  - **Mức 1** (mặc định): app tự lấy thẻ trên cùng trong các thẻ người này đã nhận. Ngoại lệ duy nhất: thẻ bị trạm từ chối (R14).
  - **Mức 0**: chỉ chạy khi bấm "Bắt đầu".
- R13. App chỉ tự lấy thẻ khi **tất cả** đều đúng:
  - đang nối trạm và không tạm dừng (R17);
  - trong giờ chạy đã đặt (mặc định cả ngày);
  - project `trusted`, workflow đã tin cậy trên máy này (INV-21), agent đã đăng nhập;
  - số session từ thẻ đang chạy hoặc đang xếp hàng dưới mức cho phép (mặc định 1);
  - dưới 3 session từ thẻ đang chờ người duyệt hoặc trả lời;
  - chưa có 2 việc lỗi liên tiếp. Đếm lại từ 0 khi một việc tới được bước duyệt thay đổi, hoặc khi người dùng bấm "Nhận tiếp";
  - chưa chạm trần token trong ngày của các session từ thẻ (mặc định 10 000 000, tính theo 02 §14.2, theo ngày của máy).
- R14. Không lấy được việc → bảng ghi rõ lý do, ví dụ "Chờ: 3 việc đang đợi duyệt". Trạm khác phiên bản, hay đang nối mà không tải được bảng nào, thì ghi đúng như vậy, không ghi là mất kết nối.
  - Trạm từ chối khi máy tự bắt đầu một thẻ → thử lại, mỗi lần cách 30 giây. Bị từ chối ba lần liên tiếp thì thẻ hiện lý do, máy bỏ qua thẻ đó và xét thẻ kế tiếp. Thẻ được xét lại khi có người đổi thẻ hoặc người dùng bấm "Nhận tiếp".
- R15. Trước khi tạo session, app xin trạm giữ thẻ. Trạm chỉ cho một máy giữ và cấp một mã giữ (INV-24). Tạo session lỗi → app trả thẻ lại kèm lý do.
- R16. Yêu cầu đưa cho agent gồm yêu cầu và điều kiện xong trên thẻ, theo mẫu cố định. Bình luận không tự đi vào. Session vẫn qua cổng tạo session, hàng đợi, ngân sách và bước duyệt như session thường (F02, 02 §14).
- R17. "Tạm dừng nhận việc" có tác dụng ngay và còn sau khi mở lại app. "Dừng hết" còn huỷ các session từ thẻ đang chạy hoặc đang xếp hàng trên máy này, sau khi hỏi xác nhận. Session đang chờ người dùng (duyệt hoặc nhập) và session đang chờ session con thì giữ nguyên; câu hỏi xác nhận nói rõ có bao nhiêu session được giữ. Session sửa theo góp ý trên GitHub (R23c) cũng bị huỷ hoặc được giữ theo cùng luật, và được đếm trong câu hỏi xác nhận (Owner chọn ngày 2026-12-30).

### 4.4 Tiến độ, review và xong
- R18. App tự báo lên thẻ: bước hiện tại, đang chờ duyệt, lỗi. Tối đa một lần mỗi 5 giây cho mỗi thẻ.
- R19. PR tạo xong → thẻ sang "Chờ review" kèm link. Máy không tự tạo được PR (F10 R6: không có `gh`, không có remote) → thẻ ở lại "Đang làm" và nhắc người phụ trách dán link.
  - Thẻ ghi "tự làm" (không dùng agent) đi cùng bảng này: người phụ trách bấm "Bắt đầu", app giữ thẻ mà không tạo session, rồi tự dán link PR.
- R20. Session lỗi hoặc bị từ chối → thẻ ở lại "Đang làm" với cờ "bị chặn" kèm lý do. App không tự chạy lại. Tiến độ hay kết quả không gửi được vì sai dạng trạm nhận → cờ ghi đúng lý do đó, không ghi là lỗi của session.
- R21. Chỉ thành viên khác người phụ trách mới bấm được "Xác nhận xong" hoặc "Cần sửa". Trạm kiểm, không chỉ ẩn nút. Đây là trạng thái của thẻ, không thay bước `approval` của session (F09) hay review PR trên GitHub.
- R21b. **"Nhờ AI review"** (F10 R17–R24): thẻ ở "Chờ review" có link PR → mọi thành viên bấm được trên máy mình, kể cả người phụ trách. Bấm thì mở hộp Session mới với PR đó, workflow `review-pr`, và nội dung thẻ cùng bình luận trên thẻ để đối chiếu.
  - Đây là session riêng của người bấm: không giữ thẻ, không đổi cột, không báo gì lên trạm, không tính vào R13, không bị "Dừng hết" huỷ. Người bấm xem đúng chữ rồi mới bắt đầu, và trả bằng gói AI của mình.
  - Chưa đọc được thẻ từ trạm, hoặc thẻ không còn "Chờ review" với PR đó → báo đúng lý do và chưa bắt đầu được. Người bấm chọn được "Chỉ dùng PR, bỏ nội dung thẻ" ngay trong hộp; chữ đã gõ còn nguyên, session không gắn với thẻ.
  - R16 giữ nguyên cho session làm thẻ: **chỉ session review này đọc bình luận**.
  - AI không thay người ở R21: "Xác nhận xong" và "Cần sửa" vẫn do người bấm.
- R22. "Cần sửa" bắt buộc ghi lý do. Lý do được thêm vào yêu cầu, thẻ về "Sẵn sàng" và phải nhận lại (R11).
- R23. **Lần sửa là session mới, sửa tiếp trong PR đang review.** Session tách ra từ commit cuối của PR (F10 R8), yêu cầu gồm cả lý do cần sửa, và đẩy tiếp vào PR đó khi đủ bốn điều kiện của F10 R8b. Không đủ → PR mới; tạo xong thì thẻ ghi PR cũ đã được thay. App không tự đóng PR cũ.
  - Màn nhận ghi rõ một trong hai: "Sửa tiếp trong PR này", hoặc "Sẽ mở PR mới" kèm lý do. PR có commit không do app đẩy thì ghi số commit, người viết và các file chúng đổi, theo cùng luật với F10 R8b. Lúc bắt đầu mà kết quả hoặc commit cuối của PR khác điều đã nhận → không tạo session, lần nhận hết hiệu lực, thẻ ghi lý do.
  - Lúc nhận hay lúc bắt đầu mà không đọc được PR → chưa bắt đầu, báo lý do và thử lại (R14); không tự chuyển sang PR mới.
  - Màn nhận luôn cho người dùng **chọn tay "Mở PR mới"**, kể cả khi không vào được GitHub: session tách từ commit cuối của lần trước mà máy này có, và lúc bắt đầu không cần đọc PR cũ.
  - PR đã được sửa theo góp ý trên GitHub (R23c) → tách từ commit cuối của lần sửa đó.
- R23b. Máy sẽ chạy lần sửa không có session trước (ví dụ đã đổi người phụ trách) → không tách được. Màn nhận ghi rõ "Máy này không có lần làm trước: sẽ làm lại từ branch base". Máy có lần làm trước nhưng commit cuối của lần đó không còn trong repo, hoặc lần đó không chạy trong worktree → cũng làm lại từ base, và màn nhận ghi đúng lý do này. Worktree bị xoá mà commit còn thì vẫn tách như thường. Khi phải làm lại từ base: người phụ trách đồng ý thì session bắt đầu từ base như thẻ mới, yêu cầu có thêm link PR cũ. App không tự chuyển sang cách này khi chưa hỏi.
- R23c. **Góp ý trên GitHub** (F10 R11–R16). Thẻ ở "Chờ review" có PR do máy này tạo → thẻ và chi tiết thẻ hiện "3 góp ý mới"; chi tiết thẻ có "Xem góp ý" để người phụ trách chọn và giao. Không cần ai bấm "Cần sửa".
  - Thẻ vẫn ở "Chờ review". Dòng "Đang sửa theo góp ý" chỉ hiện trên máy này; chưa gửi gì về việc này tới trạm (INV-23).
  - Màn chọn của F10 R14 là lần xem và đồng ý với nội dung của session sửa. Session này không gắn với lần giữ thẻ nào, nên không tính vào số việc cùng lúc và trần token của R13; khác với session từ nút "Bắt đầu", vốn có tính. "Dừng hết" vẫn huỷ nó (R17).
  - Thẻ bị "Cần sửa" trong lúc máy này đang sửa theo góp ý → không bắt đầu thẻ đó tới khi session sửa kết thúc; bảng ghi lý do chờ.

### 4.5 Mất mạng và xung đột
- R24. Mất kết nối tới trạm → bảng chỉ xem, ghi giờ cập nhật cuối. Không lấy việc mới. Session đang chạy và session không từ thẻ không bị ảnh hưởng.
  - Mỗi máy nghe trực tiếp tối đa 8 project đã ghép: 8 bảng người dùng mở gần nhất. Từ project thứ 9, app hỏi trạm theo chu kỳ, chậm nhất 60 giây một lần khi cần đọc bảng đó.
- R25. Tiến độ và kết quả nằm trong hàng chờ trên máy, còn sau khi tắt app. Nối lại → gửi đúng thứ tự. Trạm bỏ qua lệnh đã nhận.
- R26. Máy đang giữ thẻ không nối và không gửi gì tới trạm quá 30 phút → thẻ hiện "mất liên lạc". Trạm không tự giao lại; một thành viên bấm "Trả lại" thì mã giữ cũ hết hiệu lực.
- R27. Kết quả gửi bằng mã giữ cũ chỉ được ghi thành bình luận, không đổi trạng thái thẻ. App của máy đó báo cho người dùng.
- R28. Lưu thẻ bằng số bản cũ → bị từ chối, app hiện bản mới để chọn lại.

### 4.6 An toàn và vận hành trạm
- R29. Trạm không chạy AI, không chạy lệnh từ thẻ, không đọc repo và không ra lệnh cho máy nào.
- R30. App chỉ gửi các trường ở §6 (INV-23). Mọi chữ qua bộ che secret của app trước khi gửi; trạm che thêm một lần trước khi lưu. Không gửi mã nguồn (ghi nhớ tạm có thể nhắc tên hàm, tên file: §6), nội dung thay đổi, hội thoại với agent hay thông tin đăng nhập.
- R31. Khoá của máy để nối trạm không nằm trong môi trường của agent, log, `aidev.db` hay gói chẩn đoán. App cất khoá như khoá audit (ADR-007).
- R32. Trạm chụp dữ liệu mỗi ngày ra thư mục khác, giữ 14 bản; lên bản mới mà dữ liệu phải nâng thì chụp thêm một bản ngay trước lúc nâng, không chụp được thì báo và vẫn nâng. Khôi phục về bản cũ → app tải lại toàn bộ bảng.
  - Bản chụp bằng tay (`backup now`) đếm riêng: giữ 14 bản hằng ngày và 14 bản chụp tay.
  - Thư mục sao lưu mặc định nằm cạnh thư mục dữ liệu. Hướng dẫn cài khuyên đặt sang ổ đĩa khác.
  - Thư mục sao lưu không nằm trong thư mục dữ liệu. Cả hai không nằm trong thư mục chương trình, vì lên bản mới là xoá thư mục chương trình; đặt sai thì trạm từ chối.
  - Khôi phục chỉ làm khi trạm đã dừng.
  - Khôi phục không làm khoá máy đã thu hồi dùng lại được, và huỷ mọi mã mời chưa dùng. Không còn dữ liệu cũ để so thì trạm nhắc người giữ trạm xem lại danh sách máy.
  - Dữ liệu ngay trước lúc khôi phục được giữ lại dưới tên khác.
  - Mất file dữ liệu → trạm báo lỗi và không khởi động, không tự tạo bảng trống.
- R32b. **Ai đọc được dữ liệu trạm:** thư mục dữ liệu, khoá riêng của chứng chỉ và thư mục sao lưu chỉ cho tài khoản chạy trạm và quản trị viên của máy đó đọc. Trạm đặt quyền này khi tạo thư mục và kiểm lại lúc khởi động, trước mỗi lần sao lưu. Thư mục dữ liệu rộng quyền hơn → trạm không khởi động và nói cách sửa. Thư mục sao lưu rộng quyền hơn, hoặc không kiểm được quyền (ví dụ ổ mạng) → trạm không ghi bản mới vào đó và báo lỗi. Bản sao lưu không chứa khoá riêng của chứng chỉ: khôi phục sang máy khác thì tạo chứng chỉ mới và từng người xác nhận lại (R2b).
- R33. App và trạm lệch phiên bản kết nối → chỉ cho xem, và nói rõ bên nào cần cập nhật.
- R34. Mọi thay đổi trên trạm có lịch sử: ai, máy nào, lúc nào, đổi gì. Lịch sử không sửa được. App đọc được phần lịch sử của một thẻ sau một số thứ tự, theo từng đợt, không hổng dòng nào.
- R35. Trạm chạy trong mạng nội bộ hoặc mạng riêng ảo của nhóm, không mở ra internet. Cổng mặc định là 7443, người giữ trạm đổi được. Không nối trạm thì app không tạo kết nối nào tới trạm và mọi tính năng khác như cũ.

### 4.7 Lập sprint
- R36. Màn Bảng việc có nút **"Lập sprint"**. Thành viên nào cũng lập được, như R9. Người lập chọn thẻ từ Backlog, xếp thứ tự, đặt người phụ trách và cỡ cho nhiều thẻ một lần, đặt tên, mục tiêu và ngày của sprint. Tối đa 100 thẻ một kế hoạch.
  - App không gợi ý ai làm thẻ nào: người lập tự chọn.
  - Đang có sprint mở vẫn soạn trước được sprint sau.
- R37. Kế hoạch là **bản nháp trên máy người lập**, mỗi project một bản, còn sau khi mở lại app. Người khác chưa thấy, chưa có gì được gửi tới trạm. Kế hoạch chỉ giữ: thẻ nào, thứ tự, người, cỡ, tên, mục tiêu và ngày của sprint. Sửa yêu cầu hay điều kiện xong thì lưu thẳng vào thẻ như R5. Có nút chép kế hoạch ra Markdown để bàn với nhóm.
  - Bỏ ghép project hoặc gỡ project khỏi app → bản nháp mất.
  - Ngắt nối trạm hoặc khoá bị thu hồi (R4) → bản nháp còn. Nối lại đúng người đó trên đúng trạm đó thì soạn tiếp; nối lại với người khác hoặc trạm khác thì mọi bản nháp của lần nối trước bị xoá.
- R38. Thẻ đổi trên bảng trong lúc soạn → dòng đó hiện "vừa đổi" và chưa đưa đi được; người lập xem bản mới rồi xác nhận. Thẻ đã rời Backlog, bị huỷ → dòng đó báo rõ, người lập bỏ ra.
- R39. Màn hiện với mỗi thẻ **còn thiếu mục nào**, theo đúng luật của R5, và với mỗi người **khối lượng**: số thẻ theo cỡ, số thẻ đang làm dở, trần token cộng lại (R6). Đây là số đếm, không phải ước lượng thời gian, và màn ghi rõ như vậy; không xếp hạng, không so người với người. Sprint chỉ có một người phụ trách → nhắc rằng cần người khác xác nhận xong (R21).
- R40. **"Đưa … thẻ sang Sẵn sàng"** bật khi kế hoạch có thẻ, tên và ngày của sprint đúng, và mọi thẻ đều đủ mục, không "vừa đổi". Trước khi gửi, app hỏi xác nhận và nói rõ: thẻ đã "Sẵn sàng" không kéo lẻ về Backlog được (R9). Muốn bỏ một thẻ thì chỉ có hai đường: **huỷ thẻ** (không dùng lại được, muốn làm lại thì tạo thẻ mới), hoặc **giữ tới lúc đóng sprint** rồi đưa về Backlog (R8).
  - Chưa có sprint mở → mở sprint theo kế hoạch. Đang có sprint mở → người lập chọn: đóng sprint đó rồi mở sprint mới (chọn chỗ cho từng thẻ chưa xong như R8), hoặc thêm thẻ vào sprint đang mở.
  - App gửi lần lượt theo thứ tự đã xếp, nên cột "Sẵn sàng" đúng thứ tự đó. Trong lúc gửi, kế hoạch không sửa được.
  - Đưa đi chưa làm máy nào chạy: từng người phụ trách vẫn phải đọc và nhận trên máy mình (R10, R10b, INV-22). Gửi xong, màn hiện đang chờ ai nhận và bao nhiêu thẻ.
- R41. **Dừng giữa chừng thì đi tiếp được, không làm hai lần.** Trước khi gửi lệnh đầu tiên, app lưu một mã riêng cho mỗi lệnh; gửi lại dùng đúng mã cũ, kể cả sau khi mở lại app (R25).
  - **Giới hạn của bản đầu:** nối lại trạm khi đang đưa dở thì trạm coi máy này là máy mới. Lệnh từng mất câu trả lời bị từ chối và thẻ hiện "vừa đổi", dù chính lần đưa đi đã đổi nó; không lệnh nào làm hai lần. Màn nói rõ: "Vừa nối lại trạm. Xem lại các thẻ này trước khi đưa tiếp."
  - Mất kết nối, trạm lệch phiên bản, hoặc không mở được sprint → dừng ngay, ghi "Đã đưa 5/9" và lý do. "Đưa tiếp" gửi phần còn lại vào đúng sprint đó. App không tự gửi tiếp.
  - Trạm từ chối riêng một thẻ (ví dụ vừa có người sửa) → các thẻ khác vẫn đi; cuối cùng liệt kê thẻ chưa đi và lý do. Thẻ đó ở lại kế hoạch.
  - Thẻ đã có người và cỡ mới mà chưa sang "Sẵn sàng" → dòng đó ghi rõ. Bỏ thẻ này ra khỏi kế hoạch thì app hỏi có trả lại người phụ trách và cỡ cũ không.
  - Chính lần đưa đi cũng làm thẻ có số bản mới. Trạm trả lời xong mỗi lệnh thì app ghi ngay số bản đó vào kế hoạch, nên "Đưa tiếp" không coi thẻ là "vừa đổi" (R38) vì thay đổi của chính mình. Người khác sửa thẻ sau đó thì vẫn là "vừa đổi".
  - Người lập sửa thẻ chưa đi rồi mới đưa tiếp → thẻ đó dùng mã mới, vì nội dung lệnh đã khác.

### 4.8 Thẻ nháp: từ chat, bảng dán hoặc file

- R42. **Thẻ nháp** là danh sách việc chưa có trên bảng, chỉ người đang soạn thấy. Có hai nguồn: agent soạn trong chat (R43), hoặc đổi từ bảng dán và file (R47). Cả hai dùng chung một màn xem trước, và chỉ vào **Backlog** khi người dùng bấm.
  - Agent chỉ viết chữ: không có công cụ hay đường nào để tạo thẻ (R9, INV-10). Người bấm tạo là người viết thẻ, và thẻ đi đúng đường của mọi thẻ (R5, R9–R11).
  - Mỗi thẻ nháp có tiêu đề, yêu cầu, điều kiện xong, cỡ, workflow và thứ tự. Trần độ dài đúng như thẻ trên bảng, đo bằng cùng một hàm; vượt thì thẻ đó báo lỗi, app không tự cắt.
- R43. **Soạn trong chat** (F04 R11). Người dùng nói điều mình cần rồi bấm "Soạn thẻ"; agent trả về một khối thẻ nháp, tối đa 20 thẻ một lần.
  - Phần app gửi kèm gồm khuôn trả lời, các workflow có thật của project, số và tiêu đề các thẻ chưa xong. Tiêu đề do người khác viết nên nằm trong khung dữ liệu.
  - Mỗi thẻ có ít nhất một điều kiện xong, cỡ S hoặc M kèm lý do, và dòng "Từ đâu". Agent **không** đề xuất người phụ trách hay sprint.
  - Khối sai khuôn hoặc viết dở → không tạo nửa danh sách; app nói sai ở đâu, có nút "Nhờ AI sửa lỗi". Chỉ khối mới nhất tạo được thẻ; khối cũ vẫn xem được.
  - App chỉ đọc khối trong câu trả lời của lượt "Soạn thẻ" (tin của "Nhờ AI sửa lỗi" cũng là một lượt như vậy) và của các tin người dùng nhắn tiếp sau đó bằng nút "Gửi", tới khi có tin kèm phần khác của app (như R49). Một câu trả lời có từ hai khối trở lên là sai khuôn; app không tự lấy khối nào.
- R44. **Màn thẻ nháp.** Hiện trọn từng thẻ, sửa được, bỏ chọn được. Ký tự không nhìn thấy hiện thành dấu có mã và thẻ đó mặc định không chọn (như R10b). Chuỗi giống khoá bí mật hiện ở dạng đã che, đúng bản sẽ gửi.
  - Tiêu đề trùng với bất kỳ thẻ nào trên bảng, sau khi bỏ hoa thường, dấu câu và khoảng trắng (chữ rộng và chữ hẹp tiếng Nhật coi là một) → nhãn "Giống WS-12", mặc định không chọn. Người dùng tự chọn lại thẻ đang mang nhãn này là đã đồng ý trùng, nên lúc gửi app không hỏi lần nữa.
  - Thẻ còn lỗi mà vẫn được chọn → nút tạo tắt. Thiếu người, cỡ hay điều kiện xong không phải lỗi ở bước này: Backlog cho phép, thẻ chỉ mang nhãn "thiếu …".
  - Chưa nối trạm, chưa ghép project, mất kết nối hoặc trạm lệch phiên bản → vẫn soạn và xem được, nút tạo tắt kèm lý do. App không xếp hàng tạo ngầm. Có nút chép ra Markdown.
- R45. **"Đưa … thẻ vào Backlog"** gửi lần lượt theo thứ tự, xếp vào cuối Backlog, mỗi thẻ một mã riêng tính từ nguồn, vị trí và nội dung thẻ. Trên cùng một máy, bấm lại, mất câu trả lời hay mở lại app không tạo thẻ trùng.
  - Mất kết nối, hoặc trạm từ chối một thẻ → **dừng ngay** để giữ thứ tự, ghi "Đã tạo 3/7", nút đổi thành "Tạo tiếp 4 thẻ". Thẻ đã tạo không bị xoá.
  - Thẻ đã gửi mà chưa có câu trả lời → "Tạo tiếp" gửi lại đúng mã cũ và nội dung cũ **trước**; chỉ sau đó mới so tiêu đề với bảng mới nhất. Trùng tiêu đề với thẻ khác → dừng và hỏi.
  - Không đủ chỗ trong trần số thẻ của project → báo trước, không tạo thẻ nào.
  - Chat ghi lại thẻ nháp nào đã thành thẻ nào; mở lại chat vẫn thấy "Đã tạo WS-21", thẻ nháp đó khoá lại.
- R46. **Thẻ phải làm sau thẻ khác: bản đầu chỉ nhắc.** Màn thẻ nháp ghi "Làm sau thẻ 1" và thêm một dòng vào yêu cầu: "Làm sau: …. Nếu chưa thấy phần đó trong code thì dừng và báo." Dòng này viết theo ngôn ngữ app của người tạo thẻ, tiếng Việt hoặc tiếng Nhật. Người dùng thấy dòng này và xoá được. Máy không tự chặn.
- R47. **Đổi bảng dán hoặc file thành thẻ nháp**, không qua agent, tối đa 200 dòng một lần. Nhận: ô chép từ Excel rồi dán, file CSV, Markdown (bảng, hoặc danh sách: mục cấp một là thẻ, mục con vào yêu cầu). CSV tự nhận dấu ngăn cột, UTF-8 hoặc Shift-JIS, và cho chọn lại cách đọc. Mở thẳng `.xlsx`, `.docx` không có ở bản đầu. File chỉ được đọc trên máy, không được lưu lại.
- R48. **Cột nào vào ô nào.** App đoán theo tên cột tiếng Việt, Nhật và Anh; người dùng xem kèm dòng đầu tiên làm ví dụ, rồi sửa lại được.
  - Cỡ chỉ nhận đúng S, M, L; "3 ngày" thì để trống và hiện chữ gốc, app không tự quy đổi. Người phụ trách phải khớp đúng tên một thành viên; tên lạ thì hỏi một lần cho mỗi tên. Xuống dòng trong ô điều kiện xong thành từng điều kiện.
  - Không bỏ gì trong im lặng: cột chưa dùng tới được liệt kê, mỗi cột có nút "Thêm vào yêu cầu"; dòng bị bỏ qua ghi số dòng và lý do.
  - Đưa lại đúng file cũ không sinh thẻ trùng trên máy đó; file đã sửa thì so tiêu đề như R44. App không đồng bộ hai chiều với file.
- R49. **AI gợi ý sprint.** Ở màn Lập sprint, "Nhờ AI gợi ý" mở chat kèm danh sách thẻ Backlog. Agent trả một khối: mục tiêu, thẻ nào nên vào sprint, thứ tự kèm lý do, thẻ nào nên tách, điều kiện xong nên thêm.
  - App chỉ nhận số thẻ có thật và đang ở Backlog. Bấm nhận thì gợi ý đổ vào **kế hoạch** (R37), chưa gửi gì tới trạm; kế hoạch đang soạn dở thì hỏi trước khi thay.
  - Điều kiện xong đề xuất hiện cạnh chữ đang có, người dùng nhận từng thẻ; nhận thì lưu vào thẻ như R5. Lịch sử thẻ ghi "AI đề xuất" và ai nhận (R34); trạm cũ chưa biết dấu này thì thẻ vẫn lưu, chỉ thiếu dấu. Thẻ nên tách chỉ được nói bằng chữ, app không tự tách.
  - Agent không gợi ý người làm. App bỏ qua mọi tên người trong khối này.

### 4.9 Ghi nhớ tạm và bài học

> Owner chốt 2027-01-01: người bấm đóng sprint chốt bài học, không cần đủ phiếu; thiếu bài học thành công hoặc thất bại thì chỉ nhắc; ghi nhớ của thẻ tự gửi lên trạm theo điều kiện ở F15 R37 (ADR-043). Cách tạo ghi nhớ và cách ghi vào repo: F15 §4.5.

- R50. **Ghi nhớ tạm của sprint**: session làm một thẻ tạo ghi nhớ đủ điều kiện ở F15 R37 → app gửi lên trạm, gắn với thẻ. Gửi theo hàng chờ như kết quả (R25), gửi lại không tạo bản thứ hai. Mỗi thẻ tối đa 20, mỗi sprint tối đa 500; quá thì bỏ cái mới và báo ở danh sách.
  - **Không áp** cho session review một PR (R21b: không tạo ghi nhớ) và session sửa theo góp ý trên GitHub (R23c: ghi nhớ ở lại máy, bấm mới đưa lên).
  - Thuộc **sprint của thẻ lúc session bắt đầu**. Gửi muộn sau khi sprint đó đóng → vẫn vào danh sách của sprint đó, có dấu "đến muộn", không được đánh dấu sẵn. Quá 30 ngày thì trạm không nhận; ghi nhớ còn trên máy.
  - **Trạm cũ chưa có phần này**: trạm mới nói mình nhận được ghi nhớ ở lời chào. Trạm không nói → app giữ ghi nhớ trên máy, hàng chờ của thẻ không bị kẹt, và "Ghi nhớ" ghi "Trạm cần cập nhật". Ghi nhớ đi đường riêng, không nằm trong bảng hay dòng thay đổi, nên **không tăng số phiên bản kết nối** (R33). App cũ đóng sprint trên trạm mới → như "chọn sau".
- R51. **Xem trong sprint**: thanh trên của bảng có "Ghi nhớ (n)". Mọi thành viên xem được, thêm, sửa, và bấm **"Muốn giữ"**; tên người bấm hiện ở ghi nhớ đó. Mọi lần sửa có trong lịch sử (R34).
- R52. **Chọn khi đóng sprint**: màn đóng sprint có ba phần, **Thẻ chưa xong** (R8), **Bài học**, rồi **Xem trước** (F15 R39). Ghi nhớ có người "Muốn giữ" được đánh dấu sẵn. Nhóm bàn với nhau, rồi **người đóng sprint chốt**; như R8, thành viên nào cũng đóng được. Không đếm phiếu và không cần đủ người.
  - Có từ cả hai nơi đóng được sprint: nút "Đóng sprint…" cạnh danh sách sprint ở thanh bên của bảng, và hộp đưa kế hoạch đi ở màn Lập sprint khi đóng sprint cũ để mở sprint mới (R40). Ở hộp đó, chọn bài học là bước làm trước, không bắt buộc; chốt rồi mà thôi đóng sprint thì phần đã chốt vẫn là bài học.
  - **Đóng sprint không chờ bài học.** "Đóng sprint, chọn sau" và "Đóng sprint, tạo PR sau" luôn bấm được. Danh sách còn ở "Ghi nhớ" của sprint đó trong 30 ngày, thành viên nào cũng chốt hay tạo PR sau được. Ghi nhớ đã chọn mà còn thiếu ô hay nguồn, hoặc bị bỏ dấu ở phần Xem trước, thì để nguyên để chọn sau, không tính là bỏ.
  - Chốt xong, trạm ghi ai chốt, chọn gì, bỏ gì. Người khác đang mở màn này thấy kết quả ngay và không chốt lần hai được.
  - **Hai người cùng sửa một ghi nhớ**: lần lưu dựa trên bản cũ bị từ chối; ghi nhớ hiện "vừa đổi", chữ đang gõ vẫn còn, người sửa xem bản mới rồi lưu lại. Không tự trộn hai bản. Ghi nhớ đã chọn mà "vừa đổi" thì phải xem lại rồi mới chốt được. Bấm "Muốn giữ" không tính là sửa.
  - Trạm chỉ giữ danh sách. File và PR do máy của người bấm tạo. Máy đó không tạo được PR → bài học vẫn ở trạng thái đã chọn, người khác bấm "Tạo PR bài học" thay. Trạm giữ link PR để không ai tạo hai lần.
    - Bấm "Tạo PR bài học" thì máy đó giữ việc này trên trạm 15 phút; máy khác bấm lúc đó được báo là đang có máy tạo, và chưa ai sửa được bài học đó. Giữ việc xong, máy so số bản của từng bài học với bản vừa dựng; khác thì nhường việc và mời xem lại. Không tạo được thì nhường ngay. Đã có PR thì máy khác được chỉ tới link đó.
    - Có PR mà chưa báo được trạm (mất mạng, app tắt) → app báo lại khi nối được trạm và khi mở lại app, trong 30 ngày. Chỉ báo khi sprint đó có ở trạm đang nối.
    - **Giới hạn đã biết**: máy tạo xong PR rồi mất nối quá 15 phút trước khi báo link thì máy khác tạo được PR thứ hai. Hai PR cùng nội dung, nhóm đóng một cái; trạm giữ link tới trước.
    - **Giới hạn đã biết**: app chỉ đẩy được branch và đưa link để người dùng tự tạo PR trên web thì trạm không biết PR đó. Sau 15 phút máy khác tạo được PR thứ hai. Người đã tạo bấm lại "Tạo PR bài học" trên máy mình thì app tìm PR của commit đó và báo link lên trạm (GitHub, GitLab).
  - Ghi nhớ không được chọn: trạm xoá sau 30 ngày. Bản sao lưu của trạm (R32) còn giữ tới khi bị thay.

**Về các con số** (R1, R5, R6, R13, R18, R26, R32, R36, R43, R47): là giá trị bắt đầu, chỉnh lại sau sprint thử đầu tiên bằng PR sửa spec này. Số việc cùng lúc, giờ chạy và trần token trong ngày đổi được ở Settings › Trạm.

## 5. Giao diện
```
┌ Bảng việc ───────┬─ web-shop · Sprint 3 · tới 15/01    [Nhận các việc của tôi] [Tạm dừng nhận việc] [Dừng hết] [+ Thêm việc] ┐
│ Project          │ Backlog         │ Sẵn sàng        │ Đang làm        │ Chờ review      │ Xong            │
│ ▸ web-shop       │ WS-14 Xuất CSV  │ WS-12 Lọc theo  │ WS-11 Màn tìm   │ WS-09 Sửa đăng  │ WS-07 Đổi màu   │
│ Sprint           │ Cỡ L · cần tách │ ngày            │ kiếm            │ nhập            │ nút             │
│ ▸ Sprint 3       │                 │ Cỡ S · Bình     │ Cỡ M · An       │ Cỡ S · Bình     │                 │
│ [x] Việc của tôi │                 │ Đã nhận         │ Đang ở bước test│ Chờ An review   │                 │
└──────────────────┴─────────────────┴─────────────────┴─────────────────┴─────────────────┴─────────────────┘
```
- Thêm màn **Bảng việc** ở thanh icon (F16 R2, `Ctrl+6`). Sidebar có project, sprint và bộ lọc "Việc của tôi". Khung chính là năm cột, dùng hết bề rộng và hết chiều cao còn lại của màn: các cột cao bằng nhau tới đáy, cột nhiều thẻ thì cuộn riêng, tiêu đề và các nút phía trên đứng yên. Màn nhớ project đang chọn: mở lại app thì hiện lại project đó; project đã bị gỡ khỏi app thì về theo project đang chọn.
- Ẩn được từng cột: nút « ở tên cột → cột thu lại thành một dải hẹp, có tên cột viết dọc và số thẻ; bấm vào dải → cột hiện lại. Các cột đang mở chia đều bề ngang còn lại. Luôn còn ít nhất một cột mở: cột mở cuối cùng không có nút ẩn. Kéo thẻ thả lên dải được: dải đổi màu lúc thẻ ở trên, luật chuyển thẻ như với cột mở (R9), thẻ vào cuối cột đó, cột vẫn ẩn, và có dòng báo thẻ đã sang cột nào. App nhớ cột ẩn theo từng project, cửa sổ project nhớ riêng (F16 R25); mặc định mở cả năm cột. Ẩn cột chỉ đổi cách xem ở máy này, không đổi thẻ hay bảng của người khác.
- Chi tiết thẻ mở bên phải, nằm đè lên vùng bảng và cao bằng vùng đó, không đẩy cột, bề rộng theo F16 R31; đóng bằng nút × hoặc `Esc`. Nội dung: yêu cầu, điều kiện xong, người phụ trách, cỡ, workflow, tiến độ, link PR, bình luận, lịch sử. Nút hiện theo trạng thái: "Nhận", "Bắt đầu", "Trả lại", "Cần sửa", "Xác nhận xong"; "Mở session" khi session nằm trên máy này.
- Chữ trên thẻ nói đủ nghĩa: "Cỡ S", "Đang ở bước test", "Chờ An review".
- Kéo thẻ được. Mọi thao tác kéo đều có mục "Chuyển sang" dùng bằng bàn phím (NFR-09).
- Settings › Trạm (F12 R26): địa chỉ, dấu nhận dạng chứng chỉ, mức nhận việc, giờ chạy, số việc cùng lúc, trần token trong ngày. Địa chỉ chỉ ở một chỗ, sửa ngay tại phần "Trạm nhóm". Chưa nối trạm → màn Bảng việc hiện hướng dẫn nối.
- **Lập sprint** chiếm trọn vùng bảng như màn nhận việc, không phải hộp thoại. Trên cùng là tên, ngày, mục tiêu; bên trái là Backlog, bên phải là thẻ trong kế hoạch theo thứ tự; dưới cùng là khối lượng từng người, phần còn thiếu và nút đưa đi. Xếp thứ tự bằng kéo thả hoặc bàn phím (NFR-09). Bấm vào mục còn thiếu thì mở thẻ để điền.
- **Đóng sprint** chiếm trọn vùng bảng như màn nhận việc, ba phần ở trên cùng: "Thẻ chưa xong", "Bài học" và "Xem trước" (R52; hình và component ở F15 §5). Sprint không có ghi nhớ nào thì chỉ có phần đầu.
- **Thẻ nháp** cũng chiếm trọn vùng: bên trái là danh sách có ô chọn, bên phải là thẻ đang xem, dưới cùng là số thẻ đã chọn và nút đưa vào Backlog. Mở từ khối thẻ nháp trong chat, hoặc từ menu của "+ Thêm việc": "Nhờ AI soạn" và "Dán bảng hoặc mở file". Từ file thì có thêm bước ghép cột trước màn này.
- Cửa sổ project (F16 R24) chỉ hiện bảng của project đó.
- Chữ có đủ tiếng Việt và tiếng Nhật (NFR-10).

## 6. Dữ liệu và API
Tên cột, tên lệnh và schema chính thức chốt ở `plan.md` và `contracts`; phần này chốt nội dung.

**Ở trạm** (một file SQLite riêng của trạm):

| Bảng | Nội dung chính |
|---|---|
| `members`, `devices`, `invites` | Người, máy, bản băm của khoá, mã mời, lúc thu hồi |
| `projects`, `sprints` | Ký hiệu, tên, địa chỉ repo đã bỏ thông tin đăng nhập; mục tiêu, ngày bắt đầu và kết thúc |
| `cards` | Số việc, tiêu đề, yêu cầu, điều kiện xong, workflow (mặc định `implement`), cỡ, người phụ trách, cách làm (agent / tự làm), thứ tự, trạng thái, cờ bị chặn, số bản |
| `claims` | Thẻ, máy đang giữ, mã giữ, bước hiện tại, lần báo cuối, nhánh, commit, link PR, kết quả check (đạt / trượt) |
| `notes` | Ghi nhớ tạm (R50): loại, tiêu đề, chuyện gì, vì sao, lần sau làm gì, đường dẫn trong repo, tag; thẻ, sprint, commit, link PR; người và máy gửi; ai muốn giữ; đã chọn hay bỏ; tên file, loại, tóm tắt và nguồn (link PR hoặc đường dẫn trong repo) đã sửa lúc xem trước; link PR bài học. Không có khối code, prompt, hội thoại, finding hay lý do lúc duyệt; chữ thường có thể nhắc tên hàm hay tên file (F15 R36, R37) |
| `comments`, `changes` | Bình luận; lịch sử có số thứ tự tăng dần, có dấu lần nào thêm điều kiện xong do AI đề xuất (R49) |

**Ở app** (`aidev.db`, 02 §10.1): `board_link` (thẻ nối với session nào), `board_accept` (đã nhận nội dung nào), `board_outbox` (hàng chờ gửi), `board_cache` (bản sao để xem; tải lại được, không phải nguồn sự thật), `board_plan` (kế hoạch đang soạn và mã của lần đưa đi, R37, R41).

**Lệnh của app** (02 §11): nối và ngắt trạm, xác nhận chứng chỉ, ghép project, lưu thẻ, chuyển thẻ, nhận, bắt đầu, trả lại, review, mở và đóng sprint, soạn, bỏ, đưa đi và đưa tiếp kế hoạch, tạo thẻ từ thẻ nháp, tạm dừng, dừng hết, lưu và bỏ ghi nhớ, "Muốn giữ", chốt bài học, ghi link PR bài học. Tất cả chỉ từ màn hình (INV-10), trừ phần engine tự báo tiến độ và tự lấy thẻ đã nhận (R13).

**Tách session để sửa (R23):** `session.fork` hiện giữ nguyên yêu cầu và tham số của session nguồn. Cần nhận thêm yêu cầu, tham số và budget cho lần sửa. Commit cấu hình của lần sửa là commit nguồn (02 §3.9), nên màn nhận hiện đúng bản workflow ở commit đó.

**Event audit** (F13 R1): `board_card_accepted`, `board_card_claimed`, `board_card_released`, `board_station_changed`, `board_drafts_sent`, `board_draft_created`, `board_notes_sent`, `board_lessons_chosen`. Chỉ có mã thẻ, số việc, mã lệnh, mã session, mã băm và lý do ngắn; không có yêu cầu của thẻ hay khoá. Người làm (`actor`, F13 R2) của việc giữ và trả thẻ: `user` khi người dùng bấm, `system` khi app tự lấy hoặc tự trả thẻ.

## 7. Tiêu chí chấp nhận
AC-17-01 thử trên hai máy thật. Các tiêu chí còn lại chạy tự động với agent giả.

- AC-17-01: Hai người, hai máy Windows, một trạm, một thẻ cỡ S → thẻ đi từ "Backlog" tới "Xong" với PR thật.
- AC-17-02: Nhận 3 thẻ một lần ở mức 1 → cả 3 chạy lần lượt, không phải bấm thêm, và đều dừng ở bước duyệt trước PR.
- AC-17-03: Mức 0, thẻ đã nhận → không chạy cho tới khi bấm "Bắt đầu".
- AC-17-04 (INV-24): Hai máy cùng xin giữ một thẻ → một máy được; máy kia nhận lỗi đã có người giữ và không tạo session.
- AC-17-05 (INV-22): Sửa yêu cầu sau khi nhận → không tự chạy, thẻ hiện "Cần nhận lại".
- AC-17-06 (INV-21, INV-22): File workflow đổi hoặc chưa tin cậy → không chạy, hiện lý do.
- AC-17-07: Đã có 3 việc chờ duyệt, hoặc 2 việc lỗi liên tiếp, hoặc chạm trần token trong ngày → không lấy việc mới, hiện lý do.
- AC-17-08: Bấm "Tạm dừng nhận việc" rồi mở lại app → vẫn đang tạm dừng.
- AC-17-09: Bấm "Dừng hết" và xác nhận → mọi session từ thẻ đang chạy dừng trong 10 giây (NFR-05), session khác không bị dừng.
- AC-17-10: Ngắt kết nối trạm giữa lúc chạy, tắt và mở lại app, rồi nối lại → bảng đúng, không tin nào mất hay bị ghi hai lần.
- AC-17-11 (INV-24): Trả lại thẻ của máy mất liên lạc, rồi máy đó quay lại → kết quả cũ thành bình luận, trạng thái không đổi.
- AC-17-12: Người phụ trách gọi thẳng lệnh "Xác nhận xong" → trạm từ chối.
- AC-17-13: "Cần sửa" rồi nhận lại và chạy trên máy có session trước → session mới bắt đầu từ commit cuối cũ, yêu cầu có lý do, đủ bốn điều kiện của F10 R8b thì commit mới nằm trong PR cũ và thẻ giữ nguyên link; không đủ thì PR mới được tạo, PR cũ không có commit nào thêm, thẻ ghi PR mới thay PR cũ.
- AC-17-14 (INV-23): Đặt khoá mẫu vào yêu cầu, bình luận và lỗi session → dữ liệu trạm không chứa khoá đó.
- AC-17-15 (INV-23): Chạy một thẻ rồi quét dữ liệu trạm → không có mã nguồn, nội dung thay đổi hay hội thoại.
- AC-17-16: Agent giả in toàn bộ môi trường của nó → không có khoá trạm.
- AC-17-17: Thu hồi một máy → máy đó không đọc hay ghi được nữa.
- AC-17-18: Khôi phục bản sao lưu hôm trước → app nối lại và hiện đúng bản đó.
- AC-17-19: Không nối trạm → mọi tính năng cũ của app chạy như trước, không có kết nối nào tới trạm.
- AC-17-20: Nối trạm lần đầu → app hiện dấu nhận dạng của chứng chỉ; chưa xác nhận thì trạm chưa nhận được mã mời. Xác nhận xong, mở lại app → nối luôn, không hỏi lại.
- AC-17-21: Trạm trả chứng chỉ khác bản đã xác nhận → app không nối, không gửi khoá, không có nút bỏ qua; xác nhận dấu mới ở Settings › Trạm → nối lại được, không cần mã mời mới.
- AC-17-22: Thẻ dùng `implement`: cỡ S → budget session 500 000 token; cỡ M → 2 000 000 token (hoặc trần app nếu thấp hơn) và bước duyệt plan có chạy; cỡ L → không sang được "Sẵn sàng".
- AC-17-23: "Cần sửa", đổi người phụ trách sang máy không có session trước → màn nhận ghi rõ sẽ làm lại từ base; máy có session trước nhưng không còn commit của nó → cũng vậy, với lý do riêng; chưa đồng ý thì không có session nào được tạo.
- AC-17-24 (R3): Trạm có project cùng địa chỉ repo → màn Projects › Tổng quan gợi ý đúng project đó và chưa ghép khi chưa xác nhận. Xác nhận xong, mở lại app → vẫn ghép, không hỏi lại. Chưa ghép → không gửi gì về project đó.
- AC-17-25 (R8): Đang có sprint mở → mở sprint thứ hai bị từ chối. Đóng sprint còn 3 thẻ chưa xong, chọn 1 thẻ về backlog và 2 thẻ sang sprint sau → từng thẻ ở đúng chỗ; thẻ đang làm giữ nguyên máy và mã giữ. Chọn đưa thẻ "Đang làm" hoặc "Chờ review" về backlog → bị từ chối, không đổi gì.
- AC-17-26 (R19): Máy không tự tạo được PR (không có `gh`, hoặc không có remote) → thẻ ở lại "Đang làm" và nhắc dán link; dán link → "Chờ review". Thẻ "tự làm": bấm "Bắt đầu" không tạo session, dán link → "Chờ review".
- AC-17-27 (R20): Session của thẻ lỗi, hoặc người phụ trách từ chối ở bước duyệt → thẻ ở lại "Đang làm" với cờ "bị chặn" kèm lý do, và không có session mới nào tự được tạo.
- AC-17-28 (R26): Máy giữ thẻ im lặng 29 phút → thẻ hiện bình thường; quá 30 phút → hiện "mất liên lạc", thẻ vẫn thuộc máy đó. Thành viên khác bấm "Trả lại" → thẻ về "Sẵn sàng" và mã giữ cũ hết hiệu lực.
- AC-17-29 (R28): Hai người cùng sửa một thẻ từ cùng một bản → người lưu sau bị từ chối, thấy bản mới cạnh chữ mình vừa viết, chữ đó không mất.
- AC-17-30 (R33): App và trạm lệch phiên bản kết nối → bảng chỉ xem, ghi rõ bên cần cập nhật; app không gửi lệnh nào và không lấy việc.
- AC-17-31 (R34): Mỗi thay đổi trên trạm có một dòng lịch sử gồm người, máy, lúc và nội dung đổi; lệnh `UPDATE` hay `DELETE` trên bảng lịch sử bị từ chối.
- AC-17-32 (R10b): Thẻ có yêu cầu gần chạm trần ở R5 (19 900 ký tự và một điều kiện xong ngắn), trong đó có một ký tự đổi hướng chữ → màn nhận hiện đủ yêu cầu, ký tự đó hiện thành dấu có mã kèm dòng cảnh báo, thẻ mặc định không được chọn; chuỗi đưa cho agent giống hệt chuỗi đã hiện.
- AC-17-33 (R32b): Trên Windows và Linux: thư mục trạm tạo ra chỉ tài khoản chạy trạm và quản trị viên đọc được. Mở quyền cho người khác → trạm không khởi động (thư mục dữ liệu) hoặc không ghi bản sao lưu mới (thư mục sao lưu), kèm thông báo. Bản sao lưu không có khoá riêng của chứng chỉ.
- AC-17-34 (F12 R26): Settings › Trạm: chưa nối → chỉ hiện phần nối; đã nối → hiện địa chỉ, dấu nhận dạng, phiên bản và bốn giá trị của máy này; lưu xong mở lại app vẫn còn; khoá của máy không hiện ở đâu.
- AC-17-35 (F16 R2, R13): `Ctrl+6` hoặc bấm icon → mở màn Bảng việc theo project đang chọn; chưa nối trạm → màn hiện hướng dẫn nối, có nút mở Settings › Trạm.
- AC-17-36 (R14, R33): Trạm khác phiên bản → dòng "Chờ:" ghi trạm khác phiên bản, không ghi mất kết nối.
- AC-17-37 (R12, R14): Ở mức 1, trạm từ chối thẻ trên cùng ba lần liên tiếp → thẻ đó hiện lý do, máy chạy thẻ kế tiếp; đổi thẻ hoặc bấm "Nhận tiếp" → thẻ được xét lại. Từ chối một hoặc hai lần rồi được → thẻ đó vẫn chạy trước.
- AC-17-38 (R17): Bấm "Dừng hết" khi có một session đang chạy, một đang chờ duyệt, một đang chờ người dùng nhập và một đang chờ session con → câu hỏi xác nhận nói ba session được giữ; xác nhận → chỉ session đang chạy bị huỷ.
- AC-17-39 (R24): Máy ghép 9 project → bảng nào cũng cập nhật; bảng của project không được nghe trực tiếp hiện bản không cũ quá 60 giây khi đang mở, và máy không tự lấy việc theo bản cũ hơn thế.
- AC-17-40 (R11, R26): Ở mức 1 và không tạm dừng, bấm "Trả lại" thẻ máy này đang giữ → thẻ về "Sẵn sàng", máy không tự chạy lại thẻ đó, thẻ hiện lại nút nhận; bấm nhận → thẻ lại được chạy. Thành viên khác trả lại thẻ của máy mất liên lạc, rồi máy đó nối lại → cũng vậy.
- AC-17-41 (§5): Ẩn "Backlog" và "Xong" ở project A → còn hai dải hẹp có tên và số thẻ, ba cột còn lại rộng bằng nhau; mở lại app → vẫn vậy, còn project B vẫn đủ năm cột. Thả thẻ đang ở "Chờ review" lên dải "Xong" → kiểm và hỏi như khi thả vào cột mở (R9, R21); được chuyển → số thẻ của dải tăng, cột vẫn ẩn, có dòng báo; không được chuyển → thẻ về chỗ cũ và có lý do. Ẩn dần tới khi còn một cột mở → cột đó không có nút ẩn. Ẩn và hiện được chỉ bằng bàn phím, tên nút đọc rõ cột nào và bao nhiêu thẻ (NFR-09).
- AC-17-42: Lúc nhận đủ điều kiện sửa tiếp, trước khi bắt đầu có người đẩy commit nối tiếp vào PR → không có session nào được tạo, lần nhận hết hiệu lực, màn nhận ghi commit đó của ai; lịch sử bị viết lại → ghi "Sẽ mở PR mới" kèm lý do. Lúc bắt đầu mà mất mạng tới GitHub → chưa bắt đầu, lần nhận còn, bảng ghi lý do; người dùng chọn "Mở PR mới" ở màn nhận → thẻ chạy được, không đọc PR cũ.
- AC-17-43: Thẻ "Chờ review", PR có 3 góp ý mới → thẻ hiện "3 góp ý mới" ở máy đã tạo PR, máy khác không hiện. Giao sửa → thẻ vẫn ở "Chờ review", không lệnh nào được gửi tới trạm; sửa xong, "Cần sửa" lần sau tách từ commit của lần sửa đó.
- AC-17-44: Đang sửa theo góp ý thì thẻ bị "Cần sửa" và được nhận lại → máy không tự bắt đầu thẻ đó, bảng ghi "Chờ: đang sửa PR này theo góp ý"; session sửa xong thì thẻ chạy, tách từ commit mới nhất.
- AC-17-45 (R17, R23c): Có một session từ thẻ và một session sửa theo góp ý đang chạy → số việc cùng lúc của R13 chỉ tính một; bấm "Dừng hết" thì câu xác nhận đếm hai session sẽ bị huỷ, xác nhận → cả hai dừng. Session sửa đang chờ duyệt → được giữ và được đếm vào số giữ lại.
- AC-17-46 (R36, R37): Soạn kế hoạch 9 thẻ, gán một người cho 5 thẻ cùng lúc, đổi thứ tự, đóng màn rồi mở lại app → kế hoạch còn nguyên; trạm chưa nhận lệnh nào và máy khác không thấy gì đổi. Ngắt nối hoặc bị thu hồi khoá rồi nối lại đúng người, đúng trạm → kế hoạch còn; nối lại với người khác hoặc trạm khác → kế hoạch không còn.
- AC-17-47 (R38): Có người sửa yêu cầu của một thẻ trong kế hoạch → dòng đó "vừa đổi", nút đưa đi tắt; người lập xem và xác nhận → nút bật lại. Có người huỷ một thẻ khác → dòng đó báo đã huỷ và không được gửi.
- AC-17-48 (R39, R40): Kế hoạch có thẻ thiếu người phụ trách, thẻ thiếu điều kiện xong và thẻ cỡ L → màn ghi đúng từng mục như khi chuyển lẻ thẻ đó (R5), nút đưa đi tắt; gọi thẳng lệnh cũng bị từ chối và trạm không nhận gì.
- AC-17-49 (R40, INV-22): Chưa có sprint mở, đưa 9 thẻ đi → một sprint được mở, 9 thẻ ở "Sẵn sàng" đúng thứ tự, đúng người và cỡ; không máy nào chạy thẻ nào khi người phụ trách chưa nhận.
- AC-17-50 (R40, R8): Đang có sprint mở với 3 thẻ chưa xong → hộp xác nhận nêu cả hai đường bỏ một thẻ đã "Sẵn sàng" (huỷ thẻ, hoặc giữ tới lúc đóng sprint); chọn đóng và mở sprint mới, 1 thẻ về Backlog, 2 thẻ sang sprint sau: từng thẻ ở đúng chỗ và các thẻ trong kế hoạch vào sprint mới. Chọn thêm vào sprint đang mở → không sprint nào đóng hay mở.
- AC-17-51 (R41): Mất kết nối sau thẻ thứ 5, và một lần khác sau khi trạm đã làm lệnh nhưng trả lời bị mất → màn ghi "Đã đưa 5/9"; tắt mở app rồi bấm "Đưa tiếp" → đủ 9 thẻ, chỉ một sprint, lịch sử mỗi thẻ không có dòng nào lặp. Mất kết nối đúng giữa hai lệnh của một thẻ, kể cả khi câu trả lời của lệnh đầu bị mất → "Đưa tiếp" vẫn đưa thẻ đó đi, không hiện "vừa đổi"; có người khác sửa thẻ trong lúc dừng → hiện "vừa đổi" và thẻ đó không đi.
- AC-17-52 (R41): Trạm từ chối thẻ thứ 3 vì vừa có người sửa → 8 thẻ kia vẫn đi, thẻ thứ 3 ở lại kế hoạch kèm lý do. Thẻ dừng ở giữa hai lệnh → ghi đã có người mới mà chưa "Sẵn sàng"; bỏ ra và chọn trả lại → người và cỡ về như cũ.
- AC-17-53 (R42, R43, INV-10): Trong chat của project, bấm "Soạn thẻ" → agent trả 8 thẻ, app hiện "8 thẻ nháp"; trạm chưa nhận lệnh nào. Agent tìm cách tự tạo thẻ → không có công cụ nào làm được.
- AC-17-54 (R43): Khối thiếu dấu đóng vì bị dừng giữa chừng, khối có 21 thẻ, thẻ có workflow không tồn tại → mỗi trường hợp nói đúng sai ở đâu, không tạo được nửa danh sách; bấm "Nhờ AI sửa lỗi" → khối mới dùng được, khối cũ chỉ xem.
- AC-17-55 (R44): Trong 8 thẻ có một thẻ trùng tiêu đề với thẻ đã "Xong", một thẻ có ký tự đổi hướng chữ, một thẻ có chuỗi giống khoá → hai thẻ đầu mặc định không chọn kèm lý do, thẻ thứ ba hiện bản đã che; yêu cầu dài quá trần → nút tạo tắt cho tới khi sửa hoặc bỏ chọn.
- AC-17-56 (R45): Mất kết nối sau thẻ thứ 3 trong 7, và một lần khác mất câu trả lời của thẻ thứ 4 dù trạm đã tạo → "Đã tạo 3/7"; tắt mở app rồi "Tạo tiếp" → bảng có đúng 7 thẻ, đúng thứ tự, không thẻ nào lặp, app không hỏi nhầm là trùng tiêu đề.
- AC-17-57 (R44): Chưa nối trạm → vẫn soạn, sửa và chép được, nút tạo tắt kèm lý do; nối và ghép project xong, quay lại chat đó → tạo được.
- AC-17-58 (R46): Thẻ 2 phụ thuộc thẻ 1 → màn ghi "Làm sau thẻ 1", yêu cầu của thẻ 2 có dòng nhắc theo ngôn ngữ app của người tạo; xoá dòng đó rồi tạo → thẻ trên bảng không có dòng nhắc.
- AC-17-59 (R47, R48): Dán 30 dòng từ Excel có ô nhiều dòng, một dòng tiêu đề nhóm, cột "Hạn" và cỡ "3 ngày" → 29 thẻ nháp, dòng bị bỏ ghi số dòng và lý do, "Hạn" nằm ở phần chưa dùng, cỡ trống kèm chữ gốc. File CSV Shift-JIS tiếng Nhật → chữ đọc đúng.
- AC-17-60 (R48): File có "Tanaka" ở 5 dòng, không phải tên thành viên → app hỏi đúng một lần, chọn người xong thì cả 5 thẻ có người đó. Đưa lại đúng file đó → không thẻ nào được tạo thêm.
- AC-17-61 (R49): Khối gợi ý có một số thẻ không tồn tại, một thẻ đã "Xong" và một tên người → app chỉ nhận thẻ hợp lệ đang ở Backlog, nói rõ thẻ nào bị bỏ, không gán ai; bấm nhận → kế hoạch đổi, trạm chưa nhận lệnh nào.
- AC-17-62 (R21b, INV-22): Thành viên khác bấm "Nhờ AI review" ở thẻ "Chờ review" → session được tạo từ PR, có yêu cầu, điều kiện xong và bình luận ghi tên người viết; thẻ, lần giữ và dữ liệu trạm không đổi. Thẻ chưa có link PR, hoặc ở cột khác → không có nút.
- AC-17-63 (R16, R21b): Thẻ có bình luận, chạy session làm thẻ → bình luận không có trong prompt nào.
- AC-17-64 (R50, INV-23): Session làm thẻ kết thúc lúc mất mạng → nối lại thì ghi nhớ lên trạm đúng một lần, đúng thẻ, đúng sprint lúc session bắt đầu dù sprint đó đã đóng; nội dung gửi đi chỉ có các trường ở §6, không có finding hay lý do lúc duyệt. Thử **từng điều** ở F15 R37: `profile` khác `none`, memory bật, có `changes`, có `continue_session`, có `skills` hay `project_instructions`, được nhảy tới kèm finding, prompt lấy output của bước khác, session sửa theo góp ý, session không từ thẻ → mỗi ca đều không gửi gì tới khi người dùng bấm. Trạm cũ → không gửi gì, tiến độ của thẻ vẫn đi.
- AC-17-65 (R51, R52): Hai người bấm "Muốn giữ" hai ghi nhớ → người thứ ba đóng sprint thấy cả hai đã đánh dấu sẵn; bỏ một, giữ một rồi chốt → trạm ghi đúng người chốt; người khác chốt lần nữa bị từ chối. "Chọn sau" → sprint đóng, danh sách còn và chốt được sau.
- AC-17-66 (R52): Chốt ở máy không tạo được PR → bài học còn ở trạng thái đã chọn; máy khác tạo PR được, link hiện ở mọi máy, bấm lần nữa không tạo PR thứ hai. Sau 30 ngày ghi nhớ bị bỏ không còn trong DB của trạm.
- AC-17-67 (R52): Hai người cùng sửa một ghi nhớ → người lưu sau thấy "vừa đổi", chữ đang gõ còn nguyên, bản của người lưu trước không mất. Ghi nhớ đã chọn bị sửa ngay trước lúc chốt → chưa chốt được tới khi xem bản mới.

## 8. Câu hỏi mở
- (Theo đề xuất, Owner duyệt khi gộp PR này) **Lập sprint:** thành viên nào cũng lập được; app không gợi ý người làm; kế hoạch nằm trên máy người lập, không thêm trạng thái chung ở trạm.
- (Theo đề xuất, Owner duyệt khi gộp PR này) **Thẻ nháp:** soạn ngay trong chat, phần kèm nằm trong tin nên không sửa lõi; phụ thuộc giữa các thẻ chỉ nhắc; Excel bằng cách dán hoặc CSV, mở thẳng `.xlsx` để sau.
- (Owner chốt 2026-12-29) **Giới hạn:** dùng các con số ở trên, chỉnh lại sau sprint thử đầu tiên.
- (Owner chốt 2026-12-30, thay lựa chọn ngày 2026-12-29) **Sửa sau review:** sửa tiếp trong PR đang review khi đủ bốn điều kiện, không đủ thì tạo PR mới (R23, F10 R8b, ADR-030).
- (Owner chốt 2026-12-29) **Chứng chỉ HTTPS:** trạm tự tạo, mỗi người xác nhận một lần (R2).
- (Owner chốt 2026-12-29) **Trần token trong ngày** 10 000 000 cho việc từ bảng (R13), và **làm lại từ branch base** khi máy không có session trước (R23b): giữ cả hai.
- (Đóng ở [plan §4](plan.md#4-chứng-chỉ-của-trạm)) Cách trạm tạo chứng chỉ (ADR-019, Hệ quả).
- (Để sau) Trước khi cho người ngoài nhóm dùng mức 1: đọc lại điều khoản gói thuê bao của từng nhà cung cấp cho cách chạy này.
