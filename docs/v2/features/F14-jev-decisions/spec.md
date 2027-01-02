# F14 — Quyết định có kiểm soát bằng Jev (decision provider + step `decide`)
Trạng thái: approved (Owner duyệt 2026-12-09; gồm E1–E4, E6–E9 của spike S10; §6 thêm `decisions.get` và các trường của dòng `decisions.list` cho thẻ quyết định F03 R11, Owner chốt 2026-12-26 (T-03-17), duyệt khi merge PR; R9, R12, R19 thêm phần hỏi khi chưa có session (T-02-17), Owner duyệt câu chữ 2027-01-02)   Phase: 2 (nền tảng + `decide` + gợi ý phạm vi), 3 (review, định tuyến workflow, memory)   Liên quan: 01 §3.4, 02 §5b, INV-15..17, F02, F07, F09, F12, F13, F15, ADR-010, spike S10

## 1. Mục tiêu
Tách hai loại việc của AI:
- **Agent** (Claude, Codex): *làm* việc — đọc, viết code, review. Chậm, đắt, trả text tự do.
- **Jev** (TypeSafe): *chọn* trong một tập phương án **đã khai báo trước**, trả **xác suất đã hiệu chỉnh**. Nhanh, rẻ, có kiểu.

Mọi chỗ workflow cần "rẽ nhánh theo phán đoán" (việc này thuộc loại nào? finding đã sửa chưa? hai finding có trùng không? diff có vượt phạm vi task không?) đều đi qua Jev **với ngưỡng, phương án dự phòng và ghi vết** — thay vì nhờ agent trả lời bằng text rồi dò chuỗi, hoặc hỏi người mọi lúc.

Đây là một cơ chế **kiểm soát**: quyết định đo được (xác suất), có ngưỡng do Owner chốt bằng dữ liệu, có đường lên người khi không chắc, và có audit đầy đủ.

## 2. Phạm vi
- Trong:
  - Decision provider `jev` (2 endpoint: TypeSafe trực tiếp, AIML API) + `fake`.
  - Dịch vụ `Decider` trong kernel: ngưỡng, dự phòng, ghi nhớ, ngân sách, ghi vết.
  - Step type `decide` cho tác giả workflow.
  - Các điểm quyết định built-in R12–R15b (gồm 5 điểm memory của F15).
  - Settings, playground "Thử câu hỏi", eval harness (`aidev-cli decide eval`).
- Ngoài:
  - Câu hỏi `box` (ảnh).
  - Agent tự gọi Jev (agent không có đường tới Jev; chỉ engine gọi).
  - Mọi quyết định thuộc control plane hoặc bảo mật (INV-15).
  - Tự tinh chỉnh ngưỡng tự động.

## 3. User story
- Là tác giả workflow, tôi muốn rẽ nhánh theo loại thay đổi (bugfix / feature / docs) mà không viết prompt "trả lời đúng một từ" rồi dò text.
- Là người duyệt, tôi muốn thẻ duyệt cảnh báo khi diff có vẻ vượt phạm vi task, để tôi xem kỹ chỗ đó.
- Là Owner, tôi muốn biết mỗi quyết định tự động dựa trên xác suất bao nhiêu, ngưỡng bao nhiêu, và đổi ngưỡng chỉ khi có số liệu.
- Là người dùng, tôi ghi yêu cầu "sửa lỗi đăng nhập bị lặp" ở hộp thoại Session mới, app gợi ý workflow *Thực hiện một thay đổi* để tôi chọn.

## 4. Hành vi

### 4.1 Decision provider và endpoint
- R1. Provider `jev` gọi HTTP (chỉ engine gọi, không qua process agent). Endpoint là **profile** cấu hình ở F12:

  | Profile | URL | Model | Khoá (env) |
  |---|---|---|---|
  | `typesafe` (mặc định, ADR-010) | `POST https://api.typesafe.ai/v1/systemone` | ghim **`jev-1.14.0`** (hằng số trong adapter, ADR-010); alias `jev-latest` chỉ dùng ở playground R21 | `TYPESAFE_API_KEY` |
  | `aimlapi` (dự phòng, `verified: false` cho tới khi có fixture thật) | `POST https://api.aimlapi.com/v1/decisions` | `typesafe/jev`, ghim `typesafe/jev-1.14` | tên biến cấu hình được |

  Hai profile có schema khác nhau ở chi tiết; adapter quy về một contract (02 §5b). Spike S10 xác nhận cả hai bằng fixture thật.
