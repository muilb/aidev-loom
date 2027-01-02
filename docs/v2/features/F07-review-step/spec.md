# F07 — Step `review` (review chéo)
Trạng thái: approved (Owner duyệt 2026-12-09; §2 (session bắt đầu từ một PR, F10 R17), chờ Owner duyệt khi gộp PR; R5, R9 hỏi Jev từng câu, tối đa 10 câu mỗi vòng: Owner chọn 2026-12-30, [plan Q-F07-3](plan.md); lúc hiện nhãn theo Q-F07-4; budget khi các reviewer chạy cùng lúc ở R5: Owner chấp nhận 2026-12-31 (T-07-21); câu chữ và câu về giới hạn thời gian ở R5 chờ Owner duyệt khi merge PR; R3, AC-07-18 (thử lại ở phiên mới khi không biết mã phiên), chờ Owner duyệt khi merge PR; R1e, AC-07-21 đến AC-07-24 (không có thay đổi để review, T-07-33), chờ Owner duyệt khi merge PR; R3b, AC-07-25 đến AC-07-30 và 02 §2.3, §3.7, §4, §5 (review không cho ra kết quả thì chạy lại chính bước review, T-07-34): Owner đồng ý 2027-01-01; câu về màn session ở R3b và AC-07-31 (T-07-35), Owner duyệt câu chữ 2027-01-02)   Phase: 3   Liên quan: F06, F08, F14, F15, 02 §3.5, §3.8, §5, §5b, §10.3, ADR-003, ADR-010, spike S3, S10

## 1. Mục tiêu
Một agent khác (mặc định model/vendor khác implementer) đối chiếu thay đổi với **yêu cầu, plan và spec/AC** của session, đọc diff và trả verdict có cấu trúc; findings quay về implementer.

## 2. Phạm vi
- Trong: step type `review`, reviewer là bất kỳ provider nào có `structuredOutput: true` (v1: `codex`, `claude`), ngữ cảnh review (yêu cầu, plan, tài liệu trong repo), structured output, ngưỡng verdict, nhiều reviewer.
- Trong, từ F10 R17: session bắt đầu từ một PR. Khi đó `base` là điểm rẽ của PR, `checkedSha` là commit cuối của PR đã chốt, và không có implementer để so `diversity`. Bước `review` không cần biết điều này; chỉ thẻ reviewer (§5) ghi số nhận xét thay cho "đạt / không đạt".
- Ngoài: reviewer ghi file; review từng commit riêng; đăng nhận xét lên GitHub (F10 R21–R24).

## 3. User story
- Là tác giả workflow, tôi muốn sau khi test pass thì GPT review; có finding major thì quay về implementer.
- Là tác giả workflow, tôi muốn reviewer đối chiếu với file spec / AC trong repo, để bắt được chỗ làm thiếu hoặc làm sai yêu cầu, không chỉ lỗi code.

## 4. Hành vi
```yaml
uses: review
with:
  reviewers:                    # mặc định: một reviewer theo chuỗi của role reviewer (Settings)
    - agent: [codex, claude/opus, claude/sonnet]   # chuỗi ưu tiên: lấy mục đầu tiên dùng được
    - role: security-reviewer                       # hoặc vai trò tuỳ chỉnh base reviewer (01 §3.3); không ghi `agent` thì dùng chuỗi của vai trò
  parallel: false               # true → các reviewer chạy song song (R5)
  diversity: model              # model | provider | none — reviewer phải khác implementer ở mức này
  context:                      # tuỳ chọn: ngữ cảnh để đối chiếu (R1b)
    - text: "{{steps.plan.output.finalText}}"      # ví dụ: plan của bước trước
    - files: [docs/specs/**/spec.md]                # spec / AC / tài liệu trong repo
  criteria_file: prompts/review-criteria.md        # render template như prompt_file (02 §3.5)
  memory: { level: lean }       # tuỳ chọn, cùng dạng với bước agent (F15 R46); `off` = không dùng
  project_instructions: false   # true → kèm quy tắc của nhóm: CLAUDE.md ở origin/<branch base> (R1d)
  threshold: { max_critical: 0, max_major: 0 }     # mặc định
on_fail: { goto: code, max_attempts: 3, feedback: findings }
```

