# F03 — Màn hình session
Trạng thái: approved (Owner duyệt 2026-12-09; §7 chia AC theo phase theo kế hoạch Phase 1, Owner duyệt cùng ngày; R14 sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R1, R8, hình minh hoạ, AC-03-02 đổi nhãn Dừng → Huỷ, Owner duyệt 2026-12-10; §7 AC-03-13 chia Phase 2 / Phase 3 theo Q4-F03-4, Owner duyệt 2026-12-15; §6 thêm query `session.memoryUsage` cho R14, Owner chốt 2026-12-17; R13, AC-03-12 thêm nút "Mở lại" finding `dismissed` theo F09 R12 / 02 §10.3, Owner chốt 2026-12-18, duyệt khi merge PR #269; R14 đổi "mỗi lượt agent" thành "mỗi step run" (review #254), Owner chốt 2026-12-18; R4c, AC-03-17–21 câu trả lời hiện dần (T-04-34, B5 của chạy thử Phase 1), chờ Owner duyệt khi merge PR; R4d, AC-03-22–23 quay lại session đang chạy vẫn thấy chữ đang viết và tin đang xếp hàng, R4c và AC-03-18 sửa cho khớp (T-04-36), chờ Owner duyệt khi merge PR; R4b, R4c, R4d, AC-03-24 engine thoát giữa chừng rồi chạy lại (T-04-35, F16 R29), chờ Owner duyệt khi merge PR; R1, R2 header và dải bước gọn, R3, R3b, R15, AC-03-25–28 cột duyệt và bề rộng hội thoại, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR; R1d nút mở cửa sổ mới nằm trong menu "⋯" (Phase 3), theo review PR #680, chờ Owner duyệt khi merge PR; R5, R6, R7, §5 mở / thu tất cả file, lần chạy cũ thu gọn, sao chép chi tiết event, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R1e, R16, AC-03-29 đến AC-03-31 (góp ý trên PR, ADR-030), Owner chốt hướng 2026-12-30, chờ Owner duyệt câu chữ khi merge PR)   Phase: 1 (tối thiểu cho chat), 2, 3 (xem đầu §4)   Liên quan: INV-01, NFR-01, NFR-05, F01, F06–F11, F15, F16

## 1. Mục tiêu
Nhìn một session là biết: đang ở bước nào, agent đang làm gì, có cần mình không, đã tốn bao nhiêu, và điều khiển được (dừng / tạm dừng / chạy tiếp / fork).

## 2. Phạm vi
- Trong: header, dải bước, thẻ "Cần bạn", 4 tab (Hội thoại, Thay đổi, Kiểm tra, Sự kiện), điều khiển.
- Ngoài: chỉnh sửa file trực tiếp, so sánh nhiều session.

## 3. User story
- Là người dùng, tôi muốn thấy agent đang gọi tool gì theo thời gian thực mà không bị ngập chữ.
- Là người duyệt, tôi muốn duyệt ngay trên màn hình với diff và kết quả kiểm tra bên cạnh.

## 4. Hành vi
**Theo phase:**
- Phase 1 (đủ cho chat F04): R1 (tiêu đề, chip trạng thái, thời gian chạy, Huỷ), R4, R8, R9, R10.
- Phase 2: R1 đầy đủ, R2, R3, R4c, R4d, R5, R6, R7, R11, R14.
- Phase 3: R12, R13 (đi cùng F07); bố cục mới của issue #447: R1a, vị trí nút của R1d, phần dải bước gọn của R2, R3b, R15; góp ý trên PR (F10 R11–R16): R1e, R16.

- R1. **Header**: tiêu đề (sửa được), yêu cầu (một dòng, bấm để bung đầy đủ), workflow + nguồn, project, nhãn mức cô lập, chip trạng thái (+ lý do khi failed), đồng hồ thời gian chạy, thanh budget (token / phút đã dùng so với trần), nút điều khiển theo trạng thái:
  - `running`: Tạm dừng (ở ranh giới bước), Huỷ. Đã bấm Tạm dừng mà bước chưa xong (`SessionDetail.pausePending`, kể cả khi mở lại màn) → nút "Đang tạm dừng…" khoá, chip thêm "Tạm dừng sau bước này".
  - `waiting` / `queued`: Huỷ.
  - `paused`: Tiếp tục, Huỷ.
  - `failed` + resumable: Chạy tiếp… (chọn bước theo 02 §2.5, ghi chú, budget).
  - mọi trạng thái cuối: Chạy lại (mở hộp thoại Session mới điền sẵn cùng workflow + yêu cầu + tham số), Fork (session mới từ commit cuối, F10).
- R1a. **Bố cục header**: hai dòng.
  - Dòng 1: tiêu đề, chip trạng thái, thời gian chạy, nút điều khiển (R1d nằm trong menu "⋯"). Dòng 2: workflow + nguồn, project, mức cô lập, branch, budget, "Chi tiết". Phần còn lại của R1, R1c (yêu cầu đầy đủ, base, link PR) và R11 (số lần gọi Jev) nằm trong "Chi tiết", cùng tiêu đề và branch đầy đủ, step type và nhãn "tự động" của từng bước (R2).
  - Có cảnh báo git theo R1c (base đã tiến, xung đột; chỉ sau bước `git.pr`, trước đó xem ở thẻ duyệt, F09 R13) → thêm dòng thứ ba. Không có → không chiếm chỗ.
  - Chữ bị cắt vì thiếu chỗ (tiêu đề, branch) xem được đầy đủ bằng `title` và trong "Chi tiết" (dùng được bằng bàn phím, F16 R16).
- R1b. **Chip trạng thái** dùng cùng ký hiệu và màu với cây session (F01 R6): `◌ queued`, `▶ running`, `● waiting`, `⏸ paused`, `✓ succeeded`, `✕ failed`, `⊘ cancelled`. Khi `queued`, cạnh chip hiện **lý do chờ** (cùng nội dung tooltip F01 R6, ví dụ "Chờ slot (2/2 đang chạy)").
- R1c. **Dòng git** (session có workspace):
  - branch `aidev/<user>/<seq>-<slug>` (F10 R1), bấm để sao chép;
  - base `origin/<base> @ <sha>`; base đã tiến → "Base đã tiến N commit" và file xung đột nếu có (F10 R5b, cùng dữ liệu F09 R13); chỉ có sau bước `git.pr`, trước đó xem ở thẻ duyệt (T-03-08, Owner chốt 2026-12-21);
  - link PR khi đã có (mở trình duyệt mặc định, chỉ URL `https://`).
- R1d. Nút **Mở trong cửa sổ mới** (F16 R12) nằm trong menu "⋯" của header (R1a). Vị trí này thuộc Phase 3 cùng R1a; tới khi làm R1a, nút vẫn ở góc header.
- R1e. **Dòng góp ý trên PR** (F10 R11, chỉ khi PR do session này tạo): số góp ý mới, số người yêu cầu sửa, số người đã duyệt, và nút "Xem góp ý".
  - PR đã gộp hoặc đã đóng → ghi đúng như vậy, không còn nút giao. Đang sửa → "Đang sửa theo góp ý" kèm link tới session sửa. Đọc lỗi → giờ đọc cuối và lý do.
  - Không có góp ý, không có lỗi và PR còn mở → không chiếm chỗ. Dòng này đứng cùng chỗ với cảnh báo git của R1a.
  - Nhiều session cùng một PR → dòng hiện ở session đẩy gần nhất; session cũ chỉ có link tới session đó.
- R2. **Dải bước**: danh sách bước của snapshot theo thứ tự; mỗi bước: tên, step type, trạng thái, số lần thử, thời lượng. Trạng thái bước dùng ký hiệu: `✓` qua, `✕` trượt, `▶` đang chạy, `·` chưa chạy, gạch ngang = bỏ qua (`when` sai). Bước đích của vòng lặp hiện `↺ n/max` (R12). Bấm bước → lọc tab Hội thoại/Kiểm tra theo bước đó. Bước `policy` do kernel chèn có nhãn "tự động". Dải bước gọn trên một dòng, không đủ chỗ thì xuống dòng; step type và nhãn "tự động" không chiếm chỗ mà nằm trong `title`, `aria-label` và "Chi tiết" (R1a). Bước bị bỏ qua vẫn hiện tên, gom ở cuối dải sau nhãn "bỏ qua:"; các bước còn lại giữ thứ tự của snapshot.
- R3. **Thẻ "Cần bạn"** (khi `waiting`): vị trí theo R3b; nội dung theo loại approval (F09), approval lấy theo `SessionDetail.pendingApprovalId`. Header có nút "Mở thẻ duyệt" khi có id: cuộn tới thẻ và focus như Ctrl+Shift+N (F16 R13). Session cha `waiting(children)` hiện danh sách con và trạng thái, bấm để mở con.
- R3b. **Vị trí thẻ "Cần bạn"** theo bề rộng khung chính (không tính thanh icon và sidebar), áp cho mọi loại thẻ:
  - **Từ 1 100 px: cột duyệt** rộng 380 px ở bên phải, cạnh các tab. Nội dung thẻ cuộn riêng; dòng lý do (F09 R15), ô nhận xét và các nút luôn thấy ở đáy cột. Đổi tab không làm mất cột.
  - **Hẹp hơn 1 100 px: thanh** nằm giữa dải bước và các tab, gồm tên thẻ, tóm tắt hoặc dòng lý do, các nút và "Mở rộng". Bấm "Mở rộng", "Yêu cầu sửa" hoặc "Từ chối" → thanh bung ra tại chỗ, có đủ nội dung thẻ và ô nhận xét; hai nút sau đưa focus vào ô nhận xét. Thẻ `input` và thẻ quyết định (F09 R3, R11) chỉ có nút "Trả lời…" để mở, không chọn được phương án ngay trên thanh.
  - Thẻ có dòng trạng thái base (F09 R13) → thanh cũng hiện dòng đó mà không phải mở rộng, tách khỏi dòng lý do và không đổi kiểu nút. Không có → không chiếm chỗ.
  - Dòng lý do và dòng trạng thái base không bị cắt: thiếu chỗ thì xuống dòng.
  - Kéo cửa sổ qua mốc 1 100 px khi đang viết nhận xét → chữ đã viết còn nguyên.
- R4. **Tab Hội thoại**: transcript theo lượt agent. Text hiển thị markdown (an toàn, không HTML thô). Tool call thu gọn một dòng (`Edit src/a.ts ✓`, `Bash npm test ✗`), bấm để bung input/kết quả. Tool bị chặn hiện màu cảnh báo + quy tắc. Tải theo trang (cuộn lên tải thêm), tự cuộn khi đang ở cuối.
- R4b. **Dòng "đang làm gì"** (Owner báo 2026-12-26: màn hình đứng yên khi chờ): khi session chưa xong, ngay dưới dòng cuối của hội thoại có một dòng gồm tên bước, việc đang làm và đã bao lâu; hội thoại dài thì dòng này ghim ở đáy khung, nên vẫn thấy khi đang xem đoạn cũ. Tab khác và lúc lọc theo bước khác vẫn có dòng này, chi tiết tới mức bước. Engine bị ngắt (F16 R29): dòng này chỉ báo "Engine đã dừng", không spinner, không đồng hồ, tới khi engine chạy lại.
  - Đang làm (có vòng quay): chuẩn bị thư mục làm việc trước bước đầu; agent chuẩn bị / suy nghĩ / chạy công cụ (tên công cụ và đối tượng, công cụ chưa xong gọi sớm nhất); chờ chạy lại sau lỗi tạm thời; check, policy, quyết định, commit, PR đang chạy; chuyển sang bước tiếp theo.
  - Đang chờ (ký hiệu của R1b, không có vòng quay): chờ bạn trả lời thẻ, chờ session con, xếp hàng, chờ lượt provider / hạn mức / khoá của check (cùng lý do với R1b).
  - Thời gian tính từ lúc bước bắt đầu, hoặc từ mục transcript gần nhất khi agent đang chạy: số tăng mãi nghĩa là chưa có gì mới từ lúc đó. Trạng thái cuối và `paused` không có dòng này.
  - Không phải live region (trình đọc màn hình không đọc lại mỗi giây); tắt chuyển động thì vòng quay đứng yên, đồng hồ vẫn chạy.
- R4c. **Câu trả lời hiện dần** (02 §5 "Chữ dở", §11): trong lúc agent viết, khối chữ đang viết hiện ở cuối lượt, cập nhật tối đa 10 lần/giây; áp dụng cho chat (F04) và mọi bước agent của workflow.
  - Chỉ hiện phần engine đã che secret và đã ổn định; phần đuôi chưa ổn định (có thể là đầu một khoá) chưa hiện. Phần model suy nghĩ không hiện, như trước.
  - Chữ hiện theo từng từ: phần đã ổn định dừng ở khoảng trắng hoặc xuống dòng gần nhất. Chữ không có khoảng trắng (như tiếng Nhật liền một đoạn) chỉ hiện khi gặp khoảng trắng hoặc xuống dòng (Owner chấp nhận 2026-12-26). Khối khoá riêng chỉ hiện (đã che) khi có dòng END hoặc hết lượt.
  - Markdown dở dang vẽ bằng cùng bộ markdown an toàn của R4 (không HTML thô, AC-03-08); khối code hay bảng chưa đóng được vẽ như đã đóng tạm, không hiện cú pháp thô rồi nhảy hình.
  - Bản đầy đủ tới (`text_partial_end` lý do `final`, rồi mục `text`) thay thế tại chỗ: nội dung không hiện hai lần, vị trí cuộn không nhảy.
  - Tự cuộn theo chữ mới chỉ khi đang ở cuối (như R4); người dùng đã cuộn lên thì không bị kéo xuống.
  - Trình đọc màn hình: vùng chữ dở có `aria-busy="true"` và không nằm trong vùng `aria-live`, nên không đọc từng mẩu; câu trả lời được thông báo một lần khi khối xong (mục transcript tới).
  - `prefers-reduced-motion`: không có hiệu ứng chuyển động (con trỏ nhấp nháy, mờ dần, cuộn mượt); chữ vẫn cập nhật, cuộn nhảy thẳng.
  - Lượt bị dừng hoặc lỗi giữa chừng (`stopped` / `failed`), session rời `running`, hay mất kết nối engine khi khối còn mở (main báo qua `window.aidev.engine`, 01 §4, F16 R29) → giữ phần đã hiện, làm mờ, nhãn "Bị ngắt — phần này không được lưu". Phần đó mất khi rời màn hay tải lại, vì không được lưu; mục dừng / lỗi của lượt vẫn có trong transcript.
  - Khối còn đang viết thì không mất khi rời màn hay tải lại: mở lại thấy ngay phần đã hiện (R4d).
  - Provider không gửi chữ dở (Codex với SDK đang khoá, provider giả không cấu hình) → câu trả lời hiện cả khối một lượt như trước.
  - Dấu hiệu "đang chờ model trả lời" thuộc F03 R4b (T-03-30, PR #645 vào int), không thuộc R4c; chữ dở chỉ thêm vào sau dấu hiệu đó, không thay cách hiển thị của nó.
- R4d. **Quay lại session đang chạy** (T-04-36): rời session (chọn session khác, sang tab khác, đóng cửa sổ phụ) hay tải lại màn rồi mở lại khi session vẫn chạy → thấy ngay những gì đang diễn ra, không phải chờ lượt sau:
  - Khối chữ đang viết (R4c): đúng phần đã hiện trước đó (đã che, đã ổn định), rồi chữ mới nối tiếp đúng chỗ, không đoạn nào lặp hay thiếu. Engine giữ phần này trong bộ nhớ tới khi khối đóng và trả kèm trang mới nhất của transcript (02 §11); không ghi ở đâu. Khối đã bị ngắt (R4c) thì không có: mất khi rời màn hay tải lại.
  - Tin chat đã gửi mà lượt của nó chưa bắt đầu (session đang xếp hàng, chờ lượt provider hay chờ hạn mức; F04): hiện lại đúng một lần ở cuối hội thoại như lúc vừa gửi. Lượt bắt đầu → mục tin nhắn của transcript thay chỗ, không hiện hai lần.
  - Mở cùng session ở hai cửa sổ: mỗi cửa sổ thấy cùng chữ đang viết và cùng tin đang xếp hàng, mỗi thứ một lần.
  - Engine thoát giữa chừng rồi chạy lại (F16 R29, 02 §11 "Mất kết nối engine"): engine mới không có khối đang viết, nên không có gì để nối tiếp; khối đã bị ngắt (R4c) còn tới khi rời màn. Hội thoại tự đọc lại trang mới nhất, không mục nào lặp; session `running` cũ hiện `interrupted`. Tin chat của session `queued` vẫn hiện lại.
  - Tin chat của session `running` mà lượt chưa mở lúc engine chết: sau khi engine chạy lại, session là `failed: interrupted`, tin **không** hiện lại trên màn nhưng vẫn lưu trong DB; bấm "Chạy tiếp" (R1, chat: "Tiếp tục chat" F04) thì lượt chạy đúng tin đó (Owner chấp nhận 2026-12-27).
- R5. **Tab Thay đổi**: diff `base..HEAD` theo file, đánh dấu file thuộc đường dẫn bảo vệ / runner config; tải từng file khi bung. Tab Thay đổi có tổng số file, dòng thêm, dòng xoá, số dòng, và nút "Mở tất cả" / "Thu tất cả" (mở lần lượt, vẫn tải từng file).
- R6. **Tab Kiểm tra**: kết quả mỗi lần chạy check/policy/review: trạng thái, summary, findings (file:line, mức độ), output tail (bung được). Lần chạy cũ thu thành một dòng, bấm để mở; finding hiện dạng bảng.
- R7. **Tab Sự kiện**: event miền của session (chuyển trạng thái, approval, budget…), dạng bảng, phân trang, mới nhất trên cùng (Owner chốt 2026-12-17): trang đầu là các event mới nhất, "Tải thêm" lấy event cũ hơn, event realtime chèn lên đầu. Phần chi tiết đang mở có nút "Sao chép"; các thẻ đã quyết định gom ở cuối tab.
- R8. **Huỷ** (`session.cancel`): xác nhận một lần — "Huỷ session này? Tiến trình đang chạy sẽ dừng, session không chạy tiếp được."; sau khi bấm, nút chuyển "Đang huỷ…" tới khi state cuối `cancelled` (≤ 10 s, NFR-05). Session vào `cancelled` và nhả slot ngay khi nhận lệnh, để lệnh huỷ không mất nếu engine tắt; tiến trình của bước đang chạy có thể còn sống tối đa 10 s, step run chỉ `cancelled` khi bước đã dừng hoặc quá hạn đó (T-03-07, Owner chốt 2026-12-21). Khác "Dừng lượt" của chat (`cancelTurn`, F04 R5) và "Tạm dừng" (R1); thuật ngữ theo `docs/glossary.md` (VI "Huỷ", JA "キャンセル").
- R9. **Đổi qua session khác chỉ đổi thứ đang xem.**
  - Session cũ **vẫn chạy** trong engine (process riêng, 01 §2): không dừng, không tạm dừng, không mất tiến độ. Cây session (F01) và thanh trạng thái (F16) vẫn cập nhật trạng thái của nó; cần người thì vẫn vào hàng Cần bạn và có thông báo OS.
  - Chỉ Tạm dừng / Huỷ (R1, R8) mới dừng session. Màn hình không bao giờ gửi command chỉ vì người dùng rời đi.
  - Dữ liệu hiển thị của session cũ bị bỏ ngay (không hiện header của A dưới URL của B — lỗi của PoC); màn hình chuyển kênh subscribe sang session mới (vẫn một kết nối cho cả app, NFR-03).
- R10. Chat (F04) dùng cùng màn hình nhưng ẩn dải bước và tab Thay đổi khi không có workspace.
- R11. **Quyết định (Jev, F14)**:
  - Bước `decide` trong dải bước hiện nhãn kết quả + xác suất (`triage → feature 0.86`).
  - Bấm vào → thẻ quyết định gồm câu hỏi, thanh xác suất từng phương án, ngưỡng, nguồn (`jev` / `human` / `default` / `memo`), model, độ trễ, nút "Xem state đã gửi" (đọc bằng `decisions.get`, F14 §6; hiện nguyên văn dạng chữ thuần).
  - Quyết định của điểm built-in (review, scope) hiện trong tab Sự kiện cùng dạng thẻ.
  - Header có thêm số lần gọi Jev / trần (ví dụ `Jev 3/50`).
- R12. **Theo vòng** (02 §2.3, §10.3): dải bước có công tắc "Theo vòng". Bật lên, mỗi vòng là một khối gồm:
  - lý do mở vòng (review X trượt / check Y trượt / người yêu cầu sửa);
  - findings đưa cho agent;
  - commit `head_before → head_after`, nút "Diff vòng này";
  - kết quả: số finding mới / đã xử lý / mở lại / còn mở / bị bỏ qua.
    - Số của một vòng là **lúc vòng đó kết thúc** (vòng mới nhất: lúc đang xem). Việc xảy ra về sau không đổi số của vòng cũ: bỏ qua ở vòng 3 thì vòng 1, 2 vẫn ghi còn mở; đóng ở vòng 2 rồi mở lại ở vòng 3 thì vòng 2 vẫn ghi đã xử lý.
    - "Còn mở" gồm cả finding mang từ vòng trước sang. "Mở lại" là một phần của "còn mở". Finding đã gộp vào finding khác thì không tính.
    - Vòng chỉ tính là đã kiểm khi **mọi** bước kiểm đã bắt đầu trong vòng (`check`, `review`, bước có `fail_when`; ít nhất một) đều có một lần chạy xong; bước bị bỏ qua thì không tính. Còn lại ghi "chưa kiểm lại": `test` đã qua mà `review` còn chạy hay hỏng là chưa kiểm lại. Đã biết vấn đề nào thì vẫn ghi số, thêm "chưa kiểm lại" ở cuối, ví dụ "3 mới · 3 còn mở · chưa kiểm lại". "Không có vấn đề" chỉ ghi khi đã kiểm xong hết. Một lệnh trong bước `check` chưa chạy xong thì cả bước là chưa xong. Hết giờ, mất mạng, lỗi môi trường, không có gì để xem là chưa chạy xong; đã có một lần xong thì lần chạy lại bị huỷ không làm mất số.
    - Giới hạn: bước có `fail_when` mà danh sách finding quá dài, phải cắt bớt (F06 R20), thì một vòng **cũ** có thể ghi đã xử lý, rồi mở lại, một finding thật ra vẫn mở, nên số "mở lại" của vòng cũ có thể dư. Vòng mới nhất luôn khớp danh sách ở tab Kiểm tra.
  - Vòng mở vì người yêu cầu sửa: hiện lời người đó ghi.
  - Bật công tắc thì xoá bộ lọc theo bước (R2). Session mới có một vòng thì không hiện công tắc.
  - Mới nhất trước, mỗi lúc mở một vòng; các khối cao tối đa 40 % cửa sổ rồi cuộn. Danh sách vấn đề dài thì hiện năm dòng đầu và nút xem thêm. Trạng thái cạnh từng vấn đề đã đưa cho agent là trạng thái lúc đang xem, nên ghi rõ "hiện giờ: …" để không lẫn với số của vòng. `↺ n/max` nằm ở vòng mới nhất có bước đích.
  - "Diff vòng này" mở tab Thay đổi với đúng commit của vòng, có dòng nói đang xem vòng nào và nút về mọi thay đổi. Vòng còn chạy mà có commit mới thì diff tự đổi theo.

  Số lần goto đã dùng trên `max_attempts` của từng cặp bước hiện cạnh bước đích (ví dụ `code ↺ 2/3`: đã quay lại 2 lần, còn 1).
- R13. **Tab Kiểm tra › Findings**: bảng finding của session (không phải từng lần chạy).
  - Cột: mức độ, file:line, nguồn, trạng thái (`open` / `reopened` / `marked_resolved (Jev 0.91)` / `resolved` / `dismissed` / `merged`), vòng thấy đầu tiên và vòng thấy cuối.
  - Lọc theo trạng thái. Bấm vào → lịch sử các lần xuất hiện.
  - Nút "Bỏ qua" (bắt buộc lý do, F09 R12). Finding đã bỏ qua hiện gạch, kèm nút "Mở lại" (F09 R12, 02 §10.3) đưa về `reopened`.

- R14. Tab Hội thoại: mỗi step run agent có một dòng, gắn ở lượt đầu của step run (memory chọn một lần cho mỗi step run, F15 R54; mục agent tự đọc ở các lượt sau cũng gộp vào dòng này), "Memory: N mục · ≈ T token (mức, chiến lược)", mở ra danh sách mục theo cấp kèm điểm và lý do (engine / Jev / mặc định / cắt vì trần); chiến lược shadow chọn khác thì thêm "<chiến lược>: +a / −b mục"; mục agent tự mở đọc có dấu riêng (F15 R31, §5).
- R16. **Màn chọn góp ý**: mở từ "Xem góp ý"; mỗi góp ý một ô chọn, có ô ghi thêm và phần "Agent sẽ nhận" (F10 R13, R14).
  - Hai lựa chọn nơi sửa: "Sửa tiếp trong PR này" (mặc định khi được) và "Mở PR mới". Không sửa tiếp được → lựa chọn đó khoá, kèm lý do. PR có commit không do app đẩy → ghi số commit, người viết và các file chúng đổi, đánh dấu file cần xem kỹ (F10 R8b).
  - PR thuộc thẻ đang "Chờ review" mà phải mở PR mới → nút "Giao sửa" khoá, ghi "Nhờ một thành viên khác bấm 'Cần sửa' trên thẻ" kèm link tới thẻ (F10 R14).
  - Chữ của góp ý hiện như chữ thường, không tải gì từ ngoài (F10 R11).
  - Có số ký tự đã dùng trên trần. Nút "Giao sửa" khoá khi chưa chọn góp ý nào và ô ghi thêm trống, hoặc khi vượt trần; lý do nằm cạnh nút.
  - Giao xong → mở session mới. Bị từ chối vì góp ý đã đổi → danh sách nạp lại, giữ các mục còn đúng và chữ đã ghi thêm.
  - Dùng được trọn bằng bàn phím (NFR-09), đủ tiếng Việt và tiếng Nhật (NFR-10).
- R15. **Bề rộng hội thoại** (session và chat): khung hội thoại rộng tối đa 1 000 px, căn giữa khung chính; có cột duyệt (R3b) thì căn giữa phần còn lại bên trái cột. Chỗ hẹp hơn 1 000 px thì co theo. Khối lệnh, code, bảng, hộp hỏi và ô nhắn tin dùng hết khung. Đoạn văn của agent rộng tối đa 760 px, thẳng mép trái khung; mép phải tin của người dùng trùng mép phải của đoạn văn. Khối code dài hơn khung thì cuộn ngang được, kể cả bằng bàn phím.

## 5. Giao diện
Hình minh hoạ các cỡ cửa sổ: issue #447. Sơ đồ dưới là khung chính từ 1 100 px, đang chờ duyệt.
```
┌───────────────────────────────────────────────────────────────────────────────────────────────┐
│ Sửa lỗi ABC-123  ● waiting  12:04                          [Mở thẻ duyệt] [Huỷ] [⋯]           │
│ Sửa lỗi theo ticket (project) · web-shop · Mức A · aidev/mui/42-… · ████░░ 820k/2M · Chi tiết │
├───────────────────────────────────────────────────────────────────────────────────────────────┤
│ ✓ code  ✓ commit  ✓ test ×2  [● approve]  · policy  · pr                  [ ] Theo vòng       │
├──────────────────────────────────────────────────────────┬────────────────────────────────────┤
│ [Hội thoại] [Thay đổi 12] [Kiểm tra 2] [Sự kiện]         │ Duyệt thay đổi        chờ 12 phút  │
│ 12 file  +210 −12              [Mở tất cả] [Thu tất cả]  │ Yêu cầu: …                         │
│ ▾ M src/auth/login.ts                                    │ Kiểm tra: lint ✓ unit ✕            │
│   - return null;                                         │ 2 finding đang mở                  │
│   + return session ?? null;                              │ Base đã tiến 2 commit              │
│ ▸ A tests/login.spec.ts                                  │ …                                  │
│                                                          ├────────────────────────────────────┤
│                                                          │ ⚠ unit trượt · 2 finding lớn mở    │
│                                                          │ Nhận xét [......................]  │
│                                                          │ [Duyệt] [Yêu cầu sửa] [Từ chối]    │
└──────────────────────────────────────────────────────────┴────────────────────────────────────┘
```
Khung chính hẹp hơn 1 100 px, thẻ thành thanh:
```
│ Duyệt thay đổi  ⚠ unit trượt · 2 finding lớn mở  Mở rộng ▾   [Duyệt] [Yêu cầu sửa] [Từ chối] │
│ Base đã tiến 2 commit · xung đột: src/auth/login.ts                                          │
│ [Hội thoại] [Thay đổi 12] [Kiểm tra 2] [Sự kiện]                                             │
```
Khi `queued`, dòng trạng thái là: `◌ queued · Chờ slot (2/2 đang chạy)   [Huỷ]`.

## 6. Dữ liệu và API
- Query `session.get`, `session.steps`, `session.iterations({sessionId, cursor})` (từng vòng, mới nhất trước, R12), `session.findings({id, state?, cursor})`, `session.transcript({id, stepRunId?, cursor, limit≤200})` (trang mới nhất kèm `live`: khối đang viết và tin chưa chạy, R4d), `session.diff({id, file?})`, `session.checks`, `session.memoryUsage({id, stepRunId?, cursor})` (R14, Owner chốt 2026-12-17), `session.events({cursor, order: asc | desc})`.
- `SessionDetail` có hai trường tuỳ chọn (02 §11). Vắng = engine chưa biết, UI giữ cách cũ (nút về "Tạm dừng"; tìm approval trong `approvals.pending`):
  - `pausePending`: chờ tạm dừng ở ranh giới bước (R1). Chỉ engine đang chạy session biết; session ở executor khác trả `false`.
  - `pendingApprovalId`: approval đang chờ (R3). `null` khi không chờ người hoặc đã có quyết định; vắng khi engine không có `ReviewPort`.
- Command `session.pause / cancel / resume({fromStepId?, note?, budget?}) / fork / rename`.
- Góp ý trên PR (02 §11): query `pr.feedback({sessionId})`; command `pr.feedback.refresh`, `pr.feedback.start`; topic `pr`.
- Subscribe `session:<id>` (tiến độ, transcript mới đã gộp ≤ 10 lần/s).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01, 03, 04, 06, 07, 08; một phần AC 15 (chip trạng thái — dải bước Phase 2). Phase 2: AC 02, 05, 09, 14, 15 (đủ), 16, 17–24; một phần AC 13 (mục engine và mục agent tự đọc, khớp `memory_usage`; mục do Jev chọn ở Phase 3). Phase 3: AC 10, 11, 12, 13 (đủ), 25–31.

- AC-03-01: Session đang chạy agent → text và tool call mới hiện trong ≤ 1 s, không reload toàn bộ dữ liệu session.
- AC-03-02: Bấm Huỷ (và xác nhận) khi check đang chạy → session `cancelled` trong ≤ 10 s và không còn tiến trình con (kiểm bằng danh sách process).
- AC-03-03: Session 10 000 event → mở màn hình hiển thị nội dung đầu < 500 ms; không request nào trả > 200 dòng transcript.
- AC-03-04: Từ session A đang `running`, chuyển sang B → không thời điểm nào hiển thị header/approval của A cùng id của B; A vẫn `running`, không có command nào được gửi cho A, và step run của A tiếp tục có event mới trong lúc đang xem B.
- AC-03-05: Session failed resumable, chọn "Chạy tiếp từ bước code" + ghi chú → session về `queued`, bước `code` mới nhận ghi chú trong prompt.
- AC-03-06: Chỉ có các nút hợp lệ theo trạng thái (R1); command không hợp lệ trả `conflict`.
- AC-03-07: Tool bị chặn hiển thị quy tắc chặn và không làm vỡ transcript.
- AC-03-08: Markdown chứa `<script>` / `javascript:` được hiển thị dạng text, không thực thi.
- AC-03-09: Bước `decide` đã xong → thẻ quyết định hiển thị đúng xác suất, ngưỡng, nguồn như bản ghi `decisions` (cùng giá trị, không tính lại ở UI).
- AC-03-10: Session qua 3 vòng review → sửa → hiển thị 3 khối vòng, mỗi khối có lý do mở vòng, findings đã đưa cho agent (khớp `step_run_feedback`) và diff `head_before..head_after` đúng.
- AC-03-11: Crash engine giữa vòng 3 (sau 2 lần goto), resume → bộ đếm hiện `code ↺ 2/3` (không quay về 0/3).
- AC-03-12: Bấm "Bỏ qua" một finding mà để trống lý do → không lưu được; có lý do → finding `dismissed`, hiện gạch, có nút "Mở lại", và không nằm trong findings đưa cho agent ở vòng sau (khớp `step_run_feedback`). Bấm "Mở lại" → finding `reopened`, vào lại findings của vòng sau.
- AC-03-13: Lượt agent được đưa 3 mục memory (2 engine, 1 Jev) và agent tự đọc thêm 1 mục → dòng "Memory: 3 mục (2 engine, 1 Jev)"; danh sách có điểm + lý do khớp bản ghi `memory_usage`; mục tự đọc có dấu riêng.
- AC-03-14: Session đã push branch và có PR → header hiện đúng `aidev/<user>/<seq>-<slug>` (bấm chép đúng chuỗi) và link PR; session `queued` vì hết slot → chip `◌ queued` kèm "Chờ slot (2/2 đang chạy)".
- AC-03-17: Provider giả gửi chữ dở chứa khoá (mọi mẫu của bộ che secret, khối khoá riêng), khoá bị cắt ở mọi vị trí giữa hai mẩu → không đợt push nào của `session:<id>` chứa phần của khoá mà bản `text` cuối che, kể cả khi lượt bị dừng ngay sau mẩu đầu của khoá.
- AC-03-18: Lượt có chữ dở rồi bản `text` đầy đủ → chữ hiện dần, bản đầy đủ thay tại chỗ, nội dung chỉ xuất hiện một lần; file transcript JSONL, bảng `events` (cả chuỗi hash) và DB không chứa chữ dở nào; tải lại màn sau khi khối xong → chỉ còn bản đầy đủ (tải lại khi khối còn đang viết: AC-03-22).
- AC-03-19: Bấm Dừng lượt (hoặc provider giả lỗi) khi khối đang viết → phần đã hiện được giữ, có nhãn "Bị ngắt — phần này không được lưu"; tải lại màn → không còn phần đó, chỉ còn mục dừng / lỗi của lượt.
- AC-03-20: 8 session cùng viết chữ dở → mỗi `session:<id>` nhận ≤ 10 event `text_partial` mỗi giây; mỗi đợt chỉ vẽ lại dòng chữ dở, không vẽ lại các mục transcript khác.
- AC-03-21: Vùng chữ dở có `aria-busy`, không nằm trong `aria-live`; khối xong → câu trả lời được thông báo đúng một lần; bật `prefers-reduced-motion` → không có animation; markdown dở có khối code chưa đóng → vẽ như khối code, không có HTML thô.
- AC-03-22: Rời session, tải lại màn hay mở thêm cửa sổ thứ hai khi khối đang viết rồi quay lại → thấy ngay phần đã hiện, chữ mới nối tiếp; chữ cuối cùng giống hệt chữ của màn không rời đi, không đoạn nào lặp hay thiếu. Quay lại đúng lúc khối vừa xong → chỉ có bản đầy đủ. Khoá bị cắt giữa hai mẩu ngay lúc quay lại → không thấy phần nào của khoá. Hai session cùng viết → mỗi session chỉ thấy chữ của mình. Phần engine trả lại không có trong transcript, `events`, DB hay log.
- AC-03-23: Gửi tin chat khi session phải xếp hàng (hết slot hoặc chờ lượt provider), rời màn hay tải lại rồi quay lại → tin hiện đúng một lần ở cuối hội thoại; lượt của tin bắt đầu → mục tin nhắn của transcript thay chỗ, vẫn một dòng. Mở cùng session ở hai cửa sổ → mỗi cửa sổ một dòng.
- AC-03-24: Engine thoát giữa lượt khi khối đang viết → khối giữ phần đã hiện, mờ, nhãn "Bị ngắt — phần này không được lưu", không còn `aria-busy`, không con trỏ; dòng "đang làm gì" báo engine đã dừng, không đồng hồ. Engine chạy lại → hội thoại tự đọc lại, session hiện `interrupted`, không mục nào lặp, khối bị ngắt còn tới khi rời màn, không có khối đang viết mới. Hai cửa sổ cùng session → cả hai như vậy. Tải lại màn → không còn khối đó.
- AC-03-25: Session chờ duyệt, khung chính 1 100 px → cột duyệt 380 px bên phải, các nút thấy được mà không phải cuộn trang, kể cả thẻ có nhiều finding; khung chính 1 099 px → thanh nằm trên các tab. Đang viết nhận xét, kéo cửa sổ qua mốc này → chữ còn nguyên.
- AC-03-26: Ở dạng thanh, bấm "Yêu cầu sửa" → thanh bung ra, focus ở ô nhận xét, chưa có quyết định nào được gửi. Thẻ quyết định ở dạng thanh → không có nút phương án cho tới khi mở. Thẻ duyệt có diff ở dạng thanh, base đã tiến và có xung đột → thanh hiện "Base đã tiến N commit" kèm file xung đột khi chưa mở rộng; không có vấn đề nào khác thì Duyệt vẫn là nút chính.
- AC-03-27: Khung chính 1 592 px → khung hội thoại 1 000 px ở giữa, đoạn văn ≤ 760 px, mép phải tin người dùng trùng mép phải đoạn văn; cùng bề rộng đó khi có cột duyệt → khung hội thoại vẫn 1 000 px, ở giữa phần bên trái cột, không bị cột che; khung chính 800 px → khung hội thoại co theo, trang không cuộn ngang.
- AC-03-28: Header không có cảnh báo git → đúng hai dòng; sau bước `git.pr` mà base đã tiến → có dòng thứ ba. Bước bị bỏ qua vẫn có tên, ở cuối dải bước sau nhãn "bỏ qua:"; step type đọc được bằng trình đọc màn hình. Chỉ dùng bàn phím mở "Chi tiết" → thấy branch đầy đủ và step type của từng bước.
- AC-03-29: PR có 3 góp ý mới, 1 người yêu cầu sửa → header hiện đúng hai số và "Xem góp ý"; PR không có góp ý nào → không có dòng này. Chỉ còn góp ý đã giao hoặc của bot → vẫn có nút "Xem góp ý", không ghi số góp ý mới. Góp ý bị sửa trên GitHub sau khi giao → tính vào số góp ý mới, có nhãn đã đổi từ lúc giao, không chọn sẵn. PR đã gộp → "PR đã gộp", không có nút giao.
- AC-03-30: Màn chọn: không sửa tiếp được trong PR → lựa chọn đó khoá và nêu đúng lý do, "Mở PR mới" được chọn; vượt trần → nút giao khoá và nêu số ký tự vượt. Thẻ đang "Chờ review" mà không sửa tiếp được → nút giao khoá, ghi phải nhờ thành viên khác bấm "Cần sửa". Góp ý có ảnh và HTML → hiện đúng chữ, không có lượt tải nào. Chọn, ghi thêm và giao được chỉ bằng bàn phím.
- AC-03-31: Bị từ chối vì góp ý đã đổi → danh sách mới hiện ra, các mục không đổi vẫn được chọn, chữ đã ghi thêm còn nguyên, chưa có session nào được tạo.
- AC-03-15: Chế độ thang xám → chip trạng thái và dải bước vẫn phân biệt được mọi trạng thái bằng ký hiệu (NFR-09).
- AC-03-16: Session `implement` đang ở bước `code` rồi `test`: dòng "đang làm gì" nói đúng bước đang chạy, việc đang làm và thời gian, kể cả khi đang lọc theo bước `plan` hoặc mở tab khác; tới bước duyệt thì nói đang chờ bạn và không có vòng quay; xong thì mất.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Ô "nhắn thêm cho agent" khi workflow đang chạy: không có ở v1 (chỉ chat có); dùng "Yêu cầu sửa" ở bước duyệt.