- R2. Khoá chỉ đọc từ biến môi trường, không lưu trong DB, không hiển thị. `status()` dùng `GET /v1/models` (không tốn token) → `ok` / `chưa có khoá` / `khoá sai` / `không kết nối được`.
- R3. **Ghim model** *(spike S10, E1)*: `GET /v1/models` chỉ trả alias (`jev-latest`, `jev-preview`), không dùng để chọn bản ghim; gửi tên rút gọn (`jev-1.14`) → 400. Bản ghim là tên đầy đủ (`jev-1.14.0`). Mỗi quyết định và snapshot session ghi `response.model` (bản thực tế). Đổi bản model = PR riêng chạy lại eval (R20) + ADR.

### 4.2 Quy tắc quyết định (một hàm `resolveDecision`, 02 §5b)
- R4. Mỗi câu hỏi có loại và quy tắc chấp nhận:

  | Loại | Jev trả | Chấp nhận khi | Không chắc khi |
  |---|---|---|---|
  | `choice` | `choice`, `probabilities`, `confidence` | `probabilities[choice] ≥ threshold` **và** `choice` không phải `other` | ngược lại |
  | `noul` | `noul` = P(đúng) | `p ≥ threshold` → `yes`; `p ≤ 1 − threshold` → `no` | ở giữa hai mức |
  | `score` | `score` (thập phân), `probabilities`, `confidence` | `confidence ≥ min_confidence` | ngược lại |

  Hành động dựa trên **xác suất của phương án được chọn**, không dựa trên `confidence` của `choice` — theo khuyến nghị của tài liệu TypeSafe.
  - **So ngưỡng có làm tròn** *(E8)*: xác suất, `confidence` và ngưỡng đều làm tròn tới 0,01 (làm tròn nửa lên) trước khi so; mức dưới của `noul` là `round(1 − threshold, 2)` — tránh lỗi số thực (`1 − 0.8` ≠ `0.2`). Bản ghi quyết định lưu giá trị gốc.
- R5. Ngưỡng mặc định `0.8`, `min_confidence` mặc định `0.5`. Tác giả workflow đặt được trong `[0.6, 0.99]`; thấp hơn `0.6` → lỗi validate. Ngưỡng của điểm built-in nằm trong code, đổi bằng ADR kèm báo cáo eval (R20).
- R6. `choice` luôn có phương án `other` ("không khớp phương án nào"), trừ khi tác giả tắt bằng `other: false`. Thứ tự phương án gửi đi được **xáo trộn** (seed ghi vào bản ghi quyết định), vì tài liệu chưa nói gì về thiên lệch theo thứ tự.
  - Câu hỏi so **hai đối tượng cùng vai trò** (`review.same_finding`, các cặp memory) *(E7)*: hai đối tượng đặt theo **thứ tự chuẩn** (sắp theo fingerprint / id), không xáo — đổi chỗ A/B làm đổi quyết định ở 6/64 cặp sát biên trong spike; thứ tự chuẩn cũng giữ memo (R18) ổn định.
- R7. **Không chắc / lỗi / hết thời gian (mặc định 15 s) / chưa có khoá / project tắt Jev** → áp `on_uncertain` đã khai báo:
  - `human`: hỏi người. Thẻ input liệt kê các phương án và xác suất Jev làm gợi ý, không chọn sẵn.
  - `{ default: <nhãn> }`: dùng nhãn mặc định.
  - `fail`: bước `failed: decision_uncertain`.

  Không bao giờ bỏ qua im lặng. Bản ghi quyết định có `source` ∈ `jev | human | default | memo`.
- R8. Lỗi HTTP *(spike S10, E2)*:
  - `401`, `403` → `auth`.
  - `413`, và `400` có `error_type: max_tokens_exceeded` → `too_large`.
  - `400` khác, `415`, `422` → `invalid`.
  - `429` → `rate_limited`; `529`, `503` → `overloaded`; `5xx` khác → `transient`; quá 15 s → `timeout`.
  - **Thử lại nằm trong provider** *(E4)*: adapter `decision-jev` thử lại `rate_limited` / `overloaded` / `transient` tối đa 2 lần, backoff mũ, trong tổng thời gian 15 s (timeout cũng thuộc provider). Decider **không** thử lại thêm (tránh hai tầng thử lại).
  - **Không lưu nguyên body lỗi** vào bản ghi quyết định, event, transcript hay log: `422` chép lại `input` (có thể là state chứa code). Chỉ lưu HTTP status, `DecisionError.code`, `request-id` và tối đa 200 ký tự đầu của `message` sau khi đã che secret *(spike S10, ADR-010)*.

  Mọi lỗi dẫn tới R7.