### 4.1 Đầu vào
- R1. Đầu vào reviewer, theo thứ tự trong prompt (phần cố định trước để dùng chung cache, F06 R13):
  - chỉ dẫn reviewer built-in (R1c) + tiêu chí từ `criteria_file` (đã render template);
  - **yêu cầu của session**: tiêu đề, `session.request`, tham số, file đính kèm theo yêu cầu (F18 R12) — luôn có, không tắt được;
  - ngữ cảnh khai báo trong `context` (R1b);
  - memory nếu bật (F15);
  - danh sách finding `open`/`reopened` của session (02 §10.3), có id. Không gồm `dismissed` và `marked_resolved` (R9);
  - diff `base..checkedSha` (cắt 200 000 ký tự, fence an toàn);
  - diff của vòng này (`head_before..head_after` của bước sửa gần nhất) để reviewer tập trung vào phần vừa đổi.

  Reviewer chạy profile `read-only` trong worktree (đọc được file đầy đủ).
- R1b. **`context`**:
  - `text`: template (02 §3.5), ví dụ output của một bước đứng trước.
  - `files`: đường dẫn / glob tương đối với gốc repo, đọc tại **`checkedSha`** (đúng phiên bản được review). Phải nằm trong `readScope` của project. Mục tĩnh khớp danh sách nhạy cảm (02 §7.3) → lỗi validate; glob khớp file nhạy cảm lúc chạy → bỏ file đó, cảnh báo trong transcript (ở đầu lượt của reviewer đầu tiên, dạng lời báo của app). Không khớp file nào → cảnh báo, không fail.
  - Tổng nội dung `context` đưa thẳng vào prompt ≤ 60 000 ký tự; phần vượt chỉ liệt kê đường dẫn để reviewer tự đọc bằng tool.
  - Nội dung `context` nằm trong khung dữ liệu (như memory, F15 R26): là dữ liệu để đối chiếu, không phải chỉ dẫn cho reviewer.
- R1c. **Chỉ dẫn reviewer built-in** yêu cầu hai việc:
  - lỗi trong code (đúng đắn, bảo mật, test);
  - **đối chiếu với yêu cầu và `context`**: thiếu yêu cầu / AC, làm sai, sửa ngoài phạm vi → finding, mặc định `major`; `file`, `line` được để `null` khi không gắn với dòng code nào.

  `criteria_file` bổ sung cho chỉ dẫn này, không thay thế nó.
- R1d. **`project_instructions: true`**: mọi reviewer nhận quy tắc của nhóm, tức `CLAUDE.md` ở **`origin/<branch base>`** của project, chốt lúc tạo session, cùng đường và cùng chỗ đặt với bước `agent` (F06 §4.1). Repo không có file này thì chạy không kèm quy tắc. **Không đọc được** (không còn `origin/<branch base>` ở máy, hoặc file bị bỏ vì là symlink trỏ ra ngoài repo, không phải UTF-8…) thì không tạo session, báo `team_rules_unreadable`; câu báo khuyên Fetch lại hoặc chọn lại branch base (project không có remote mà branch base đã đổi tên). `CLAUDE.md` là symlink tới một file thường khác **trong repo** (như `AGENTS.md`) thì đọc file đó ở **cùng commit** của branch base và làm sạch như `CLAUDE.md`; chỉ theo một bước, đích có tên nhạy cảm (`.env`, `*.pem`…) thì coi như không đọc được. Màn chọn góp ý trên PR (F10 R14) hiện cùng câu báo; Xem trước cũng báo như vậy. Áp cho cả bước `agent` bật `project_instructions`.
  - Session tách từ session khác (F10 R8) hoặc sửa tiếp trong PR (F10 R8b) có commit cấu hình là commit của agent hay của người khác, chưa ai duyệt: quy tắc vẫn lấy ở `origin/<branch base>`. Project không có remote, hoặc chưa fetch → branch base trên máy (02 §3.9).
  - Không đọc `CLAUDE.md` trong worktree. Thay đổi đang được review có sửa file này thì quy tắc gửi cho reviewer vẫn là bản cũ; phần sửa chỉ hiện trong diff như mọi file khác.
  - Repo không có file → không thêm gì, không báo lỗi. Vắng hoặc `false` → như trước.

