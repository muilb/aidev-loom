# F13 — Audit và lịch sử
Trạng thái: draft   Phase: 2   Liên quan: 02 §10, INV-03, INV-11, INV-12, spike S7

## 1. Mục tiêu
Biết ai (người / agent / hệ thống) đã làm gì, khi nào, trong session nào; phát hiện được log bị sửa; xuất được để báo cáo.

## 2. Phạm vi
- Trong: màn Audit (lọc, phân trang), xác minh chuỗi, xuất JSONL, báo cáo usage.
- Ngoài: gửi log lên server, SIEM.

## 3. User story
- Là trưởng nhóm, tôi muốn xem tháng này các session đã override policy những lần nào và lý do.
- Là người dùng, tôi muốn biết mỗi project tốn bao nhiêu token tuần này.

## 4. Hành vi
- R1. Event miền được ghi (danh sách đóng, mở rộng qua ADR): `session_created`, `session_state`, `step_started`, `step_finished`, `agent_turn` (tổng hợp, không có text), `tool_blocked`, `check_result`, `policy_result`, `approval_requested`, `approval_decided`, `policy_override`, `budget_exceeded`, `workspace_created`, `pushed`, `pr_created`, `settings_changed`, `project_registered`, `workflow_saved`, `agent_fallback` `{role, from, to, reason}`, `loop_iteration` `{iteration, cause, fromStep, toStep, count, max}`, `finding_dismissed` `{findingId, reason}`, `finding_reopened`, `decision_made` `{decisionId, point, label, probability, threshold, source, model}`, `decision_escalated` `{decisionId, point, cause: uncertain|error|timeout|disabled|budget|shadow}`, `agent_rate_limited` `{provider, model, waitMs}`, `repo_lock_wait` `{projectId, waitedMs, holder}`, `base_conflict` `{aheadBy, files}`, `memory_proposed` `{count, hidden}`, `memory_proposal_decided` `{proposalId, decision, action}`, `memory_committed` `{sha, entryIds}`, `trust_required` `{projectId, added, changed, removed}`, `trust_granted` `{projectId, commandsHash}`, `chat_context_reset` `{reason}`, `chat_agent_changed` `{from, to}`, `agent_compacted` `{trigger, preTokens, postTokens, durationMs}`, `agent_handoff` `{fromSdkSession, reason}`, `data_cleanup` `{kind, items, bytes}`, `key_rotated` `{fromKeyId, toKeyId, proof}`, `key_reset` `{lostKeyId, toKeyId, reason}` (ADR-007).
- R2. Mỗi event: `actor` ∈ `user | agent:<role> | system | check`, `sessionId?`, payload nhỏ (≤ 8 KB; nội dung lớn nằm ở artifact/transcript, event chỉ giữ đường dẫn + hash). Lỗi từ dịch vụ ngoài (provider, Jev) chỉ ghi mã + thông điệp ngắn đã che secret, không lưu nguyên body response (F14 R8).
- R3. Chuỗi hash + HMAC (02 §10.2); "neo" hash đầu chuỗi ghi ra `logs/audit-anchors.log` mỗi 100 event và khi tắt app.
- R4. Xác minh: kiểm tra toàn chuỗi theo lô (không tải hết vào bộ nhớ) qua mọi khoá trong keyring, kiểm tra neo; kết quả `ok` (kèm số event `macUnverified` khi khoá cũ không còn giải mã được) / `broken at <id>` kèm lý do (`hash_mismatch`, `mac_mismatch`, `key_mismatch`, `rotation_invalid`, `unknown_key`) / `truncated after <id>`.
- R4b. Khoá audit (ADR-007):
  - `safeStorage` không khả dụng → không bao giờ lưu khoá rõ; engine không ghi event nên không chạy session; UI báo lỗi.
  - Khoá đang dùng không giải mã được (`active_key_lost`: blob hỏng, mất `Local State`, đổi user/máy) → không ghi đè tệp khoá; engine ngừng ghi event tới khi người dùng xác nhận "Tạo khoá mới"; sau đó ghi `key_reset` ký bằng khoá mới, đoạn cũ chỉ còn kiểm được hash.
  - Xoay khoá chỉ khi người dùng bấm "Xoay khoá audit" (Settings › Bảo mật); không xoay định kỳ ở v1.
  - File neo `logs/audit-anchors.log` chưa ký ở v1 (mức A: process cùng user lấy được khoá).