### 4.3 State gửi đi (dữ liệu rời máy)
- R9. Jev là dịch vụ ngoài: state gửi đi chứa mô tả task, diff, finding — **tức là code rời khỏi máy**.
  - Bật theo project (`decisions: on|off`, mặc định **off**). Bật thì hỏi xác nhận, giải thích dữ liệu nào được gửi và gửi tới host nào.
  - Chat không bao giờ gửi tới Jev. Gợi ý workflow (R12) gửi chữ ở ô Yêu cầu **trước khi** bấm Bắt đầu, nên có công tắc riêng, mặc định tắt, và không gửi khi đang chọn `chat` (F02 R10b, Owner chốt 2027-01-01).
- R10. State do **engine** dựng từ dữ liệu engine đã có (params, output bước, diff đã commit, finding).
  - Không đọc thêm file ngoài phạm vi đọc (02 §7.3).
  - State qua bộ che secret (INV-12) trước khi gửi.
  - Giới hạn theo **token** *(spike S10, E3)*: context của Jev ≈ 32 768 token khi không bật Long-Context. Engine ước token của state: mỗi chữ Nhật (kana, kanji, dấu câu toàn khổ) tính 0,98 ký tự / token *(đo với Jev thật 2026-12-28)*, phần còn lại theo hệ số chữ viết (EN 3,68 · VI 3,24 · văn bản có chữ Nhật 2,14, lấy hệ số nhỏ nhất của các chữ viết có mặt); rồi cắt để state ≤ 28 000 token (chừa chỗ cho câu hỏi).
  - Đồng thời giới hạn ký tự: mặc định 60 000, chỉnh được ≤ 100 000. Áp giới hạn nào chặt hơn.
  - Với bước `decide`, giới hạn áp cho `state` **sau khi** điền nội dung: dài bao nhiêu cũng cắt, không làm bước lỗi. Giới hạn độ dài của template trong file workflow chỉ kiểm lúc nạp workflow.
  - Bị cắt → đánh dấu `[đã cắt]` và ghi `truncated: true` vào bản ghi. Vẫn bị `too_large` → R7, không tự cắt rồi gửi lại.
  - Header Long-Context (`TypeSafe-Danger-Zone-Long-Context`) không dùng ở v1; cần ADR nếu muốn bật.
- R11. Câu hỏi built-in viết bằng tiếng Anh (`instructions`, `criteria`). State giữ nguyên ngôn ngữ gốc (VI/JA/EN). Tài liệu Jev chưa nói về tiếng Việt/tiếng Nhật, nên spike S10 đo độ chính xác trên state VI/JA trước khi bật mặc định.

### 4.4 Điểm quyết định built-in (danh sách đóng, thêm qua ADR)