- R1e. **Không có thay đổi để review**: không file nào đổi giữa `base` và `checkedSha` → không mở lượt AI nào, bước `failed: no_changes` (cùng lý do với bước agent không đổi file, F06 R7). Không ghi "đạt", vì chưa ai xem gì.
  - Xét theo danh sách file đổi, không theo phần diff đưa vào prompt: chỉ đổi file nhạy cảm, file nhị phân hay file bị cắt thì vẫn là có thay đổi, review như thường.
  - **Quên commit:** `base` và `checkedSha` không khác nhau nhưng worktree còn thay đổi chưa commit → `failed: dirty_tree` (cùng lý do với `check` gặp cây bẩn, F08 R1), không phải `no_changes`. Các luật còn lại của mục này áp dụng cho cả hai lý do.
  - Bước không có output và không tạo finding; finding cũ giữ nguyên trạng thái, không finding nào bị ghi là đã sửa chỉ vì lần này không có thay đổi.
  - Đi tiếp theo `on_fail` như mọi bước trượt. Workflow muốn bỏ qua thì ghi `on_fail: continue`; khoá này áp dụng cho mọi lần trượt của bước, nên review có nêu lỗi vượt ngưỡng cũng đi tiếp, không riêng lúc không có thay đổi.
  - `on_fail.goto`: được quay lại **một lần**, tính vào `max_attempts`. Lần review kế tiếp của bước đó vẫn không có gì để xem → dừng như `stop`, dù `max_attempts` còn lượt. Bước quay lại nhận câu "Lần trước không để lại thay đổi nào", hoặc "Lần trước có thay đổi chưa commit nên chưa review được", và các vấn đề còn mở của bước review. Giữa chừng có một lần review ra kết quả thì tính lại từ đầu; lần bị ngắt hay reviewer lỗi, không ra kết quả, thì không tính. Tắt app rồi mở lại cũng không tính lại. Luật "một lần" chỉ áp cho bước `review`; bước khác dùng đủ `max_attempts`.
  - Màn hình ghi "Không có thay đổi nào để review", hoặc "Có thay đổi chưa commit nên chưa review được", không hiện mã lý do.
  - Workflow có sẵn đổi hành vi: `implement-review` (quay lại bước `code` một lần rồi dừng) và `review-pr` (dừng, người dùng thấy câu trên). Workflow của nhóm có bước `review` cũng theo luật này. `implement` và `chat` không có bước `review` nên không đổi.

### 4.2 Output
- R2. Output bắt buộc qua structured output (`outputFormat` của Claude / `outputSchema` của Codex). **Không** dò JSON trong text tự do (lỗi PoC: khối JSON đầu tiên thắng). Schema theo **tập con strict** (ADR-003): `{verdict, findings[{ref, file, line, severity, message}]}`:
  - mọi khoá bắt buộc, `additionalProperties: false`, khoá tuỳ chọn viết thành nullable;
  - `verdict` ∈ `pass | fail`; `severity` ∈ `critical | major | minor | info`;
  - `ref`: id của finding đang mở mà reviewer báo lại, hoặc `null` (finding mới). `ref` trỏ tới finding không tồn tại, `dismissed` hoặc `merged_into` → bỏ `ref`, xử lý theo fingerprint;
  - `file`, `line`: được `null` (ví dụ thiếu AC); fingerprint dùng chuỗi rỗng thay cho `file`.
- R3. **Không hợp lệ** (ADR-003) khi: zod báo lỗi; lượt kết thúc mà không có `structured` (Claude có thể kết thúc `success` mà không có); hoặc error `schema` (Claude `error_max_structured_output_retries`).
  - Thử lại **1 lần**, kèm tối đa 5 lỗi validate: tiếp phiên reviewer cũ khi biết mã phiên, không thì mở phiên mới với nguyên đề bài; vẫn lỗi → step `failed: review_invalid` (không tính lượt sửa).
  - Vendor từ chối schema (Codex 400 `invalid_json_schema`) → `config_error`, không thử lại.
  - Codex `stream disconnected` trong lượt có schema → `transient`, thử lại tối đa 1 lần.
