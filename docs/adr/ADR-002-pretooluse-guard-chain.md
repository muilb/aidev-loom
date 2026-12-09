# ADR-002 — Chuỗi kiểm tra `PreToolUse` cho mức A trên Windows
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
- Mức A (README §9) không cô lập process agent. Việc chặn *đọc* dựa vào hook `PreToolUse` do engine sở hữu.
  Chuỗi kiểm tra ở 02 §7.3: profile → danh sách nhạy cảm → `readScope` → guard của người dùng. Liên quan INV-13, INV-14.
  NFR: tổng thời gian guard mỗi tool call < 300 ms.
- Spike S2 (`docs/spikes/S2-pretooluse-windows.md`) dùng Agent SDK 0.3.337 (Claude Code 2.1.337, model haiku) trên Windows 10.
  Kết quả chạy thật:
  1. Hook callback chặn được cả 7 tool (Read/Glob/Grep/Write/Edit/Bash/PowerShell) khi dùng `dontAsk`. Lý do deny về tới agent. Agent không tìm cách lách.
  2. Hook chỉ thấy tham số `path` của Grep/Glob. Grep trên worktree **đọc được nội dung** `.env` và `*.pem` nằm trong đó, tức vi phạm INV-13.
     Thêm `permissions.deny: Read(**/.env*)`, `Read(**/*.pem)` thì Claude Code tự loại các file này khỏi lượt duyệt.
  3. Rule deny theo đường dẫn chặn tool file **trước** hook (hook không được gọi). Với Bash/PowerShell thì hook chạy trước, rule chạy sau.
     Rule `Read(...)` của Claude Code còn tự dò đối số đường dẫn của `cat`, `head` và `Get-Content`. Hook trả `allow` không thắng được rule deny.
  4. Hook trả `allow` tường minh **mở được** một tool không có trong `allowedTools` khi đang `dontAsk`. Hook trả `{}` thì không.
  5. Spawn một guard mỗi lần gọi tool: Node mất p50 ≈ 130 ms, PowerShell 5.1 mất 180–420 ms. Lúc máy bận, p95 vượt 300 ms. Chạy 3 guard tuần tự mất p50 0,4–2 s.
     Guard sống suốt session (persistent): p50 < 2 ms (p95 ≤ 66 ms khi CPU 100 %), nhưng tốn 0,15–0,9 s khởi động lần đầu.
  6. `sandbox` của SDK trên Windows: `failIfUnavailable: true` thì session không chạy được. `false` thì lệnh chạy không sandbox, đọc/ghi được ngoài thư mục dù đã đặt `denyRead`.
  7. Không phải đường dẫn nào cũng có ngay một dạng chuẩn để so: có tiền tố `\\?\`/`\\.\`, UNC loopback (`\\localhost\c$`), ADS, dấu chấm/khoảng trắng cuối tên (Win32 tự bỏ), drive-relative, tên thiết bị.
     `realpath.native` mới giải được tên 8.3; `realpath` thường thì không.

## Phương án
**P1 — Đúng 02 §7.3 hiện tại: chỉ hook, guard spawn mỗi lần gọi.**
- Ưu: một nguồn sự thật, nằm trong engine; event `tool_blocked` đồng nhất; độc lập với ngữ nghĩa rule của Claude Code.
- Nhược:
  - Không giữ được INV-13 cho Grep/Glob duyệt thư mục chứa `.env`/`*.pem` (bằng chứng 2).
  - Từ 2 guard trở lên thì vượt NFR 300 ms. Một guard cũng vượt khi máy bận (bằng chứng 5).

**P2 — Hook là lớp chính + lớp `permissions.deny` của Claude Code + guard persistent (chọn).**
- Hook chạy bước 0–3 trong process engine (< 3 ms), sau đó tới guard.
- Danh sách nhạy cảm cũng được sinh thành rule `Read(...)`/`Edit(...)` deny, truyền qua `settings` của SDK (lớp flag).
- Guard mặc định chạy persistent (JSON-lines), khởi động sẵn lúc mở session. Chế độ spawn vẫn giữ để tương thích, kèm cảnh báo chậm.
- Hook không bao giờ trả `allow`: qua hết chuỗi thì trả `{}`.
- Ưu:
  - Vá lỗ Grep/Glob.
  - Thêm một lớp best-effort cho Bash/PowerShell do Claude Code tự kiểm.
  - Đạt NFR với 3 guard.
  - Không nới `dontAsk`/`allowedTools`.
- Nhược: phụ thuộc ngữ nghĩa rule của Claude Code (phải ghim phiên bản và có test chạy thật); hai nơi áp danh sách nhạy cảm (sinh từ một nguồn); giao thức guard phức tạp hơn với người viết guard.

**P3 — Chỉ dùng cơ chế gốc của Claude Code (`permissions.deny` + `allowedTools: Read(<worktree>/**)` + `dontAsk`), bỏ hook.**
- Ưu: ít code; Claude Code tự chặn Read/Grep/Glob ngoài worktree (đã thử: bị deny).
- Nhược:
  - Không có guard của người dùng.
  - Không kiểm soát được cách so đường dẫn (8.3, junction, UNC, `\\?\`); tài liệu SDK ghi Claude Code "follows no link" ở thư mục làm việc.
  - Thông báo deny của `dontAsk` gợi ý agent "dùng tool khác".
  - Bash được phép cả gói thì lọt hết.
  - Lệnh deny theo rule cho tool file không có trong `permission_denials` và không qua hook, nên khó ghi event `tool_blocked`.
  - Chỉ dùng được cho Claude.

**P4 — Dựa vào `sandbox` của SDK.**
- Loại: trên Windows sandbox không chạy (bằng chứng 6). Đánh giá lại ở phase 5: type definitions của SDK có nhắc tới sandbox Windows chạy dưới user riêng, đang tắt bằng feature gate.

## Quyết định
Chọn **P2**. Thứ tự kiểm tra mỗi lần gọi tool (dừng ở deny đầu tiên):

| # | Lớp | Ở đâu | Áp cho |
|---|---|---|---|
| a | `tools` = profile (§7.1), `disallowedTools` cho phần còn lại, `permissionMode: 'dontAsk'`, `allowedTools` = profile | option SDK | tool ngoài profile biến mất khỏi ngữ cảnh |
| b | Rule deny theo đường dẫn, sinh từ danh sách nhạy cảm (`Read(//c/Users/<u>/.ssh/**)`, `Read(**/.env*)`…), truyền qua `settings` (không dùng `managedSettings`: lớp này bị bỏ khi máy có managed settings của IT) | Claude Code, **trước** hook với tool file | Read/Edit/Write; nội dung Grep/Glob khi duyệt; `cat`/`head`/`Get-Content` (best-effort) |
| c | Hook bước 0–3: parse input (lỗi → deny), profile, chuẩn hoá đường dẫn (`paths.ts`: theo chữ rồi `realpath.native` của tiền tố dài nhất còn tồn tại; không chuẩn hoá được → deny), danh sách nhạy cảm, `readScope` (ghi chỉ trong worktree). Grep/Glob: thư mục là tổ tiên của một mục nhạy cảm → deny. Bash/PowerShell: lexer best-effort | hook engine, in-process, p95 < 4 ms | mọi tool |
| d | Guard của người dùng, theo thứ tự khai báo. Mặc định persistent (JSON-lines), spawn là tuỳ chọn. Lỗi, timeout hoặc dòng sai → deny rồi khởi động lại (INV-14) | hook engine | tool khớp `match` |
| e | Qua hết → hook trả `{}`. Claude Code áp tiếp rule deny với Bash/PowerShell; hook `allow` không bao giờ được dùng | Claude Code | — |

Matcher của hook đặt `onFailure: 'block'` (callback lỗi → chặn tool) và `timeout` = tổng timeout của guard + biên.

## Hệ quả
- 02 §7.3 phải đổi: thêm lớp (b), giao thức persistent, chuẩn hoá đường dẫn mở rộng, quy tắc "hook không trả allow". F06 R2 phải ghi `settings` + rule deny.
  Đề xuất chi tiết ở `docs/spikes/S2-pretooluse-windows.md` §"Đề xuất đổi spec".
- Test INV-13 cho Grep/Glob duyệt thư mục chỉ chứng minh được khi chạy Claude Code thật (`AIDEV_REAL=1`), vì việc lọc do CLI làm. Nâng phiên bản SDK phải chạy lại bộ này.
- Event `tool_blocked` cho lệnh bị rule deny ở lớp (b): engine phải nhận ra từ `tool_result` lỗi ("denied by your permission settings"), không có từ hook.
- **Cái mất đi:**
  - Không còn một nơi duy nhất quyết định. Một phần việc chặn nằm trong Claude Code, có thể đổi giữa các phiên bản.
  - Lớp (b) chỉ có với Claude; Codex vẫn là `readScope: 'none'`.
  - Người viết guard phải viết vòng lặp JSON-lines có trạng thái (mất sự đơn giản của "một lần chạy một quyết định").
  - Mở session chậm thêm 0,15–0,9 s để khởi động guard.
- Bash/PowerShell vẫn là best-effort: viết script rồi chạy thì lọt. Hậu kiểm không thấy việc đọc. Giữ nguyên nhãn trên UI (README §9).
- Hook không thấy lệnh shell nhúng trong skill/slash command (event riêng `PreSkillShellCommand` của SDK). Phải đăng ký cùng chuỗi cho event đó hoặc tắt shell trong skill. Việc này nối sang S4.