| ID | Phase | Ngưỡng · chế độ ban đầu (ADR-010) | Câu hỏi | Loại | Dùng để | Nếu không chắc |
|---|---|---|---|---|---|---|
| `approval.scope_drift` | 2 | 0.7 · `active` | Diff có làm việc ngoài phạm vi task không? | `noul` | **Chỉ hiển thị** trên thẻ duyệt (F09) | Không hiện gì |
| `review.finding_resolved` | 3 | 0.9 · `shadow` | Diff mới đã xử lý finding X chưa? | `noul`, mỗi finding đang mở một request, tối đa 10 câu mỗi vòng review tính chung với `review.same_finding` (F07 R5, R9) | Đánh dấu finding, chỉ gửi finding chưa xử lý cho vòng review sau, phát hiện kẹt (F07) | Coi là **chưa** xử lý |
| `review.same_finding` | 3 | 0.85 · `shadow` | Hai finding này có cùng một vấn đề không? | `noul` | Gộp finding giữa các reviewer khi luật so chữ không chắc (F07 R5) | **Không** gộp |
| `workflow.route` | 3 | 0.8 · `active` | Yêu cầu này hợp với workflow nào? | `choice` (các workflow của project, kèm mô tả, + `other`) | Chip gợi ý trong hộp thoại Session mới (F02 R10) | Không gợi ý |
| `memory.relevant` | 3 | chưa đặt · `shadow` | Mục memory này có giúp ích cho task này không? | `noul`, một mục mỗi lần, ≤ 3 lần mỗi bước | Chọn mục ở vùng điểm không chắc (F15 R28) | Theo điểm engine |
| `memory.worth_keeping` | 3 | chưa đặt · `shadow` | Ghi nhớ này là bài học chung của dự án hay chỉ là chi tiết của task? | `noul` | Xếp xuống cuối, thu gọn ở màn chọn bài học (F15 R41) | **Không** ẩn |
| `memory.same` | 3 | chưa đặt · `shadow` | Bài học này là mục mới, cập nhật mục X, hay trùng mục Y? | `choice` (`new`, `update:<id>`, `duplicate:<id>` từ top 3 FTS, + `other`) | Chọn sẵn hành động ở màn xem trước, người đổi được (F15 R39) | `new` |
| `memory.conflicts` | 3 | chưa đặt · `shadow` | Bài học này có mâu thuẫn với mục X không? | `noul` | Cảnh báo ở màn chọn bài học (F15 R41) | Không cảnh báo |
| `memory.still_valid` | 3 | chưa đặt · `shadow` | Diff này có làm mục X sai đi không? | `noul`, ≤ 3 mục mỗi session | Gắn nhãn "cần xác minh" (F15 R42) | Không gắn nhãn |

- Ngưỡng và chế độ ở bảng trên là hằng số trong code; điểm `memory.*` chưa có ngưỡng vì chưa có dataset (đặt bằng ADR khi chuyển `active`). Chuyển `shadow → active` cho hai điểm review: ADR mới, eval có thêm dữ liệu thật, độ chính xác của nhãn rủi ro ≥ 98 % với coverage ≥ 70 % (ADR-010).
- R12. `workflow.route`: chỉ **gợi ý**. Hộp thoại Session mới hiện chip "Gợi ý: *Thực hiện một thay đổi* (0.91)".
  - Người dùng bấm chip mới đổi workflow đang chọn.
  - Bấm Bắt đầu mới chạy.
  - Không bao giờ tự đổi lựa chọn hay tự tạo session.
  - Điểm duy nhất được hỏi khi **chưa có session**. Khi nào hỏi, gửi gì, trần số lần: F02 R10b–R10d. Không có bước, nên không có `on_uncertain` và không có memo (R18).
  - Vẫn ghi một dòng `decisions` với `session_id`, `step_run_id` là null và một event (INV-16), trong một transaction riêng trước khi trả kết quả. Không ghi được → không hiện gợi ý. Đã gửi mà bị huỷ hoặc quá hạn vẫn ghi, với mã lỗi tương ứng. Dòng này không giữ nội dung yêu cầu: không có file state (`state_path` null), và hash của state trộn thêm một giá trị ngẫu nhiên mỗi lần để không dò ngược được. Câu hỏi được lưu chỉ có id, tên, mô tả workflow.
  - Lỗi của lần hỏi này chỉ lưu mã lỗi, HTTP status và `request-id`, **không lưu lời lỗi** (chặt hơn R8), vì lời lỗi của Jev có thể chép lại yêu cầu.
  - `decisions.get` trả lý do riêng `not_kept` cho dòng này, thẻ quyết định hiện "Đã gửi tới Jev, app không lưu nội dung." / 「Jev に送信しましたが、内容はアプリに保存していません。」, không dùng câu "không gửi state" của `not_sent`.
  - Ngưỡng 0.8 của ADR-010 đo trên năm workflow mẫu, trong đó ba cái không có trong app. Đo lại bằng Jev thật với danh sách workflow của app khi Owner chọn lúc chạy (T-02-19); trong lúc đó tính năng mặc định tắt, người dùng tự bật được (Owner chốt 2027-01-02). Cần xem riêng `implement` và `implement-review`: hai mô tả gần giống nhau nên Jev có thể chia điểm và không cái nào đạt 0.8.
