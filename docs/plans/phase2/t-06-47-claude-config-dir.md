# T-06-47: Claude chạy với thư mục cấu hình riêng của aidev

> Code + test giả viết ở Duet (làn dX2, 2026-12-23). Phần kiểm trên máy Windows thật (mục 4) để phiên local "Ra Soat" làm.
> Không commit transcript, log, file đăng nhập hay đường dẫn cá nhân; chỉ ghi kết quả.

## 1. Đã làm

- `provider-claude` nhận `configDir`. Có `configDir` thì mọi lần mở CLI (lượt agent và `listModels`) chạy với:
  - `CLAUDE_CONFIG_DIR=<configDir>`: file phiên, `.claude.json`, `backups/` của aidev nằm ở đây, không lẫn với `~/.claude` của dev;
  - `CLAUDE_SECURESTORAGE_CONFIG_DIR=<thư mục đăng nhập của dev>`: `CLAUDE_CONFIG_DIR` của dev nếu dev có đặt, không thì `~/.claude`.
    CLI đọc (và làm mới) `.credentials.json` ở đây, nên đăng nhập dùng chung với Claude Code trong terminal;
  - `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (aidev có memory riêng, F15; S1: không tắt thì `persistSession: false` vẫn tạo `memory/`).
  - Ba biến này luôn do adapter đặt: khoá trùng tên khác hoa thường trong `envAllow` của project bị bỏ.
  - Thư mục cấu hình được tạo trước khi mở CLI.
- `engine-host` `createProviders({ aidevHome })` truyền `configDir = <AIDEV_HOME>/claude` (bản Electron, headless, `aidev-cli`).
  Không truyền `aidevHome` (test cũ) thì như trước: không đặt biến nào.
- `providers.status` / `authStatus()`: khoá env có mặt → `ok` (`env-key`); không thì có `.credentials.json` trong thư mục đăng nhập của
  dev → `ok` (`cli-login`); không thì `missing` với `detail` = đường dẫn thư mục đã tìm (nguyên văn, không câu chữ cứng).
  File `.credentials.json` chỉ nằm trong `<AIDEV_HOME>/claude` (ai đó đăng nhập bằng `CLAUDE_CONFIG_DIR` trỏ thẳng vào đó)
  **không** tính là đã đăng nhập, vì CLI của aidev không đọc file đó.
- Câu hướng dẫn đăng nhập ở Settings › Agent (VI, JA) nói rõ đăng nhập dùng chung, lịch sử phiên của aidev nằm riêng.
- Test giả: `provider-claude/test/contract.test.ts` (2 ca T-06-47), `engine-host/test/providers.test.ts` (1 ca).
- Test thật (chỉ chạy khi `AIDEV_REAL=1`): `provider-claude/test/real.test.ts`, ca `T-06-47 thật`.

## 2. Đã thử với CLI thật trên Linux (không gọi model)

Claude Code CLI 2.1.337 (gói `@anthropic-ai/claude-agent-sdk-linux-x64` 0.3.337), `claude auth status --json`, `HOME` tạm, một file
`.credentials.json` giả trong `<HOME>/.claude`, env sạch (không khoá):

| Env | `loggedIn` | `configDirectory` |
|---|---|---|
| (mặc định) | true | `<HOME>/.claude` |
| `CLAUDE_CONFIG_DIR=<tạm>/aidev/claude` | **false** | `<tạm>/aidev/claude` |
| như trên + `CLAUDE_SECURESTORAGE_CONFIG_DIR=<HOME>/.claude` | **true** | `<tạm>/aidev/claude` |
| như trên nhưng `CLAUDE_SECURESTORAGE_CONFIG_DIR` trỏ thư mục khác | false | `<tạm>/aidev/claude` |

Nghĩa là: chỉ đổi `CLAUDE_CONFIG_DIR` thì CLI **không** thấy đăng nhập cũ; thêm `CLAUDE_SECURESTORAGE_CONFIG_DIR` trỏ về thư mục
đăng nhập của dev thì thấy. CLI tạo `.claude.json` và `backups/` trong thư mục mới, không ghi gì vào `<HOME>/.claude`.
Chưa thử: gọi model thật, Windows, đăng nhập mới khi chưa có đăng nhập nào.

## 3. Hướng dẫn cho người dùng (bản nháp)

- aidev dùng chung đăng nhập với Claude Code trên máy. Đã đăng nhập Claude Code trong terminal (lệnh `claude`) thì không cần làm gì thêm.
- Chưa đăng nhập: mở terminal, chạy `claude`, làm theo hướng dẫn đăng nhập, rồi mở lại Settings › Agent. Hoặc đặt biến môi trường
  `ANTHROPIC_API_KEY` (khoá API, tính tiền theo lượt dùng) hay `CLAUDE_CODE_OAUTH_TOKEN` (token tạo bằng `claude setup-token`)
  trước khi mở aidev.
- Đặt `CLAUDE_CONFIG_DIR` cho Claude Code của mình thì aidev đọc đăng nhập ở thư mục đó.
- Lịch sử phiên mà aidev tạo nằm trong `<thư mục dữ liệu aidev>\claude`, không hiện trong `claude --resume` của bạn và không làm đầy
  `~/.claude`. Xoá dữ liệu aidev không đụng lịch sử Claude Code của bạn.
- Đăng xuất Claude Code trong terminal (`claude auth logout`) cũng làm aidev mất đăng nhập, vì hai bên dùng chung.

## 4. Việc Ra Soat cần kiểm trên máy Windows của Owner

Chạy ở nhánh của PR này (hoặc `int/p2-2a` sau khi merge). Mỗi mục ghi đạt / không đạt vào mục 5.

1. **Test thật**:
   `cd packages/providers/provider-claude` rồi `AIDEV_REAL=1 npx vitest run test/real.test.ts -t "T-06-47" --pool=threads --maxWorkers=1 --reporter=verbose`.
   Ca này kiểm: `authStatus` = `ok` với thư mục riêng; lượt chạy được (đăng nhập được nhận); file phiên chỉ nằm trong thư mục tạm, không có
   trong `%USERPROFILE%\.claude\projects`; resume trong thư mục riêng nhớ phiên cũ; không có thư mục `memory\`.
2. **App thật (bản dev hoặc đóng gói)**: mở Settings › Agent, Claude phải "Đã đăng nhập". Chạy một chat ngắn với Claude. Sau đó:
   có file phiên trong `<AIDEV_HOME>\claude\projects\…`; `%USERPROFILE%\.claude\projects` không có phiên mới của aidev
   (so thời gian sửa file trước / sau).
3. **Đăng nhập Windows lưu ở đâu**: xác nhận `%USERPROFILE%\.claude\.credentials.json` tồn tại khi đã đăng nhập (trên Windows Claude Code
   lưu file, không dùng Credential Manager). Nếu máy lưu chỗ khác, `providers.status` sẽ báo sai "Chưa đăng nhập": ghi lại để sửa
   `claudeAuthStatus`.
4. **Chưa đăng nhập** (tuỳ chọn, chỉ khi Owner đồng ý tạm đăng xuất): đổi tên tạm `.credentials.json` → Settings › Agent báo
   "Chưa đăng nhập" và `providers.status` có `detail` là thư mục đã tìm; đổi tên lại → "Đã đăng nhập" sau khi mở lại màn hình.
   Không đăng xuất thật nếu Owner không muốn đăng nhập lại.
5. **Lệnh `claude` có trên máy không**: hướng dẫn ở Settings › Agent bảo chạy `claude` trong terminal. Ghi lại máy Owner có lệnh này
   (Claude Code cài riêng) hay không. Nếu người dùng chỉ có aidev (không cài Claude Code), cần một cách đăng nhập khác (ví dụ gọi
   `claude.exe` đóng gói kèm aidev với hai biến ở mục 1): ghi thành câu hỏi cho Owner, không tự làm.
6. **Token hết hạn**: nếu dễ quan sát, xem sau một lượt chạy của aidev, Claude Code trong terminal vẫn đăng nhập bình thường
   (hai bên dùng chung file đăng nhập, CLI của aidev có thể làm mới token và ghi lại file đó).

Xong mục 1–3 (và 5) thì chuyển dòng T-06-47 trong `tasks.md` sang `done`; sau đó làm phần Claude của T-06-43
(đo và xoá file phiên trong `<AIDEV_HOME>\claude`).

## 5. Kết quả trên Windows

Ra Soat kiểm ngày 2026-12-23 trên máy Windows 10 của Owner, cây int/p2-2a + #494 + #498 (`11a21bce`). Không commit khoá, state hay log thật.

| Mục | Kết quả |
|---|---|
| 1. Test thật | Đạt: `T-06-47 thật` 1 passed (11,7 s). |
| 2. App thật | Đạt với bản đóng gói (`pack:dir`): Settings › Agent hiện Claude "Đã đăng nhập"; chat ngắn với Claude trả lời được. File phiên mới nằm trong `<AIDEV_HOME>\claude\projects\<repo>\<id>.jsonl`; `%USERPROFILE%\.claude\projects` không có thư mục mới, không có file của phiên đó, thư mục cùng repo không có file nào đổi sau lúc mở app; không có thư mục `memory\`. Đổi model trong chat (sonnet → haiku) cũng ghi vào cùng thư mục riêng. |
| 3. Nơi lưu đăng nhập | Đạt: có `%USERPROFILE%\.claude\.credentials.json` (chỉ kiểm có file, không đọc). |
| 4. Chưa đăng nhập | Bỏ qua (cần tạm đăng xuất). |
| 5. Lệnh `claude` | Máy Owner có (Claude Code 2.1.332). Câu hỏi cho Owner còn mở: máy chỉ cài aidev, không cài Claude Code, thì đăng nhập Claude thế nào. |
| 6. Token hết hạn | Bỏ qua (tuỳ chọn). |

Ghi chú: bản dev (`node build/build.ts && electron .`) không chạy được lượt Claude nào: engine đã bundle (`out/engine.mjs`) không resolve được `@aidev/provider-claude` nên `claudeExecutable` trả `undefined`, SDK báo "Native CLI binary for win32-x64 not found". Lỗi có từ trước, không do PR này; bản đóng gói chạy đúng. Cần task riêng.