- R3b. **Không cho ra kết quả vì lý do bên ngoài**: lượt của reviewer hết giờ, mất mạng, hoặc tiến trình AI chết. Bước có `on_fail.goto` → chạy lại chính bước `review`, không chạy lại bước đích.
  - Tiến trình AI chết = tiến trình thoát khi lượt đã bắt đầu (đã nhận tin đầu tiên của AI) mà chưa có kết quả, kể cả thoát mã 0. Không khởi động được → `config_error`, dừng như cũ, kể cả khi `on_fail: continue`. App phân biệt bằng tin đầu tiên của lượt, không bằng câu báo lỗi: hai trường hợp có thể cùng câu và cùng mã thoát.
  - Mất mạng (`transient`) ở bước review thử lại **1 lần** trong bước, cho mọi provider; vẫn lỗi mới tính một lượt.
  - Mỗi lần chạy lại tính một lượt vào `max_attempts`, chung với các lần quay về sửa; khởi động lại app không đếm lại (INV-18). Dải bước hiện số lượt đã dùng ở bước đích như mọi lần quay lại. Hết lượt → dừng như `stop`; session chạy tiếp được từ bước review.
  - Áp dụng cả khi còn vấn đề mở từ vòng trước: agent vừa sửa mà chưa ai xem lại. Vấn đề cũ giữ nguyên trạng thái, và reviewer nhận lại như lần trước.
  - Lần không có kết quả không tính khi xét kẹt (R6): so với lần review gần nhất có kết quả.
  - Lịch sử bước ghi lần chạy lại với lý do `retry_transient` (02 §2.3) và step run gây ra nó.
  - Không áp dụng khi: kết quả sai khuôn (R3), người dùng dừng, lỗi đăng nhập hay bị chặn quyền, hết hạn mức, hết budget, vượt số vòng, vendor từ chối schema. Các trường hợp này giữ như cũ.
  - `on_fail` là `stop` hay `continue`, hoặc không khai → không tự chạy lại. Với `continue`: hết giờ hay mất mạng thì session đi tiếp như cũ, lần review đó vẫn ghi là trượt và không có kết quả, không ghi đạt, và vấn đề cũ vẫn mở; tiến trình AI chết thì **dừng** như cũ, vì chưa ai review.
  - Bước `agent` tự soát bằng `fail_when` (F06 R18) mà lượt của nó đứt vì các lý do trên thì cũng theo luật này; riêng mất mạng thì thử lại trong bước như mọi bước `agent` (02 §5).
  - Màn session nói rõ **chưa chấm được** và vì sao (hết giờ, mất kết nối tới AI, AI dừng đột ngột), không ghi là "không đạt": ở dải bước, ở khung báo khi session dừng vì bước đó, ở tab Kiểm tra, ở hộp "Chạy tiếp…" và ở phần chi tiết session. Lần chạy lại ghi rõ là chạy lại vì lần trước chưa chấm được. Lý do lấy từ dữ liệu đã ghi, nên session cũ có lượt hết giờ hay mất mạng cũng hiện đúng. Session cũ mà tiến trình AI chết thì lúc đó app ghi là lỗi cấu hình, và vẫn hiện như vậy.
- R4. `verdict: fail` không có finding → thêm finding `major` "reviewer fail không nêu lý do".

### 4.3 Nhiều reviewer và vòng đời finding
- R5. Nhiều reviewer: chạy tuần tự (tiết kiệm quota) hoặc song song nếu `parallel: true`. Giới hạn thời gian của bước áp cho từng reviewer.
  - Gộp findings: cùng finding (theo `ref`, nếu không có thì theo `fingerprint`, 02 §10.3) giữ mức cao nhất; mỗi reviewer thêm một `finding_occurrences`.
  - Cặp **chưa chắc** (cùng file, dòng cách nhau ≤ 10, fingerprint khác) → hỏi Jev điểm `review.same_finding` (F14), mỗi cặp một request, dùng phần còn lại của trần 10 câu mỗi vòng ở R9. Cặp quá trần → coi như chưa chắc, không gộp. Gộp chỉ khi điểm này ở chế độ `active` (F14 R22) và `p ≥ 0.85`: finding sau có `merged_into` trỏ sang finding giữ lại. Ban đầu điểm ở `shadow` (ADR-010): Jev vẫn được hỏi và ghi lại để eval, nhưng **không** gộp. Không chắc / Jev tắt → không gộp.
  - Chạy cùng lúc thì các reviewer dùng chung budget của session: lúc chạm budget, mỗi reviewer đang chạy vượt tối đa một lượt (INV-09, 02 §14.2). Một reviewer không cho ra kết quả thì cả bước không có kết quả, như khi chạy lần lượt.
  - Step pass khi các finding `open`/`reopened` (không tính `dismissed`) không vượt ngưỡng.