- R13. `approval.scope_drift`: badge trên thẻ duyệt.
  - `p ≥ 0.7` → "Có thể vượt phạm vi task" (màu cam).
  - `p ≤ 0.3` → "Đúng phạm vi".
  - Ở giữa → không hiện gì.

  Mốc 0.3 và 0.7 theo dải gợi ý của tài liệu TypeSafe. Badge **không bao giờ** chặn hay tự duyệt.
  - *(E9)* Không luồng tự động nào (policy, `when`, điểm quyết định khác) được đọc kết quả `scope_drift`: injection trong diff lái được 2/4 ca thử ở spike S10. Diff trong state nằm trong khung dữ liệu.
- R14. `review.finding_resolved`: state = task + finding + hunk diff của **đúng file** chứa finding (không cắt mù cả diff). Verdict cuối vẫn do reviewer quyết.
- R15. Mọi điểm built-in chọn hướng **an toàn** khi không chắc: không gộp, chưa xử lý, không gợi ý, không ẩn, không gắn nhãn.
- R15b. Điểm memory (`memory.*`) chỉ nhận `title`/`summary`/`tags`/`paths` của mục và ghi nhớ tạm, không nhận thân mục hay code; không bao giờ nhận memory cá nhân. Jev chỉ **chọn trong các mục đã được duyệt**, không thêm được chữ nào vào prompt (INV-15).

### 4.5 Step `decide` (cho tác giả workflow)
```yaml
- id: triage
  uses: decide
  with:
    state: |
      Task: {{session.request}}
      Plan: {{steps.plan.output.finalText}}
    question:
      type: choice                       # choice | noul | score
      instructions: "What kind of change does this task require?"
      options:                           # choice: 2–50 phương án; score: levels 2–10
        bugfix: "Fixes incorrect existing behaviour"
        feature: "Adds new behaviour"
        docs: "Documentation only, no code"
    threshold: 0.85
    on_uncertain: human                  # human | fail | { default: feature }
- id: docs-check
  uses: check
  when: steps.triage.output.label == docs
```
- R16. Output: `{label, probability, probabilities, confidence?, score?, source, decisionId}`. Rẽ nhánh dùng `when` có sẵn (02 §3.6) trên `steps.<id>.output.label` — **không** thêm cú pháp điều khiển mới.
- R17. Validate khi lưu:
  - Nhãn phương án khớp `[a-z0-9_-]{1,40}`.
  - Không trùng nhãn với `other`.
  - `default` là nhãn hợp lệ.
  - `when` tham chiếu nhãn có tồn tại (cảnh báo nếu sai chính tả; Xem trước nhận lưu ý `unknown_decide_label {stepId, decideStepId, label}`, 02 §3.8).
- R18. **Ghi nhớ** (idempotent khi resume): cùng session + bước + hash câu hỏi + hash state + model → dùng lại quyết định cũ (`source: memo`), không gọi lại. Resume không làm quyết định "lật".

### 4.6 Ngân sách, chi phí
- R19. Token của Jev tính **riêng** (`usage.decision = {calls, inputTokens, outputTokens}`), không cộng vào token agent. Tài liệu ghi output token hiện chưa tính phí, nhưng vẫn ghi lại *(E6: 20 token / `noul`, ≈ 61 token / `choice` 6 phương án)*.
  - Mặc định mỗi session ≤ 50 lần gọi.
  - **Ngân sách con** cho nhóm điểm `memory.*`: ≤ 10 lần gọi mỗi session (tính cả vào tổng 50), và ≤ 30 lần mỗi lần mở màn chọn bài học (không thuộc session nào), để memory không lấn các điểm duyệt / review. Chạm trần con → các điểm memory đi theo R7, các điểm khác không bị ảnh hưởng.
  - Chạm trần → mọi quyết định sau đi theo R7.
  - Lần hỏi không có session (R12) không thuộc ngân sách session nào: có trần riêng ở F02 R10c, và vẫn cộng vào tổng theo ngày/tháng.
  - Settings hiện tổng theo ngày/tháng.

### 4.7 Đo lường và đổi ngưỡng
- R20. `aidev-cli decide eval <dataset.jsonl> --point <id>`: chạy bộ ví dụ đã gán nhãn. Báo cáo:
  - độ chính xác và tỉ lệ tự quyết (coverage) theo từng ngưỡng;
  - phân bố xác suất;
  - độ trễ p50/p95;
  - token.

  Đổi ngưỡng built-in hoặc bản model = PR kèm báo cáo eval + ADR.
