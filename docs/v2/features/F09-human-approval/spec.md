# F09 — Người tham gia: `approval` và `input`
Trạng thái: approved (Owner duyệt 2026-12-09; §6 thêm query `approval.get`, Owner chốt 2026-12-17; §7 "Theo phase": AC-09-13 sang Phase 3, Owner chốt 2026-12-23 (Q-F09-3); thêm R15, R16, AC-09-14–17 kiểu nút Duyệt và kết quả check cũ, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR)   Phase: 2   Liên quan: 02 §9, INV-05, INV-10, INV-15, F03, F08, F14

## 1. Mục tiêu
Người dùng quyết định ở những điểm workflow khai báo; quyết định chỉ có thể đến từ người, qua UI.

## 2. Phạm vi
- Trong: step `approval`, step `input`, approval `policy_override` (F08), hàng "Cần bạn", thông báo OS, hết hạn.
- Ngoài: duyệt nhiều người / phân quyền, duyệt qua email/Slack.

## 3. User story
- Là người duyệt, tôi muốn thấy diff + kết quả kiểm tra rồi chọn Duyệt / Yêu cầu sửa / Từ chối.
- Là tác giả workflow, tôi muốn hỏi người dùng một câu (chọn phương án) giữa chừng.

## 4. Hành vi
```yaml
- id: approve-plan
  uses: approval
  with:
    title: "Duyệt plan: {{session.title}}"
    show: [plan, diff, checks]        # các khối hiển thị trong thẻ
    on_changes: plan                  # "Yêu cầu sửa" → goto bước này với comment làm feedback
    expires_in: 24h                   # tuỳ chọn
- id: ask
  uses: input
  with:
    question: "Chọn phạm vi test"
    schema: { scope: { type: enum, values: [smoke, full] } }
```
- R1. Vào bước: tạo `approvals(pending)`, session `waiting(approval|input)`, **nhả slot** (INV-05), gửi thông báo OS (nếu bật; mặc định **bật** cho approval và input của workflow, chat không gửi — F04 R2b).
- R2. Quyết định `approval`: `approve` → bước `passed`; `request_changes(comment)` → goto `on_changes` với comment là feedback (đếm vào `max_attempts` của bước đó, mặc định 3: yêu cầu sửa được 3 lần, lần thứ 4 hết lượt → xử lý như `stop`, màn session nói rõ đã hết lượt yêu cầu sửa và cách chạy tiếp); `reject(comment)` → session `failed: approval_rejected`.
- R3. `input`: form sinh từ `schema`; submit → `output = giá trị`, dùng được qua `{{steps.ask.output.scope}}`.
- R4. Chỉ command `approval.decide` / `input.submit` từ UI làm thay đổi (INV-10). Không có API nào khác, không có cờ "tự duyệt" bật được trong lúc session chạy.
- R5. Bỏ qua bước approval chỉ qua `when` (giá trị tham số lúc **tạo** session, nằm trong snapshot).
- R6. Hết hạn → `failed: approval_expired` (resumable từ bước approval).
- R7. Hàng **"Cần bạn"**: màn Cần bạn trên thanh icon kèm badge số lượng, cùng số trên icon taskbar (F16 R6); lọc "Cần tôi" trong cây session (F01 R7); phím `Ctrl+Shift+N` mở việc cũ nhất (F16 R13).
- R8. Quyết định được ghi event `approval_decided {kind, decision, comment, actor:'user'}`; thẻ đã quyết định hiện lại trong tab Sự kiện.
- R9. Hai cửa sổ cùng quyết định một approval → cái sau nhận `conflict`.
- R10. **Gợi ý phạm vi (Jev, phase 2)**: thẻ duyệt có `show: [diff]` và project bật Jev → engine hỏi điểm `approval.scope_drift` (F14 R13) khi tạo approval.
  - Kết quả hiện một dòng trên thẻ: `p ≥ 0.7` → "Có thể vượt phạm vi task", `p ≤ 0.3` → "Đúng phạm vi", còn lại không hiện.
  - Chỉ để người duyệt chú ý. **Không** chặn, không chọn sẵn, không đổi nút (INV-15).