- R5b. Sau mỗi lần review, kernel cập nhật vòng đời finding (02 §10.3): finding báo lại → giữ/`reopened`; finding cũ không còn bị báo → `resolved` (`resolved_by: reviewer`).
- R6. Phát hiện kẹt: tập fingerprint `open`/`reopened` sau hai vòng review liên tiếp giống nhau (truy vấn trên bảng `findings`, không so JSON) → step `failed: stuck` (không goto nữa). Thông báo nêu các finding lặp lại để người quyết: resume với ghi chú cho agent sửa, bỏ qua finding, hoặc chạy lại từ đầu bằng session mới. Tự sửa và commit trong worktree của session thì **chưa được**: HEAD khác commit engine đã ghi nên không resume được (`head_moved`, 02 §2.5); thẻ báo kẹt nói rõ điều này. Mọi vấn đề lặp lại đã được bỏ qua → thẻ chỉ nêu cách chạy tiếp.
- R7. Codex: sandbox read-only cả ở thread và config, `approvalPolicy: never`, không mạng, không web search; event `error` cấp stream không kết thúc lượt (bài học PoC).
- R8. Reviewer không có quyền thay đổi gì; mọi tool ghi bị từ chối và ghi `tool_blocked`.
- R9. **Finding đã xử lý chưa** (Jev, điểm `review.finding_resolved`, F14 R14):
  - Trước vòng review sau, mỗi finding đang mở được hỏi "diff mới đã xử lý finding này chưa?". Mỗi finding một request, một câu `noul`; tối đa **10 câu mỗi vòng review**, tính chung với câu hỏi cặp trùng ở R5: hỏi finding trước, nặng trước, rồi mới tới cặp trùng. Finding quá trần, hoặc Jev tắt, hết ngân sách, lỗi hay hết giờ → coi như chưa xử lý, vẫn gửi cho reviewer; gặp một trong bốn trường hợp đó thì thôi hỏi tới hết vòng. state = task + finding + hunk diff của đúng file.
  - Điểm ở `active` và `p ≥ 0.9` (ADR-010) → finding chuyển `marked_resolved` (trạng thái tạm), hiện nhãn "có vẻ đã xử lý (Jev 0.93)" và **không** đưa vào mục "findings đang mở" trong prompt reviewer; `decisions.subject = ('finding', id)`. Trạng thái này ghi cùng kết quả của bước, nên nhãn thấy sau khi review xong. Reviewer không cho ra kết quả (lỗi, bị dừng) → không đánh dấu, lần chạy sau hỏi lại. Còn lại giữ nguyên.
  - Ban đầu điểm ở `shadow` (ADR-010): Jev vẫn được hỏi và ghi lại để eval, trạng thái finding không đổi.
  - Vòng review sau chốt: reviewer không báo lại → `resolved`; báo lại → `reopened` (số liệu này dùng cho eval Jev).
  - Reviewer vẫn đọc **toàn bộ** diff và có thể mở lại finding. Verdict cuối luôn do reviewer quyết.
  - Jev tắt / lỗi → mọi finding coi là còn mở (hành vi như không có Jev).

## 5. Giao diện
Tab Kiểm tra (F03): mỗi reviewer một thẻ: provider/model, verdict, bảng findings (lọc theo mức độ, bấm file:line mở diff tại dòng; finding không có file hiện ở đầu bảng với nhãn "Yêu cầu"). Thẻ có dòng "Ngữ cảnh: yêu cầu + 1 đoạn text + 3 file (2 đưa vào prompt, 1 chỉ đường dẫn)", bấm mở danh sách.

## 6. Dữ liệu và API
- `step_runs.output_json = {checkedSha, reviews: [{reporter, provider, model, verdict}], verdict, context: [{kind, path?, chars, inlined}], unseen?: {count, total, files}}`. `unseen` chỉ có khi diff bị cắt (R1): bao nhiêu trên tổng số file chưa đưa trọn phần đổi vào prompt, kèm tên tối đa 100 file. Reviewer có thể tự mở đọc thêm nên màn hình ghi "có thể chưa xem". File nhạy cảm và file nhị phân không tính. Nội dung finding nằm ở bảng `findings` + `finding_occurrences` (02 §10.1), không lặp trong JSON; finding của một reviewer là các dòng có cùng `reporter`.
- `step_runs.checked_sha` = commit reviewer đã xem.
- Query `session.reviews({sessionId, stepRunId?, cursor})`: các lần chạy bước `review`, mới nhất trước, 5 lần mỗi trang (tối đa 20). Mỗi lần có danh sách ngữ cảnh và từng reviewer theo thứ tự khai: provider/model, verdict, finding của reviewer đó. Mức, vị trí và lời của finding là của chính lần báo đó; trạng thái là trạng thái hiện tại. Lần chưa chấm được có `cutOff` (`timeout` / `network` / `died`), lần chạy lại vì vậy có `rerun` (R3b); `session.steps` có cùng hai trường.