- R22. **Chế độ theo điểm**: mỗi điểm built-in có chế độ `active | shadow`, là hằng số trong code (cột Phase ở §4.4).
  - `shadow`: Jev vẫn được hỏi và ghi `decisions`, nhưng kết quả **không** được dùng; luôn đi theo nhánh "Nếu không chắc".
  - Chuyển `shadow` → `active` = ADR kèm báo cáo eval trên dataset có nhãn (`evals/decisions/<point>.jsonl`) và số liệu dùng thật (ví dụ `memory_usage`: mục Jev chọn có được agent mở đọc không).
  - Khác với `decisions.shadow` của project (áp cho mọi điểm của project đó).
  - Ở shadow, thẻ "Cần bạn" không hiện xác suất của Jev, để câu trả lời của người không bị lệch theo Jev khi dùng làm dữ liệu chọn ngưỡng (Owner chốt 2026-12-21).
- R21. Settings › Jev có **"Thử câu hỏi"**: nhập state + câu hỏi → xem xác suất từng phương án, quyết định theo ngưỡng, độ trễ, token. Request thật, có hỏi xác nhận vì tốn token.

## 5. Giao diện
Thẻ quyết định trong dải bước / tab Sự kiện (F03):
```
┌ triage · decide ───────────────────────────── jev-1.14.0 · 0.4 s ┐
│ What kind of change does this task require?                       │
│ feature ████████████████░░░░  0.86  ✓ (ngưỡng 0.85)               │
│ bugfix  ███░░░░░░░░░░░░░░░░░  0.11                                 │
│ docs    ░░░░░░░░░░░░░░░░░░░░  0.02   other 0.01                    │
│ Nguồn: jev   [Xem state đã gửi]                                   │
└───────────────────────────────────────────────────────────────────┘
```
Khi không chắc và `on_uncertain: human` → thẻ "Cần bạn" (F09) với các nút phương án + thanh xác suất Jev (không chọn sẵn).

Thẻ duyệt (F09) thêm một dòng: `Jev: Có thể vượt phạm vi task (0.78)` hoặc `Jev: Đúng phạm vi (0.12)`.

## 6. Dữ liệu và API
- Bảng `decisions` (02 §10.1); event `decision_made`, `decision_escalated` (F13).
- Query:
  - `decisions.list({sessionId?, point?, cursor})`: mỗi dòng có câu hỏi đã gửi (`question_json`), xác suất từng phương án (`answer_json`), `confidence`, `truncated`, có file state hay không; **không** kèm nội dung state.
  - `decisions.get({id})`: một bản ghi cùng dạng dòng `decisions.list`, kèm nguyên văn state đã gửi (file `state_path`, đã che secret và cắt trước khi gửi, R10; không che lại, không sửa) cho nút "Xem state đã gửi" (§5, F03 R11). File không còn / đọc lỗi / vượt 100 000 ký tự / không gửi state → `state: null` kèm lý do, không phải lỗi. Engine chỉ đọc đúng file của bản ghi trong thư mục session của mình.
  - `decisions.status()`: provider, profile, model, trạng thái khoá, usage tháng.
- Command:
  - `decision.test({state, question})` (R21, tốn token).
  - `settings.update` cho nhóm `decisions`.
- `StepContext.decide: DecisionGateway` (02 §4) — step type gọi `ctx.decide.ask(point, request)`, không gọi provider trực tiếp.

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–11, 14, 15, 16, 20–25. Phase 3: AC 12, 13, 17, 18, 19.

