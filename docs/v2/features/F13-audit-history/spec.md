# F13 — Audit và lịch sử
Trạng thái: approved (Owner duyệt 2026-12-09; R1 event memory, R7 cột Memory sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R4b, AC-13-09, AC-13-11 thêm mã lỗi `audit_unavailable`, Owner duyệt 2026-12-10; R3 xoay khoá khi chuỗi rỗng, thêm AC-13-15, Owner duyệt cùng ngày; R1 `trust_granted` cho workflow (F12 R2d), Owner chốt hướng 2026-12-22, duyệt khi merge PR của T-05-09; thêm `commands?` (T-05-14), Owner chốt 2026-12-23; R9 giữ session `failed` còn chạy tiếp được, Owner chốt 2026-12-24; R5, §5 bộ lọc ở sidebar, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR; ghi vị trí bộ lọc ở sidebar thuộc Phase 3, theo review PR #680, chờ Owner duyệt khi merge PR; R7 ô chọn của Báo cáo usage ở sidebar, thanh so sánh, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R1 bốn event `board_*` theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, duyệt 2026-12-29 (PR #746); `board_station_changed` thêm `project_linked` theo plan F17, chờ Owner duyệt khi merge PR; R1 payload của `pr_created` (F10 R6–R6e, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R1 event `checks_draft_tested` theo ADR-020 (F08 R15, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R4, AC-13-11 câu chữ của kết quả xác minh khi chưa kiểm được hết chữ ký, khi chuỗi gãy hoặc bị cắt (T-13-27), chờ Owner duyệt khi merge PR; R4b, AC-13-17 kho khoá trên Ubuntu (ADR-049), Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR)   Phase: 1 (ghi event + khoá), 2 (xem đầu §4)   Liên quan: 02 §10, §11, §14.2, INV-03, INV-11, INV-12, ADR-007, spike S7

## 1. Mục tiêu
Biết ai (người / agent / hệ thống) đã làm gì, khi nào, trong session nào; phát hiện được log bị sửa; xuất được để báo cáo.

## 2. Phạm vi
- Trong: màn Audit (lọc, phân trang), xác minh chuỗi, xuất JSONL, báo cáo usage.
- Ngoài: gửi log lên server, SIEM.

## 3. User story
- Là trưởng nhóm, tôi muốn xem tháng này các session đã override policy những lần nào và lý do.
- Là người dùng, tôi muốn biết mỗi project tốn bao nhiêu token tuần này.

## 4. Hành vi
**Theo phase:**
- Phase 1 (kế hoạch Phase 1, Q10): R1 cho các event Phase 1 dùng, R2, R3, R4b — mọi event ghi từ Phase 1 đã có hash + HMAC + `key_id`.
- Phase 2: R1 đủ, R4 (xác minh), R5–R9 (màn Audit, xuất, báo cáo usage, dọn dữ liệu).
- Phase 3: vị trí bộ lọc của R5 ở sidebar và nút "Bộ lọc" khi sidebar ẩn (issue #447). Ở Phase 2, bộ lọc nằm ở đầu khung chính.

- R1. Event miền được ghi (danh sách đóng, mở rộng qua ADR): `session_created`, `session_state`, `step_started`, `step_finished`, `agent_turn` (tổng hợp, không có text), `tool_blocked`, `check_result` `{stepRunId, stepId, checkedSha, status, results: [{name, status, exitCode, durationMs, reason?, cached, flaky, findings}]}` (`findings` là số finding), `policy_result` `{stepRunId, stepId, checkedSha, status, violations, rules}` (`violations` là số vi phạm), `approval_requested`, `approval_decided`, `policy_override`, `budget_exceeded`, `workspace_created`, `pushed`, `pr_created` `{kind, url?, branch, baseBranch, via?, fallbackReason?}` (hai khoá cuối từ Phase 3, F10 §6; không có tiêu đề hay nội dung PR), `pr_updated` `{url, branch, sha, bodyUpdated}` và `pr_feedback_given` `{prUrl, sessionId, count, newPr}`, `pr_review_posted` `{prUrl, sessionId, count, reviewUrl}` (Phase 3, F10 §6, ADR-030, ADR-036; không có chữ của góp ý), `settings_changed`, `project_registered`, `workflow_saved` `{id, hash, cause: editor|confirmed}` (Phase 3, F05 §6; `confirmed` = xác nhận bản sửa ngoài app; không có nội dung workflow), `agent_fallback` `{role, from, to, reason, reviewer?}` (`reviewer` từ Phase 3, F07: khoá `<bước>#<thứ tự>`), `loop_iteration` `{iteration, cause, fromStep, toStep, count, max}`, `finding_dismissed` `{findingId, reason}`, `finding_reopened`, `decision_made` `{decisionId, point, label, probability, threshold, source, model}`, `decision_escalated` `{decisionId, point, cause: uncertain|error|timeout|disabled|budget|shadow}`, `agent_rate_limited` `{provider, model, waitMs}`, `repo_lock_wait` `{projectId, waitedMs, holder}`, `base_conflict` `{aheadBy, files, omitted?}`, `memory_noted` `{count, by: agent|engine|user, extra?, sawLessons?, stepRunId?}`, `memory_lessons_chosen` `{batchId?, chosen, dropped}`, `memory_committed` `{sha, entryIds, batchId?}`, `board_notes_sent` `{count}`, `board_lessons_chosen` `{sprintId, chosen, dropped}` (năm loại này chỉ có mã và số đếm, không có chữ của ghi nhớ; ADR-043), `memory_consolidate_skipped` `{reason}`, `trust_required` `{projectId, added, changed, removed, omitted?}`, `trust_granted` `{projectId, commandsHash, configSha}` khi tin cậy lệnh, hoặc `{projectId, configSha, workflow: {id, file, hash, prompts, commands?, filesHash}}` khi tin cậy một workflow (F12 R2d; mỗi event đúng một phần, `prompts` là số file prompt, `commands` là số file lệnh của repo, `filesHash` = SHA-256 của danh sách file kèm mã nội dung), `chat_context_reset` `{reason}`, `chat_agent_changed` `{from, to}`, `agent_compacted` `{trigger, preTokens, postTokens, durationMs}`, `agent_handoff` `{fromSdkSession, reason}`, `data_cleanup` `{kind, items, bytes}`, `attachments_sent` `{stepRunId, provider, model, items: [{kind, bytes, hash}]}` (Phase 3, F18 R23, ADR-032; không có tên file), `key_rotated` `{fromKeyId, toKeyId, proof}`, `key_reset` `{lostKeyId, toKeyId, reason}` (ADR-007), `budget_changed` `{from, to, reason: ask|resume}` (người tăng budget ở F04 R9 hoặc khi resume F03; `budget_exceeded` ghi lúc chạm trần, kèm `action: ask|fail`), `project_updated` `{fields}`, `project_removed`, `workflow_deleted` `{id, hash}`, `audit_exported` `{filter, count, includeTranscripts}`; Phase 3 (F17, ADR-019): `board_card_accepted` `{cardId, contentHash}`, `board_card_claimed` `{cardId, sessionId?, auto}` (`auto` = máy tự lấy ở mức 1), `board_card_released` `{cardId, reason}`, `board_station_changed` `{action: joined|left|revoked|cert_confirmed|project_linked}`, `board_drafts_sent` `{projectId, source, items: [[index, commandId]]}` ghi trước khi gửi và `board_draft_created` `{projectId, source, index, commandId, cardId, number}` sau mỗi thẻ (F17 R45; `source` = session, lần chạy bước và lượt chat, hoặc mã băm của file; không có nội dung thẻ); Phase 3 (F08 R15, ADR-020): `checks_draft_tested` `{projectId, configSha, draftHash, results: [{name, status}]}`.
  - `check_result`: một event cho mỗi lần chạy bước `check` có ít nhất một check đã chạy, `status` ∈ `passed | failed`; không có tóm tắt, nội dung finding, đường dẫn output hay lệnh. Session bị huỷ giữa bước, hay bước dừng trước khi check nào chạy (vd. lệnh chưa tin cậy) → không có, chỉ có `step_finished`.
  - `policy_result`: một event cho mỗi lần bước `policy` kiểm xong diff, `status` ∈ `passed | violations`, ghi trước khi người quyết định; chỉ có số vi phạm và tên quy tắc, không có đường dẫn file hay chi tiết. Bước dừng trước khi kiểm được (vd. `unchecked_commit`) → không có, chỉ có `step_finished`.
  - Không có event riêng: `role.save` / `role.remove` ghi bằng `settings_changed` `{keys}`; step `input` (F09) ghi bằng `approval_requested` / `approval_decided` có `kind`; kết thúc session ghi bằng `session_state`.
- R2. Mỗi event: `actor` ∈ `user | agent:<role> | system | check`, `sessionId?`, payload nhỏ (≤ 8 KB; nội dung lớn nằm ở artifact/transcript, event chỉ giữ đường dẫn + hash). Danh sách dài tuỳ theo repo (`trust_required`, `base_conflict`) thì giữ các mục đầu còn vừa, không cắt giữa một mục, và ghi `omitted` = tổng số mục không ghi; vắng `omitted` = đủ. Ngoại lệ cho dữ liệu cũ: `base_conflict` ghi trước T-12-77 có thể đã bị cắt mà không có `omitted`. Lỗi từ dịch vụ ngoài (provider, Jev) chỉ ghi mã + thông điệp ngắn đã che secret, không lưu nguyên body response (F14 R8).
  - Trường dài do người nhập hay danh sách file (`approval_decided.comment`, `policy_override.reason`, `finding_dismissed.reason`, `base_conflict.files`) vượt chỗ của event thì bị cắt: văn bản giữ phần đầu kèm đuôi "… [đã cắt]", danh sách giữ các mục đầu. Bản đủ ở `approvals.comment`, `findings.resolution_note`, `step_runs.output_json`. Giới hạn đã biết: finding bỏ qua rồi mở lại thì `resolution_note` bị xoá (02 §10.3), nên lý do quá dài (khoảng hơn 7 KB) mất phần cuối.
- R3. Chuỗi hash + HMAC (02 §10.2); "neo" hash đầu chuỗi ghi ra `logs/audit-anchors.log` mỗi 100 event và khi tắt app. Chuỗi rỗng vẫn xoay khoá được: `key_rotated` là event đầu tiên với `hash_prev = 0…0`, `proof` tính trên `hash_prev` đó (ADR-007); xoay khoá luôn để lại dấu vết.
  - Giới hạn đã biết (mức A): app crash rồi có người xoá đuôi chuỗi → các event sau neo cuối (tối đa 99) không phát hiện được bị cắt.
- R4. Xác minh: chạy nền, có tiến độ, huỷ được; kiểm tra toàn chuỗi theo lô (không tải hết vào bộ nhớ) qua mọi khoá trong keyring, kiểm tra neo; kết quả `ok` (kèm số event `macUnverified` khi khoá cũ không còn giải mã được) / `broken at <id>` kèm lý do (`hash_mismatch`, `mac_mismatch`, `key_mismatch`, `rotation_invalid`, `unknown_key`) / `truncated after <id>`. Khi `ok` mà `macUnverified` lớn hơn 0, màn Audit hiện câu chính "Chuỗi khớp, chưa kiểm được hết chữ ký" với dấu ⚠, không hiện "nguyên vẹn" hay ✓; kiểm được hết chữ ký thì mới hiện ✓. Khi chuỗi gãy hoặc bị cắt, màn Audit hiện "Số event khớp chuỗi tới chỗ đó", không nói các event đó còn nguyên vẹn.
- R4b. Khoá audit (ADR-007):
  - `safeStorage` không khả dụng → không bao giờ lưu khoá rõ; engine không ghi event nên không chạy session; UI báo lỗi.
    - Trên Linux (ADR-049), chỉ tính là khả dụng khi khoá do kho khoá của hệ điều hành giữ (ví dụ GNOME Keyring). Không có kho, hoặc kho đang khoá, là `no_safe_storage`: giữ nguyên tệp khoá. Cùng luật cho khoá nối trạm tin (F17).
    - Cài hoặc mở khoá kho xong thì mở lại app và chạy tiếp với khoá cũ, không phải làm gì thêm.
  - Trong trường hợp trên và trường hợp `active_key_lost` dưới đây, mọi command cần ghi event (tạo / tiếp tục session, quyết định duyệt…) trả lỗi API `audit_unavailable` với `reason: 'no_safe_storage'` hoặc `'active_key_lost'` (02 §13); UI dẫn tới Settings › Bảo mật (F12 R12b; với `active_key_lost`: nút "Tạo khoá mới"). Query (xem Audit, verify, xuất) vẫn chạy.
  - Khoá đang dùng không giải mã được (`active_key_lost`: blob hỏng, mất `Local State`, đổi user/máy) → không ghi đè tệp khoá; engine ngừng ghi event tới khi người dùng xác nhận "Tạo khoá mới"; sau đó ghi `key_reset` ký bằng khoá mới, đoạn cũ chỉ còn kiểm được hash.
  - Xoay khoá chỉ khi người dùng bấm "Xoay khoá audit…" (Settings › Bảo mật); không xoay định kỳ ở v1.
  - File neo `logs/audit-anchors.log` chưa ký ở v1 (mức A: process cùng user lấy được khoá).
- R5. Màn Audit: bộ lọc ở sidebar (F16 R2); cửa sổ hẹp làm sidebar ẩn (F16 R15) thì đầu màn có nút "Bộ lọc" kèm số bộ lọc đang đặt. Vị trí bộ lọc thuộc Phase 3; Phase 2 để bộ lọc ở đầu khung chính. Lọc theo project, session, loại event, actor, khoảng thời gian; phân trang cursor (INV-11); bấm event mở session tại vị trí tương ứng.
- R6. Xuất JSONL theo bộ lọc, **ghi luồng** ra file người dùng chọn (không dựng cả chuỗi trong bộ nhớ — lỗi PoC); có tuỳ chọn kèm transcript (đã che secret).
- R7. Danh sách event và Báo cáo usage là hai mục ở sidebar; các ô chọn của báo cáo usage (nhóm theo, từ ngày, đến ngày) cũng ở sidebar. Cột token tính vào budget có thanh so sánh. Báo cáo usage: tổng theo project / workflow / provider / ngày, từ `agent_turns` (truy vấn tổng hợp SQL, không quét event). Cột: token tính budget (02 §14.2), token thô từng loại (input, output, cache đọc, cache ghi), chi phí `costUsdEstimate` (F06 R4; provider không báo → "—", tổng chỉ cộng phần có số và ghi rõ "chưa gồm N lượt không có chi phí"). Thêm phần **Jev** từ bảng `decisions`: số lần gọi, token vào, tỉ lệ `jev` / `human` / `default` / `memo` theo điểm quyết định, độ trễ p50/p95. Thêm cột **Memory** (`usage.memory`, F15 R47–R48): token chèn và token agent đọc (ước lượng, có nhãn "ước lượng"), token consolidator và Jev `memory.*` (chính xác), % trên tổng token tính budget.
- R8. Lọc Audit theo `decision_*` → mở được thẻ quyết định (F03 R11) kèm state đã gửi (đã che secret).
- R9. **Giữ và dọn dữ liệu** (chạy nền khi app rảnh, và nút "Dọn ngay" ở Settings › Chung, F12 R14b):
  - Transcript của session đã kết thúc > 7 ngày → nén gzip (vẫn xem và xuất được).
  - Tuỳ chọn (mặc định tắt; bật thì N mặc định 90): xoá thân transcript của session kết thúc > N ngày; giữ event, `agent_turns`, chuỗi audit.
  - File phiên SDK (F06 R17) của session đã kết thúc và không còn chạy tiếp được → xoá; chỉ xoá `sdkSessionId` do aidev ghi.
  - File đính kèm (F18 R19) của session kết thúc quá 30 ngày (đổi được) → xoá cùng file phiên SDK của session đó, vì có thể chứa bản sao ảnh. Giữ lại khi: session đã ghim; session còn chạy tiếp được; chat chưa lưu trữ. Chat đã lưu trữ thì tính ngày từ lúc lưu trữ.
  - Session đã ghim: không nén, không xoá.
  - Session `failed` còn chạy tiếp được (`resumable`, 02 §2.5): giữ nguyên transcript và file phiên SDK, không nén, không xoá, dù đã quá số ngày ở trên. Chỉ dọn sau khi session được chạy tiếp rồi kết thúc và không còn chạy tiếp được. *(Owner chốt 2026-12-24.)*
  - Xoá luôn có xem trước (số mục, dung lượng), xác nhận, và ghi event `data_cleanup`; không bao giờ xoá event.

## 5. Giao diện
Sơ đồ là bố cục Phase 3 (bộ lọc ở sidebar, R5).
```
┌ Audit ───────────────┬─────────────────────────────────────────────────────────────┐
│ Danh sách event      │ Audit                    [Xác minh chuỗi ✓ ok] [Xuất JSONL] │
│ Báo cáo usage        ├─────────────────────────────────────────────────────────────┤
│                      │ 08/12 10:21  user  policy_override  #42 Sửa lỗi ABC-123     │
│ Project  [tất cả▾]   │              lý do: "cần sửa workflow CI theo ticket 123"   │
│ Session  [▾]         │ 07/12 16:02  user  policy_override  #37 …                   │
│ Loại [policy_overr▾] │                                         [Tải thêm]          │
│ Actor    [▾]         │                                                             │
│ Từ 01/12  Đến 08/12  │                                                             │
└──────────────────────┴─────────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- Bảng `events`, `agent_turns`. Query `audit.list({filter, cursor, limit≤200})`, `usage.report({groupBy, range})`; command `audit.verify` (chạy nền, tiến độ qua subscribe, huỷ được), `audit.export({filter, path, includeTranscripts})` (02 §11).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 06, 07, 09, 10, 11, 15. Phase 2: AC 01–05, 08, 12, 13, 14. Phase 5: AC 17.

- AC-13-01: Sửa payload một event trong DB (bỏ trigger) và tính lại toàn chuỗi hash nhưng không có khoá HMAC → verify báo `broken`.
- AC-13-02: Xoá 5 event cuối → verify báo `truncated` (nhờ neo).
- AC-13-03: Xuất 100 000 event → bộ nhớ engine tăng < 50 MB trong khi xuất.
- AC-13-04: Lọc `policy_override` tháng này → đúng các lần override kèm lý do.
- AC-13-05: Báo cáo usage theo project khớp tổng `agent_turns`.
- AC-13-06: Không event nào có payload > 8 KB; transcript không nằm trong `events`.
- AC-13-07: State session và event tương ứng luôn cùng commit (test giả lập lỗi giữa chừng: cả hai cùng rollback — INV-03).
- AC-13-08: Mỗi bản ghi `decisions` có đúng một event `decision_made` hoặc `decision_escalated` tương ứng (INV-16); báo cáo usage Jev khớp tổng bảng `decisions`.
- AC-13-09: Máy không có `safeStorage` (giả lập) → không session nào chạy được (`session.create` trả `audit_unavailable`, `reason: 'no_safe_storage'`), UI báo lỗi khoá audit, không có tệp khoá ở dạng rõ trên đĩa.
- AC-13-10: Xoay khoá giữa 2 đoạn event → có event `key_rotated` (ký bằng khoá cũ, `proof` bằng khoá mới); verify `ok` qua cả hai khoá.
- AC-13-11: Khoá đang dùng không giải mã được → engine ngừng ghi event (`session.create` trả `audit_unavailable`, `reason: 'active_key_lost'`; `audit.list` vẫn chạy), không ghi đè tệp khoá; người dùng xác nhận "Tạo khoá mới" → có `key_reset`; verify `ok` kèm số event `macUnverified` đúng bằng số event của đoạn cũ; màn Audit hiện "Chuỗi khớp, chưa kiểm được hết chữ ký" với dấu ⚠, không có ✓. Khi chuỗi gãy (AC-13-01) hoặc bị cắt (AC-13-02) → màn Audit hiện "Số event khớp chuỗi tới chỗ đó", không có chữ "nguyên vẹn".
- AC-13-12: Verify 1 000 000 event chạy nền, có tiến độ, huỷ được giữa chừng; bộ nhớ engine tăng < 100 MB.
- AC-13-13: Tăng budget khi chat chạm trần (F04 R9) và khi resume với budget mới → mỗi lần một event `budget_changed` `actor=user` đúng `from` / `to`; xuất JSONL kèm transcript → có event `audit_exported` `includeTranscripts: true`.
- AC-13-14: Báo cáo usage có lượt Claude và Codex → cột chi phí của Codex hiện "—", tổng chi phí ghi "chưa gồm N lượt".
- AC-13-15: Chưa có event nào, xoay khoá → không báo lỗi; `key_rotated` là event đầu tiên (`hash_prev = 0…0`); verify `ok`.
- AC-13-16: Session chạy `check` trượt, sửa rồi chạy lại đạt, sau đó `policy` có vi phạm và được override → hai `check_result` (`failed`, `passed`) và một `policy_result` (`violations`) trước `policy_override`, `actor=check`; không event nào chứa output của lệnh hay chi tiết vi phạm.
- AC-13-17: Trên Ubuntu: có kho khoá → tạo khoá, đóng mở lại app vẫn dùng khoá đó. Không có kho khoá → như AC-13-09, và không nối được trạm tin; màn hình chỉ cách cài kho; cài xong mở lại app → chạy được session. Đang có khoá mà máy không còn kho khoá, hoặc kho đang khoá → `no_safe_storage`, giữ nguyên tệp khoá, không có nút "Tạo khoá mới"; kho dùng lại được thì chạy tiếp với khoá cũ. Kho dùng được nhưng khoá cũ không giải mã được → `active_key_lost` như AC-13-11.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Ký số bản xuất: để Phase 5 nếu có nhu cầu.
