# F06 — Bước agent: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-06-01 | `steps/agent`: dựng message đầu (R1, chưa feedback / memory), gọi provider, map event, `output` của lượt (R7); giữ phần đầu prompt ổn định (R13) | AC-06-23 | M0 | A | done |
| T-06-02 | Transcript JSONL qua bộ che secret; `agent_turns` (4 loại token + `costUsd`, chống cộng đôi message trùng id); cache % cho thẻ lượt | AC-06-07, AC-06-08, AC-06-24, INV-12 | T-06-01 | A | done |
| T-06-03 | Lỗi: `transient` thử lại 2 lần, `auth` → `provider_auth` + gợi ý đăng nhập, `max_turns`, `rate_limited` (chờ, event `agent_rate_limited`) / `quota` | AC-06-05, AC-06-21, AC-06-22, AC-06-33 | T-06-01 | A | done |
| T-06-04 | `kernel/guard` Phase 1: profile → nhạy cảm → `readScope` (worktree = thư mục project với chat, R9b); event `tool_blocked` | AC-06-01, AC-06-13, AC-06-14, AC-06-19, INV-13 | T-06-01 | A | done |
| T-06-05 | Nén tự động trong bước: `compacted` → event `agent_compacted` (R16); file phiên SDK: `persistSession: false` cho bước read-only không `continue_session` (R17) | AC-06-26, AC-06-27 | T-06-02 | A | done |
| T-06-06 | Env sạch ở tầng step (allowlist 02 §5, kiểm `GH_TOKEN` không lọt) + registry nhận provider thứ ba chỉ bằng một dòng `register` | AC-06-06, AC-06-10 | T-06-01, T-04-16 | A | done |
| T-06-07 | Abort lượt: interrupt → close sau ~3 s (F06 R8), kill cây tiến trình, step `cancelled` ≤ 5 s | AC-04-04, NFR-05 | T-06-01 | A | done |