- AC-14-01: `choice` với `probabilities[choice] = 0.86`, ngưỡng 0.85 → `source: jev`, nhãn đó. Với 0.84 → đi theo `on_uncertain`.
- AC-14-02: Jev chọn `other` với xác suất 0.95 → coi là không chắc (R4).
- AC-14-03: `noul` p = 0.5, ngưỡng 0.8 → không chắc; p = 0.15 → `no`.
- AC-14-04: Không có `TYPESAFE_API_KEY` → mọi `decide` đi theo `on_uncertain`, session không lỗi vì thiếu khoá; Settings hiện "chưa có khoá".
- AC-14-05: Provider giả trả 429 hai lần rồi 200 → quyết định thành công, tổng thời gian ≤ 15 s, Decider không gọi lại provider lần nào (thử lại nằm trong adapter). Trả 401 → `auth`, đi theo R7.
- AC-14-06: Project `decisions: off` → không có request HTTP nào tới Jev (kiểm bằng mock mạng), kể cả từ điểm built-in.
- AC-14-07: State chứa chuỗi giống token (`ghp_…`, `sk-…`) → bản gửi đi đã che (INV-12).
- AC-14-08: Resume session sau một bước `decide` đã xong → không gọi lại Jev, `source: memo`, cùng nhãn (R18).
- AC-14-09: Workflow đặt `threshold: 0.5` → lỗi validate khi lưu.
- AC-14-10: Không có cấu hình nào để một quyết định Jev làm `approval.decide`, override policy, tăng budget hay đổi `readScope` (kiểm tĩnh: `DecisionGateway` không có tham chiếu tới các API đó — INV-15).
- AC-14-11: Mỗi quyết định có một dòng `decisions` + event `decision_made` trong cùng transaction với kết quả bước (INV-16).
- AC-14-12: `review.same_finding` p = 0.7 (ngưỡng 0.85) → hai finding vẫn giữ riêng.
- AC-14-13: `workflow.route` chọn `implement` p = 0.95 → hộp thoại chỉ hiện chip gợi ý; workflow đang chọn không đổi; không session nào được tạo cho tới khi người dùng bấm Bắt đầu.
- AC-14-14: Thứ tự phương án trong request khác nhau giữa hai lần gọi (xáo trộn), seed có trong bản ghi.
- AC-14-15: `aidev-cli decide eval` với dataset 100 dòng → báo cáo có coverage và độ chính xác cho các ngưỡng 0.6…0.95.
- AC-14-16: Hết 50 lần gọi trong session → lần thứ 51 đi theo R7 với lý do `budget`, có event.
- AC-14-17: Đã dùng 10 lần gọi cho `memory.*` → lần memory thứ 11 đi theo R7 (`budget`), nhưng `approval.scope_drift` vẫn gọi Jev bình thường.
- AC-14-18: Điểm `memory.conflicts` ở `shadow`, Jev trả p = 0.95 → có bản ghi `decisions`, màn chọn bài học **không** hiện cảnh báo.
- AC-14-19: State gửi cho mọi điểm `memory.*` không chứa thân mục memory, không chứa nội dung `personal_memory`, không chứa diff (trừ `memory.still_valid` — chỉ hunk của file thuộc `paths` của mục).
- AC-14-20: Fixture `typesafe-pinned-model-200` → request gửi `jev-1.14.0`; bản ghi quyết định lưu `response.model`; cấu hình model `jev-1.14` → lỗi cấu hình, không gửi request.
- AC-14-21: Fixture lỗi → mã đúng: 403 → `auth`; 400 `max_tokens_exceeded` → `too_large`; 415 → `invalid`; 503 → `overloaded`; 502 → `transient`. Bản ghi không chứa body lỗi.
- AC-14-22: State tiếng Nhật 70 000 ký tự (≈ 71 400 token) → bị cắt còn ≤ 28 000 token ước tính, `truncated: true`; state tiếng Anh 60 000 ký tự → không bị cắt theo token, chỉ theo giới hạn ký tự; bước `decide` có `state` dài hơn 64 KiB sau khi điền nội dung → vẫn cắt và hỏi, bước không `config_error`.
- AC-14-23: `review.same_finding` hỏi cặp (A, B) rồi (B, A) → hai request có nội dung giống hệt nhau (thứ tự chuẩn), lần hai `source: memo`.
- AC-14-24: `noul` ngưỡng 0.8, p = 0.2000000001 → `no`; p = 0.795 → làm tròn 0.80 → `yes`; `choice` 0.845 với ngưỡng 0.85 → chấp nhận.
- AC-14-25: Kiểm tĩnh: không module nào ngoài thẻ duyệt (F09) đọc kết quả `approval.scope_drift`.

## 8. Câu hỏi mở
- (Đã chốt, ADR-010) Mặc định **TypeSafe trực tiếp**; AIML API là dự phòng (`verified: false`).
- (Đã chốt khi duyệt) Có chế độ shadow theo project: cờ `decisions.shadow`.
  - Jev vẫn được gọi và ghi lại, nhưng mọi `decide` đi theo `on_uncertain`.
  - Sau 2–4 tuần dùng dữ liệu thật để chọn ngưỡng.
- Có thêm điểm built-in "phân loại check fail: lỗi code / môi trường / flaky" không? Đề xuất: để sau, có dữ liệu thật rồi xét qua ADR.