## 7. Tiêu chí chấp nhận
- AC-07-01: Reviewer trả text có khối `{"verdict":"pass"}` trích dẫn trước kết quả thật `fail` → step dùng structured output, kết quả `fail`.
- AC-07-02: Structured output sai schema 2 lần → `failed: review_invalid`.
- AC-07-03: Một finding `major`, ngưỡng `max_major: 0` → step fail, goto `code` với feedback chứa finding.
- AC-07-04: Hai reviewer báo cùng một lỗi với mức khác nhau → gộp còn một, giữ mức cao hơn.
- AC-07-05: Hai vòng liên tiếp cùng tập fingerprint `open` → `failed: stuck`, thông báo liệt kê đúng các finding lặp.
- AC-07-06: Reviewer Codex cố ghi file → bị từ chối, worktree không đổi.
- AC-07-07: decision-fake trả `same_finding` cho cặp (a.ts:10 "null check", a.ts:14 "missing null guard"): điểm `active`, p = 0.9 → gộp một; p = 0.7 → giữ hai. Điểm `shadow`, p = 0.9 → vẫn giữ hai, có bản ghi `decisions`.
- AC-07-08: Điểm `finding_resolved` ở `active`, Jev đánh giá F1 đã xử lý (0.93) → prompt reviewer vòng sau không có F1 trong "findings đang mở"; reviewer vẫn báo lại F1 → F1 mở lại, step theo verdict reviewer.
- AC-07-09: Jev tắt → R5/R9 hoạt động như không có Jev, không có request HTTP nào.
- AC-07-10: Máy không đăng nhập Codex, implementer `claude/opus`, chuỗi reviewer `[codex, claude/opus, claude/sonnet]`, `diversity: model` → reviewer = `claude/sonnet`; Xem trước hiện lý do bỏ qua `codex` (chưa đăng nhập) và `claude/opus` (trùng model).
- AC-07-11: Chuỗi reviewer chỉ có `claude/opus` và implementer cũng `claude/opus`, `diversity: model` → không tạo được session, lỗi chỉ rõ vai trò reviewer.
- AC-07-12: Finding F1 ở vòng 1 (file `a.ts` dòng 10), vòng 2 code dịch thành dòng 14 và reviewer báo lại cùng nội dung → vẫn là F1 (cùng fingerprint), có 2 occurrences, trạng thái `open`.
- AC-07-13: Finding F2 bị người bỏ qua → prompt reviewer và feedback của implementer ở vòng sau không chứa F2; reviewer báo lại F2 → không tính vào ngưỡng, vẫn `dismissed`.
- AC-07-14: Prompt gửi reviewer chứa tiêu đề + yêu cầu của session, text từ `context` (plan) và nội dung file trong `context.files` đọc tại `checkedSha` — worktree có thay đổi chưa commit ở file đó thì prompt vẫn là bản ở `checkedSha`.
- AC-07-15: Reviewer (provider-fake) trả finding `{ref: null, file: null, line: null, severity: major, message: "chưa có validate email theo yêu cầu"}` → finding được tạo, step fail theo ngưỡng, feedback cho implementer có finding đó; tab Kiểm tra hiện nó với nhãn "Yêu cầu".
- AC-07-16: `context.files: [.env]` → lỗi validate; glob `config/**` khớp `config/key.pem` lúc chạy → file đó bị bỏ, transcript có cảnh báo, các file khác vẫn vào prompt.
- AC-07-17: `context` tổng 150 000 ký tự → prompt chứa ≤ 60 000 ký tự nội dung, phần còn lại được liệt kê bằng đường dẫn; `output_json.context` ghi đúng `inlined`.
- AC-07-18: Fixture Claude kết thúc `success` không có `structured_output` → thử lại đúng 1 lần, tiếp phiên cũ khi biết mã phiên, không thì mở phiên mới với nguyên đề bài; prompt thử lại có lỗi validate; lần 2 vẫn vậy → `failed: review_invalid`.
- AC-07-19: Fixture Codex 400 `invalid_json_schema` → step `failed: config_error`, không có lượt thử lại.
- AC-07-20: Reviewer báo `ref: F1` với message diễn đạt khác → thêm occurrence cho F1, không tạo finding mới; `ref` trỏ tới finding `dismissed` → bỏ `ref`, xử lý theo fingerprint.
- AC-07-21: `base` và `checkedSha` không khác file nào → bước `failed: no_changes`, không có lượt AI nào, không finding mới, finding cũ giữ trạng thái (vấn đề còn mở vẫn còn mở, không thành đã sửa); màn hình ghi "Không có thay đổi nào để review", không có chữ "đạt" và không có mã lý do. Chỉ đổi một file nhạy cảm hoặc một file nhị phân → vẫn gọi reviewer.
- AC-07-22: Như trên với `on_fail: { goto: code, max_attempts: 3, feedback: findings }` → quay lại `code` đúng một lần, prompt của `code` có câu "Lần trước không để lại thay đổi nào" và các vấn đề còn mở của bước review; review lần hai vẫn không có thay đổi → session dừng, không quay lại nữa. Lần hai có thay đổi → review như thường. Giữa hai lần có một lần reviewer lỗi không ra kết quả, hoặc tắt app rồi mở lại → vẫn chỉ quay lại một lần.
- AC-07-23: Như trên với `on_fail: continue` → bước sau chạy tiếp, bước review vẫn hiện là trượt, kèm câu ở AC-07-21. Cùng workflow đó mà review có nêu lỗi vượt ngưỡng → bước sau cũng chạy tiếp.
- AC-07-24: Workflow thiếu `git.commit` trước `review`, bước `code` có sửa file → bước `failed: dirty_tree`, không có lượt AI nào; màn hình ghi "Có thay đổi chưa commit nên chưa review được"; prompt của `code` ở lần quay lại có câu "Lần trước có thay đổi chưa commit nên chưa review được", không có câu "không để lại thay đổi nào".
- AC-07-25: `on_fail: { goto: code, max_attempts: 3 }`, reviewer hết giờ ở lần đầu, đạt ở lần sau → bước `code` chỉ chạy một lần, bước `review` chạy hai lần, session `succeeded`; lần chạy lại ghi lý do `retry_transient`, bộ đếm là 1/3.
- AC-07-26: Vòng 1 báo F1, agent sửa, vòng 2 reviewer hết giờ → chạy lại `review`, không chạy lại `code`; prompt của reviewer vẫn có F1. Lần chạy lại báo đúng F1 → `failed: stuck`.
- AC-07-27: `max_attempts: 2`, reviewer hết giờ ba lần liền → session `failed`, bước `code` chỉ chạy một lần; bấm Chạy tiếp → chạy từ bước `review`.
- AC-07-28: Bước `review` với `on_fail: stop` hoặc `on_fail: continue`, reviewer hết giờ → không tự chạy lại; session dừng hoặc đi tiếp như cũ, lần review đó ghi là trượt chứ không ghi đạt. Tiến trình AI chết giữa lượt → dừng, kể cả với `on_fail: continue`.
- AC-07-29: Tiến trình AI thoát sau tin đầu tiên của lượt mà chưa có kết quả → chạy lại `review`. Thoát trước tin đầu tiên, dù cùng câu báo lỗi và cùng mã thoát → `failed: config_error`, session dừng, kể cả khi `on_fail: continue`.
- AC-07-30: Bước `agent` có `fail_when` và `on_fail.goto` hết giờ hoặc tiến trình AI chết → chạy lại chính bước đó, không chạy bước đích; finding cũ vẫn mở.
- AC-07-31: Bước tự chấm hỏng mà không có kết quả vì hết giờ, mất mạng hay tiến trình AI chết → dải bước, khung báo và tab Kiểm tra cùng nói chưa chấm được và đúng lý do; hộp "Chạy tiếp…" và chi tiết session cũng ghi chưa chấm được. Session cũ cũng vậy, trừ lượt AI chết vẫn hiện lỗi cấu hình như đã ghi; lần chạy lại ghi rõ là chạy lại.

## 8. Câu hỏi mở
- (Đã chốt, 01 §3.3) Không có Codex → reviewer resolve sang model Claude khác `family` với implementer (ví dụ implementer `opus`, reviewer `sonnet`). Hai reviewer trong cùng bước cũng phải khác model nhau.
