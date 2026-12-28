# T-06-38 — nửa sau M1 với Claude thật trong app (Windows)

Ra Soat chạy ngày 2026-12-23 trên máy Windows 10 của Owner; Owner thao tác trong app (tạo session, duyệt plan, duyệt thay đổi).
Không commit transcript, log hay state thật.

## Cách chạy

- App: bản đóng gói (`pnpm pack:dir`) từ `int/p2-2a` @ `48d7cd85`. Bản dev (`node build/build.ts && electron .`) không chạy được
  lượt Claude nào (engine đã bundle không tìm thấy `claude.exe`), đã giao làn riêng sửa.
- Repo thử: một file `math.js` có `add`, `test.js` dùng `node:assert`, `.aidev/checks.yaml` có check `unit: node test.js`; clone của
  một remote bare trên máy (`main`). PATH của app có một `gh` giả (ghi lại lệnh gọi, `pr create` trả link giả).
- Workflow built-in `implement`, bật "Duyệt plan trước khi code". Yêu cầu: "Thêm hàm multiply(a, b) vào math.js (trả về a * b) và
  thêm assert cho multiply vào test.js."

## Kết quả

Session `completed` sau 6 phút 10 giây (trong đó chờ người duyệt thay đổi 4 phút 54 giây). Cả 9 bước đạt: plan → approve-plan →
code (0 lần chạy lại) → commit → test → approve → policy (tự chèn) → pr.

| Bước | Model | Thời gian | Input token | Cache đọc / ghi | Output token | Chi phí ước tính |
|---|---|---|---|---|---|---|
| plan (planner) | claude / opus | 27 s | 18 451 | 13 997 / 3 024 (76 %) | 1 591 | 0,059 USD |
| code (implementer) | claude / opus | 18 s | 70 646 | 53 938 / 14 253 (76 %) | 1 335 | 0,151 USD |
| Cộng | | | 89 097 | 67 935 / 17 277 | 2 926 | 0,210 USD |

- Mỗi bước agent một lượt (một vòng gọi trong `agent_turns`). Thanh trạng thái của session hiện "Token 30 882 / 2 000 000".
- Code đúng plan: `multiply` trong `math.js`, export, một `assert.strictEqual(multiply(2, 3), 6)`; check `unit` đạt lần đầu.
- Bước `pr`: nhánh `aidev/<user>/3-them-ham-multiply-…` được đẩy lên remote (`pushed`), event `pr_created` có `kind: local` vì remote
  không phải GitHub: không gọi `gh`, nên không có link PR. Đúng thiết kế; kiểm `gh pr create` thật cần repo có remote GitHub.

## Lỗi và chỗ chưa ổn gặp được

1. **Thẻ "Duyệt thay đổi" không tải được diff và kết quả kiểm tra**: hiện "Không tải được dữ liệu (unsupported)" hai lần; nút
   "Xem diff" và "Xem kiểm tra" bấm không có phản hồi. Engine chưa có handler `session.checks` (UI ghi chú: engine trước T-03-10 trả
   `unsupported`); cần xem thêm vì sao phần diff cũng báo `unsupported` dù `session.diff` có trong `service-views`.
2. **Agent không chạy được lệnh shell**: ở bước code, `PowerShell node test.js` và `Bash node test.js` đều bị chặn với lý do "chưa có
   bộ kiểm lệnh shell (fail-closed)". An toàn, nhưng agent không tự chạy test được; bước check của workflow vẫn chạy và đạt.
   Đã nối ở T-06-52 (#552); chưa chạy lại với Claude thật.
3. Khi `pr_created` là `local`, màn session không nói rõ nhánh đã được đẩy lên remote và không có PR: người dùng chờ link PR mà
   không thấy.