- R5. Màn Audit: lọc theo project, session, loại event, actor, khoảng thời gian; phân trang cursor (INV-11); bấm event mở session tại vị trí tương ứng.
- R6. Xuất JSONL theo bộ lọc, **ghi luồng** ra file người dùng chọn (không dựng cả chuỗi trong bộ nhớ — lỗi PoC); có tuỳ chọn kèm transcript (đã che secret).
- R7. Báo cáo usage: tổng token theo project / workflow / provider / ngày, từ `agent_turns` (truy vấn tổng hợp SQL, không quét event). Thêm phần **Jev** từ bảng `decisions`: số lần gọi, token vào, tỉ lệ `jev` / `human` / `default` / `memo` theo điểm quyết định, độ trễ p50/p95.
- R8. Lọc Audit theo `decision_*` → mở được thẻ quyết định (F03 R11) kèm state đã gửi (đã che secret).
- R9. **Giữ và dọn dữ liệu** (chạy nền khi app rảnh, và nút "Dọn ngay" ở Settings › Chung, F12 R14b):
  - Transcript của session đã kết thúc > 7 ngày → nén gzip (vẫn xem và xuất được).
  - Tuỳ chọn (mặc định tắt; bật thì N mặc định 90): xoá thân transcript của session kết thúc > N ngày; giữ event, `agent_turns`, chuỗi audit.
  - File phiên SDK (F06 R17) của session đã kết thúc và không còn chạy tiếp được → xoá; chỉ xoá `sdkSessionId` do aidev ghi.
  - Session đã ghim: không nén, không xoá.
  - Xoá luôn có xem trước (số mục, dung lượng), xác nhận, và ghi event `data_cleanup`; không bao giờ xoá event.

## 5. Giao diện
```
┌ Audit ─────────────────────────────────────────────────────────────┐
│ Project [tất cả▾] Loại [policy_override▾] Actor [▾] 01/12–08/12    │
│ [Xác minh chuỗi ✓ ok]  [Xuất JSONL]  [Báo cáo usage]               │
├────────────────────────────────────────────────────────────────────┤
│ 08/12 10:21  user  policy_override  #42 Sửa lỗi ABC-123            │
│              lý do: "cần sửa workflow CI theo ticket 123"          │
│ 07/12 16:02  user  policy_override  #37 …                          │
│                                         [Tải thêm]                 │
└────────────────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- Bảng `events`, `agent_turns`. Query `audit.list({filter, cursor, limit≤200})`, `usage.report({groupBy, range})`; command `audit.verify`, `audit.export({filter, path, includeTranscripts})`.

## 7. Tiêu chí chấp nhận
- AC-13-01: Sửa payload một event trong DB (bỏ trigger) và tính lại toàn chuỗi hash nhưng không có khoá HMAC → verify báo `broken`.
- AC-13-02: Xoá 5 event cuối → verify báo `truncated` (nhờ neo).
- AC-13-03: Xuất 100 000 event → bộ nhớ engine tăng < 50 MB trong khi xuất.
- AC-13-04: Lọc `policy_override` tháng này → đúng các lần override kèm lý do.
- AC-13-05: Báo cáo usage theo project khớp tổng `agent_turns`.
- AC-13-06: Không event nào có payload > 8 KB; transcript không nằm trong `events`.
- AC-13-07: State session và event tương ứng luôn cùng commit (test giả lập lỗi giữa chừng: cả hai cùng rollback — INV-03).
- AC-13-08: Mỗi bản ghi `decisions` có đúng một event `decision_made` hoặc `decision_escalated` tương ứng (INV-16); báo cáo usage Jev khớp tổng bảng `decisions`.

## 8. Câu hỏi mở
- Có cần ký số bản xuất (để nộp kiểm toán) không? Đề xuất: phase 5 nếu có nhu cầu.
