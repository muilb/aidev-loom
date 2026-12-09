# F03 — Màn hình session: plan Phase 1 (bản nháp)

Phase 1 (đủ cho chat): R1 tối thiểu (tiêu đề, chip, thời gian chạy, Dừng), R4, R8, R9, R10.
AC Phase 1: AC-03-01, 03, 04, 06, 07, 08, 15 (một phần) ([ac-scope](../ac-scope.md#f03--màn-hình-session-phase-1-r1-tối-thiểu-r4-r8-r9-r10)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `kernel/views/session.ts` | `session.get`, `session.transcript({id, stepRunId?, cursor, limit ≤ 200})` đọc JSONL theo trang, `session.events({cursor})` |
| `engine-host` | topic `session:<id>`: tiến độ + dòng transcript mới, gộp ≤ 10 lần/s |
| `apps/ui/src/screens/sessions/session-view/` | header Phase 1, chip trạng thái (ký hiệu chung với cây), tab Hội thoại (markdown an toàn, tool call một dòng bung được, tool bị chặn), Dừng (xác nhận, "Đang dừng…"), đổi session chỉ đổi kênh subscribe |

Markdown: `react-markdown` **không** bật HTML thô, lọc URL chỉ `https:` / `http:` / `mailto:` (AC-03-08). Thêm dependency ở làn 0.

## 2. Test
- Engine: 10 000 event → trang đầu < 500 ms, không trả > 200 dòng transcript (AC-03-03, NFR-01).
- UI: `<script>`, `javascript:` hiển thị dạng text (AC-03-08); đổi A → B không lộ header của A (AC-03-04, test có độ trễ giả); nút theo trạng thái + `conflict` (AC-03-06).
- Realtime ≤ 1 s, không tải lại toàn bộ (AC-03-01).

## 3. Rủi ro
Transcript lớn: đọc JSONL theo offset (lưu offset dòng trong `agent_turns` hoặc file chỉ mục cạnh JSONL) để không quét cả file mỗi trang.