- R11. **Quyết định lên người** (`decide` với `on_uncertain: human`, F14 R7): thẻ input với một nút cho mỗi phương án.
  - Thanh xác suất của Jev hiện bên cạnh làm gợi ý, **không chọn sẵn**.
  - Chọn xong → bản ghi `decisions` có `source: human`.
- R12. **Bỏ qua / mở lại finding**: ở thẻ duyệt, tab Kiểm tra › Findings (F03 R13) hoặc thông báo `stuck` (F07 R6), người dùng chọn "Bỏ qua" một finding.
  - Bắt buộc lý do ≥ 10 ký tự (ví dụ "false positive: biến đã được kiểm tra ở middleware").
  - Finding → `dismissed`: không đưa lại vào feedback, không tính vào ngưỡng verdict (INV-18).
  - "Mở lại" đưa về `reopened`.
  - Cả hai chỉ qua command UI (INV-10) và ghi event `finding_dismissed` / `finding_reopened` với `actor=user`.
  - Session đang `failed: stuck` có thể resume ngay sau khi bỏ qua.
- R13. **Trạng thái base** (F10 R5b): thẻ duyệt có `show: [diff]` hiện một dòng khi base đã tiến: "Base đã tiến N commit" và, nếu có, "xung đột: <file>…" (tối đa 5 file, còn lại "và K file khác"). Chỉ để người duyệt biết; không chặn, không đổi nút. Thẻ ở dạng thanh cũng hiện dòng này (F03 R3b).
- R14. **Memory đề xuất** (F15 R37–R38, phase 3): thẻ có `show: [memory]` hiện các đề xuất memory của session.
  - Mỗi đề xuất: Chấp nhận / Sửa / Bỏ, và hành động (mục mới / cập nhật / thay thế / đánh dấu deprecated) — chọn sẵn theo `memory.same` nếu Jev chắc, người đổi được.
  - Đề xuất bị `memory.worth_keeping` ẩn nằm trong dòng "N đề xuất đã ẩn", mở ra được.
  - Quyết định memory độc lập với quyết định Duyệt / Từ chối thay đổi code; chỉ qua command UI (INV-10, INV-20).
  - Session không có đề xuất nào → khối memory không hiện.
- R15. **Kiểu nút Duyệt**: Duyệt là nút chính khi không có vấn đề nào dưới đây. Có ít nhất một → Duyệt thành nút thường và thẻ có dòng lý do ngay cạnh các nút (ví dụ "unit trượt · 2 finding lớn mở"); bấm một lý do → mở đúng chỗ xem nó.
  - Vấn đề: check trượt, gồm cả kết quả ở commit cũ (R16); vi phạm policy; finding `critical` / `major` ở trạng thái `open` hoặc `reopened`.
  - Chỉ đổi cách hiện: không chặn, không thêm hộp xác nhận, phím `A` vẫn dùng được.
  - Gợi ý của Jev (R10) và trạng thái base (R13) không phải vấn đề theo quy tắc này: nút không đổi (INV-15).
- R16. **Kết quả check trên thẻ**: thẻ xét lần chạy mới nhất của **từng bước** `check` đã chạy trong session, không chỉ bước chạy sau cùng. Bước trượt mà workflow vẫn chạy tiếp cũng tính là trượt.
  - Kết quả có `checkedSha` khác `headSha` của thẻ → tính là trượt cho R15, không hiện dấu ✓, và thẻ ghi rõ kết quả ở commit nào, thay đổi đang duyệt ở commit nào.
  - Chỉ là cách thẻ hiện và R15: trạng thái bước check, `on_fail` và điều kiện push (INV-06) không đổi.

## 5. Giao diện
Vị trí thẻ (cột hoặc thanh) theo F03 R3b.
```
┌ Cần bạn · Duyệt thay đổi ABC-123 ────────────────── chờ 12 phút ┐
│ Thay đổi: 4 file (+210 −12)  ·  Kiểm tra: lint ✓ unit ✕          │
│ Jev: ⚠ Có thể vượt phạm vi task (0.78)                            │
│ Base đã tiến 2 commit · xung đột: src/auth/login.ts               │
│ [Xem diff] [Xem kiểm tra]                                         │
│ ⚠ unit trượt                        (Duyệt là nút thường, R15)    │
│ Nhận xét: [............................................]          │
│ [Duyệt (A)]  [Yêu cầu sửa (C)]  [Từ chối (R)]                     │
└───────────────────────────────────────────────────────────────────┘
```
Phím `A`/`C`/`R` chỉ hoạt động khi thẻ đang được focus (tránh duyệt nhầm — lỗi PoC có hai handler phím `a`).

## 6. Dữ liệu và API
- Bảng `approvals`; command `approval.decide({approvalId, decision, comment?})`, `input.submit({approvalId, values})`, `finding.dismiss({findingId, reason})`, `finding.reopen({findingId})`; query `approvals.pending({cursor})`, `approval.get({approvalId})` (một approval đủ để vẽ thẻ: tóm tắt, payload, trạng thái, quyết định nếu có; Owner chốt 2026-12-17), `session.findings({sessionId, states?, cursor})` (finding đã lưu có `id`, cho hộp Bỏ qua R12); subscribe `approvals`.
- Thẻ `decision` (R11) trả lời bằng `input.submit({approvalId, values: { choice: <nhãn> }})`, nhãn thuộc `options` (`DECISION_INPUT_FIELD`, Owner chốt 2026-12-17).

## 7. Tiêu chí chấp nhận
- AC-09-01: Session vào `approval` → `slots.running` giảm 1, session khác trong hàng đợi bắt đầu.
- AC-09-02: "Yêu cầu sửa" với comment → bước `on_changes` chạy lại, prompt chứa comment.
- AC-09-03: Từ chối → `failed: approval_rejected`, worktree giữ nguyên.
- AC-09-04: Không tồn tại đường nào (API, file, env) để process agent thay đổi `approvals` hoặc cờ duyệt của session đang chạy (test: provider-fake chạy lệnh gọi mọi API có thể; kiểm tra không có cổng TCP mở).
- AC-09-05: Quyết định đồng thời từ 2 cửa sổ → một thành công, một nhận `conflict`.
- AC-09-06: `input` enum → giá trị chọn dùng được trong template bước sau.
- AC-09-07: Phím `A` khi focus không ở thẻ approval → không duyệt.
- AC-09-08: decision-fake trả `scope_drift` 0.9 → thẻ hiện cảnh báo; approval vẫn `pending` tới khi người bấm; không có đường nào để kết quả Jev đổi trạng thái approval.
- AC-09-09: Project tắt Jev → thẻ duyệt không có dòng Jev, không có request HTTP.
- AC-09-10: Bỏ qua finding không ghi lý do → bị từ chối; ghi lý do → finding `dismissed`, event `finding_dismissed` có `actor=user`, vòng sau feedback không chứa finding đó.
- AC-09-11: Không có đường nào từ process agent gọi `finding.dismiss` (cùng test với AC-09-04).
- AC-09-12: Base tiến 2 commit có xung đột ở `a.ts` → thẻ hiện dòng base kèm `a.ts`; approval vẫn `pending`, các nút không đổi.
- AC-09-13: Thẻ `show: [diff, memory]` có 2 đề xuất; Chấp nhận 1, Bỏ 1, rồi Duyệt → có đúng một commit memory chứa đề xuất được chấp nhận, trước bước `policy`.
- AC-09-14: Thẻ có check đạt ở đúng `headSha`, không còn finding `critical` / `major` mở → Duyệt là nút chính. Lần lượt có một check trượt, một vi phạm policy, một finding `major` mở → Duyệt là nút thường, có dòng lý do; bấm Duyệt hoặc phím `A` khi focus ở thẻ → duyệt được ngay, không có hộp xác nhận.
- AC-09-15: Workflow có bước `lint` trượt vẫn chạy tiếp rồi bước `test` đạt → thẻ hiện cả hai, lý do nêu `lint` trượt.
- AC-09-16: Check đạt ở commit cũ hơn `headSha` → thẻ không hiện ✓ cho check đó, ghi cả hai commit, Duyệt là nút thường.
- AC-09-17: Chỉ có cảnh báo của Jev hoặc base đã tiến → Duyệt vẫn là nút chính. Finding `major` bị bỏ qua (R12) → không còn trong lý do; mở lại → có lại.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–12. Phase 3: AC 13 (cần đề xuất và commit memory của F15, Phase 3; Q-F09-3), 14–17.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Thông báo OS: mặc định bật cho approval (và input của workflow), tắt cho chat (R1).
