# Spike S1 — Claude Agent SDK + Codex SDK trong `utilityProcess` ở bản Electron đóng gói (Windows)

Ngày: 2026-12-09 · Code: `spikes/s1-electron-packaging/` (đã xoá sau khi chuyển sang `apps/desktop` (T-16-01); bản cuối ở commit `1f8302d`) · ADR: `docs/adr/ADR-001-electron-packaging-sdk.md`

## Câu hỏi
01 §9 S1:
- Agent SDK (Claude) và Codex SDK có chạy được trong Electron `utilityProcess` ở bản **đóng gói** trên Windows không, với binary CLI trong asar-unpacked?
- Cấu hình đóng gói nào?
- SDK có cần Git Bash hoặc một Node riêng ngoài Electron không?

Mở rộng theo F06 §4.3 (Owner duyệt 2026-12-09), xem mục "Đo F06 §4.3":
- cache;
- lượt và dừng;
- nén;
- file phiên.

## Phiên bản (ghim chính xác)
| | Phiên bản |
|---|---|
| Electron | 45.6.1 (`utilityProcess` chạy Node 24.23.0) |
| electron-builder | 26.18.0 (NSIS x64) |
| esbuild | 0.28.2 |
| `@anthropic-ai/claude-agent-sdk` | 0.3.337, kèm `claude-agent-sdk-win32-x64` 0.3.337, tức Claude Code **2.1.337** native |
| `@openai/codex-sdk` | 0.174.0, kèm `@openai/codex` 0.174.0-win32-x64 (`codex-cli 0.174.0`) |

## Đã làm
- App tối thiểu: cửa sổ trống, không làm màn hình. Hardening theo 01 §6.4:
  - `contextIsolation`, `sandbox`, `nodeIntegration: false`, `app.enableSandbox()`;
  - CSP chặt trong `index.html`;
  - chặn `window.open`, điều hướng, `webview`;
  - một preload với 2 hàm (`ping`, `status`), kiểm `senderFrame`.
- Main:
  - `utilityProcess.fork(out/engine.mjs)`;
  - tạo `MessageChannelMain`, gửi `port2` kèm `init` (mode, `isPackaged`, `resourcesPath`, `appPath`);
  - ghi log JSON ra stdout và ra file.
- Engine (bundle esbuild, ESM, 1,45 MB):
  - tự tìm binary;
  - chạy `--version` của hai CLI;
  - với `--real`: 1 lượt Claude (`haiku`, `tools: []`, `settingSources: []`, `persistSession: false`) và 1 lượt Codex (`gpt-6-luna`, `read-only`, effort `low`). Prompt: "Reply with exactly one word: pong".
- Đóng gói: `build.ts --vendor` chép binary vào `out/vendor/` (hard link, rồi electron-builder sao chép), sau đó `electron-builder --win nsis|--dir --x64`.

## Cấu hình đóng gói (mẫu: `spikes/s1-electron-packaging/electron-builder.yml`)
- **Bundle toàn bộ JS bằng esbuild**, không đóng `node_modules`:
  - SDK để ở `devDependencies`, electron-builder báo "no node modules found";
  - `main.cjs` và `preload.cjs` là CJS (preload sandbox không nạp được ESM);
  - `engine.mjs` là **ESM**, bắt buộc: `@openai/codex-sdk` gọi `createRequire(import.meta.url)` ở top-level, bundle CJS sẽ hỏng.
- `files: [out/**, package.json]`, `asar: true`, `asarUnpack: [out/vendor/**]`, `npmRebuild: false`.
- `out/vendor/` (≈ 803 MB):
  - `claude/claude.exe`;
  - `codex/x86_64-pc-windows-msvc/{bin/codex.exe, bin/codex-code-mode-host.exe, codex-path/rg.exe, codex-resources/*.exe, codex-package.json}`;
  - **bỏ `codex-resources/voice`** (DLL GStreamer, aidev không dùng).
- `electronFuses`:
  - `runAsNode: false`;
  - `enableNodeOptionsEnvironmentVariable: false`;
  - `enableNodeCliInspectArguments: false` (bản E2E bật lại, xem ADR-008);
  - `enableEmbeddedAsarIntegrityValidation: true`;
  - `onlyLoadAppFromAsar: true`;
  - `enableCookieEncryption: true`.
  Bản packaged với các fuse này vẫn chạy cả hai SDK.

### Đường dẫn binary: dev và packaged
SDK **không tự tìm được binary khi đã bundle**:
- `import.meta.url` trỏ vào `engine.mjs`;
- Claude SDK resolve `@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`, Codex SDK resolve `@openai/codex` rồi tới gói nền tảng, đều qua `createRequire(import.meta.url)`.

Vì vậy engine **luôn** truyền đường dẫn (`src/binaries.ts`):

| | Claude | Codex |
|---|---|---|
| Packaged | `<resourcesPath>/app.asar.unpacked/out/vendor/claude/claude.exe` → `pathToClaudeCodeExecutable` | `…/vendor/codex/x86_64-pc-windows-msvc/bin/codex.exe` → `codexPathOverride` |
| Dev (`electron .`) | `createRequire(<pkg>/package.json).resolve('@anthropic-ai/claude-agent-sdk')`, rồi resolve `…-win32-x64/claude.exe` từ đó | `realpath(node_modules/@openai/codex-sdk)` → `@openai/codex/package.json` → `@openai/codex-win32-x64/package.json` → `vendor/<triple>` (`codex-sdk` chỉ có exports `import`, không `require.resolve` được) |

**Bẫy Codex:**
- Khi có `codexPathOverride`, SDK **không** thêm `codex-path/` (chứa `rg.exe`) vào PATH.
- Engine phải tự thêm qua `env`. Lưu ý: `env` của Codex SDK **thay** toàn bộ `process.env`.

### Git Bash / Node riêng
- **Không cần Node riêng, không cần `ELECTRON_RUN_AS_NODE`.**
  - Claude SDK 0.3.x spawn trực tiếp binary native (`claude.exe`, Bun-compiled). SDK chỉ dùng `node`/`bun` khi đường dẫn kết thúc `.js/.mjs/...`.
  - Codex cũng là exe native.
  - Đã chạy được với fuse `runAsNode: false`.
- **Git Bash:**
  - Với PATH không có Git và không đặt `CLAUDE_CODE_GIT_BASH_PATH`, Claude Code 2.1.337 vẫn khởi động. Danh sách tool có cả `Bash` và `PowerShell`, và tool `Bash` chạy được `echo`: Claude Code tự tìm Git for Windows ở chỗ cài chuẩn.
  - Chưa thử được máy **không cài Git**. aidev bắt buộc có git (adapter git), nên đề xuất engine truyền `CLAUDE_CODE_GIT_BASH_PATH` lấy từ git mà `adapters/git` tìm được, cho tất định.

## Số đo
| Hạng mục | Kết quả |
|---|---|
| Kích thước bản cài NSIS x64 | **311,9 MiB** (327 079 617 B), nén LZMA mặc định của electron-builder |
| `win-unpacked` | 1 161,8 MB = Electron ≈ 357,6 MB + `claude.exe` 363,4 MB + Codex 439,4 MB (`codex.exe` 360,3 MB, `codex-code-mode-host.exe` 64,8 MB) + `app.asar` 1,4 MB |
| Thời gian build `pack:dir` | 35 s (có cache); 1 phút 47 s lần đầu (tải Electron zip) |
| Thời gian build `pack:nsis` | 13 phút 27 s (807 s, gần hết là nén 7z ≈ 1,16 GB; máy đang chạy song song các agent khác) |
| Thời gian bundle esbuild | 0,3 – 3,4 s |
| Khởi động `utilityProcess` (`fork` → `ready` qua MessagePort), packaged | 449 – 914 ms (lần đầu chậm nhất); dev 180 – 700 ms |
| `app ready` → `ready-to-show` cửa sổ, packaged | ≈ 1,35 s |
| `claude.exe --version` / `codex.exe --version` trong engine | 90 – 430 ms (nóng) |
| Lần chạy đầu sau khi build (cold) | tổng 17 s so với 3,3 s khi nóng. Thời gian mất **trước** khi main chạy, nghi Windows Defender quét exe lớn |
| 1 lượt Claude (`haiku` → `claude-haiku-5-5`), packaged | 5,45 s, `pong`, ≈ $0,00018 |
| 1 lượt Codex (`gpt-6-luna`), packaged | 21,6 s, `pong`, in = 10 176 / out = 5 token |

Xác thực:
- Claude dùng phiên đăng nhập Claude Code sẵn có.
- Codex dùng cấu hình xác thực sẵn có trong `~/.codex` (không đọc nội dung). Phần Codex **không** phải chờ đăng nhập.

## Kết luận
- **Chạy được.** Cả hai SDK chạy trong `utilityProcess` ở bản đóng gói NSIS/`--dir`, với binary nằm trong `app.asar.unpacked`.
- Cấu hình: esbuild bundle (engine ESM), vendor binary + `asarUnpack`, truyền `pathToClaudeCodeExecutable` / `codexPathOverride` (+ PATH `codex-path`), fuse `runAsNode` tắt.
- Rủi ro lớn nhất là **kích thước**: hai CLI native ≈ 803 MB chưa nén, vượt xa ước lượng "~150 MB" ở 01 §8.1.

## Việc còn mở
- **Ký mã:** `claude.exe` (Anthropic, PBC) và `codex.exe` (OpenAI OpCo, LLC) đã có chữ ký Authenticode hợp lệ. Khi aidev có chứng chỉ, phải loại `out/vendor/**` khỏi bước ký của electron-builder (custom `win.signtoolOptions.sign` bỏ qua vendor) để không ký đè.
- **Kích thước:** cân nhắc tải CLI khi cài provider (lần đầu bật Claude/Codex) thay vì đóng sẵn. Cần ADR riêng nếu chọn: tải binary là chuỗi cung ứng, phải kiểm chữ ký hoặc hash.
- `codex-code-mode-host.exe` (64,8 MB): chưa rõ có bỏ được không.
- Chưa **cài thử** bản NSIS trên máy này (tránh thay đổi máy dev). Mọi lần chạy dùng `release/win-unpacked`, cùng nội dung với bản cài. Cần cài, gỡ thử trên VM sạch. Đang chờ: VM sạch.
- Thử máy sạch không cài Git (Claude Code fallback PowerShell?). Đang chờ: máy/VM sạch.
- Phase 1: chuyển cấu hình sang `apps/desktop`. Dev resolve binary qua `provider-claude` / `provider-codex` thay vì package app (cùng cách `createRequire`). `index.html` chuyển sang custom protocol, rồi tắt fuse `grantFileProtocolExtraPrivileges`.

## Đo F06 §4.3 (Claude Agent SDK, Node thuần)
Script: `spikes/s1-electron-packaging/f06/*.ts`, chạy bằng `pnpm --filter @aidev/spike-s1 run f06:{cache,turns,compact,sessions}` (không thuộc `pnpm test`).
Model `haiku` → `claude-haiku-5-5`. `modelUsage.contextWindow` = 1 000 000. Tổng chi phí mọi lần đo < $0,25.

### 1. Cache (R13, R14, AC-06-23/24)
- Bước mẫu: 4 vòng (3 lần `Read` + trả lời).
- Tool cố định `['Read','Glob','Grep']`.
- Append theo vai trò chứa nonce, để bước 1 phải ghi cache.
- Bước 2 chạy ở **thư mục khác**, memory khác.

| Lần chạy | Lần gọi API đầu: input / cache_read / cache_creation | Tỉ lệ cache cả bước (R14) | `total_cost_usd` |
|---|---|---|---|
| (a) bước 1 | 2 / 3 233 / 3 548 | 0,803 | 0,00201 |
| (a) bước 2, worktree khác | 2 / **4 830** / **1 955** | **0,826** | **0,00164** |
| (b) bước 1 | 2 / 3 233 / 3 750 | 0,802 | 0,00206 |
| (b) bước 2, worktree khác | 2 / 3 233 / 3 748 | 0,801 | 0,00216 |

(a) = preset + `append` cố định + `excludeDynamicSections: true`, memory ở message đầu. (b) = memory trong `append`, không `excludeDynamicSections`.

- **(a) đúng như R13:**
  - lần gọi đầu của bước 2 đọc lại cả phần system prompt của bước 1 (+1 597 token đọc cache, −1 793 token ghi);
  - chi phí bước 2 thấp hơn (b) **24 %**.
- **(b):** chỉ hit 3 233 token tiền tố chung toàn cục (tools + phần tĩnh của preset); phần memory làm vỡ cache system.
- Trong một bước nhiều vòng, cache do SDK tự dùng: từ vòng 2 trở đi `cache_read` tăng dần (6 781 → 10 793), tỉ lệ ≈ 0,80.
- `result.usage` và `modelUsage[model]` có `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `cacheCreationEphemeral5mInputTokens`, `cacheCreationEphemeral1hInputTokens`, `thinkingTokens`, `costUSD`, `contextWindow`, `maxOutputTokens`.
- **Cache ghi là loại 1 giờ** (`cacheCreationEphemeral1hInputTokens` = toàn bộ). Giá ghi 1 h cao hơn 5 phút; R14 chỉ đo nên không ảnh hưởng.
- `systemPrompt` có thêm `snapshot` (mặc định `true`): ghi system prompt một lần cho cả phiên. Nên để mặc định.

### 2. Lượt và dừng (R12, AC-06-22)
- **`maxTurns: 3`** cho việc cần 6 vòng:
  - có 3 lần gọi API, rồi `result.subtype = 'error_max_turns'`;
  - **`num_turns` = 4** (không phải 3);
  - **sau message `result`, iterator còn ném lỗi** `Claude Code returned an error result: Reached maximum number of turns (3)`.
  - Adapter phải: lấy `subtype` từ message `result`, coi lỗi ném ra ngay sau đó là cùng một sự kiện, và đếm `agent_turns` theo số message assistant (lần gọi API), không theo `num_turns`.
- **`taskBudget: { total: 20000 }` (alpha):**
  - chấp nhận với `haiku` (`claude-haiku-5-5`) và `sonnet`, không lỗi, bước hoàn thành bình thường;
  - lần gọi đầu có `input_tokens` = 24 thay vì 2 (thông báo ngân sách được chèn vào);
  - chưa đo được model có tự điều tiết theo ngân sách không. Dùng được, kernel vẫn ép budget cứng.
- **Dừng giữa lúc đang stream** (đo 4 lần mỗi cách, tính từ lúc gọi tới khi iterator kết thúc):

| Cách | Thời gian | Kết quả |
|---|---|---|
| `interrupt()` | **0,92 – 1,20 s** | `result` `error_during_execution`, rồi iterator ném lỗi |
| `close()` | **2,00 – 2,01 s** | iterator kết thúc, không có `result` |
| `abortController.abort()` | **7,04 – 7,19 s** (> 5 s) | ném `AbortError: Operation aborted`, không có `result` |

### 3. Nén (R15, R16, AC-06-25/26)
- **`compact_boundary`** (`type: 'system'`, `subtype: 'compact_boundary'`) có `compact_metadata`:
  - `trigger` (`manual` | `auto`), `pre_tokens`, `post_tokens`, `cumulative_dropped_tokens`, `duration_ms`;
  - với `auto` có thêm `preserved_segment {head_uuid, anchor_uuid, tail_uuid}` và `preserved_messages {anchor_uuid, uuids, all_uuids}`.
  - Ví dụ manual: `pre_tokens` 939 → `post_tokens` 1 562 (phiên quá ngắn, tóm tắt dài hơn). Ví dụ auto: 64 035 → 1 619, 4,6 s.
- **Khi nào nén tự động:** trước lượt kế tiếp, khi context vượt ngưỡng.
  - Ngưỡng ép được bằng env `CLAUDE_CODE_AUTO_COMPACT_WINDOW` / `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (đã dùng để thử rẻ), hoặc tắt bằng `DISABLE_AUTO_COMPACT`.
  - `getContextUsage()` có dòng `autocompact_buffer` 33 000 token.
- **Hook `PreCompact`:**
  - nhận `{hook_event_name: 'PreCompact', trigger, custom_instructions}`; `custom_instructions` là phần chữ sau `/compact …`, `null` khi auto;
  - **truyền được chỉ dẫn giữ nội dung** bằng cách trả `{ systemMessage: '<chỉ dẫn>' }` từ callback: token yêu cầu giữ có trong bản tóm tắt (transcript) và model nhắc lại được sau nén, ở cả manual và auto;
  - trả `hookSpecificOutput.additionalContext` thì **không** có tác dụng;
  - cơ chế `systemMessage` → chỉ dẫn nén **chưa có trong tài liệu SDK**, nên cần test hợp đồng khi nâng SDK;
  - với `auto`, hook được gọi **3 lần** cho một lần nén (các lần thử / tính trước), nên adapter phải idempotent.
- **`getContextUsage({detail:'summary'})`** trả:
  - `totalTokens`, `maxTokens`, `rawMaxTokens`, `percentage` (số nguyên), `model`;
  - `categories[] {id, name, tokens, kind: used|free|buffer|deferred}`; id gồm `system_prompt`, `system_tools`, `mcp_tools`, `messages`, `autocompact_buffer`, `free_space`, …;
  - `gridRows`, `memoryFiles`, `mcpTools`.
  - **`maxTokens` không ổn định trong cùng phiên:** 1 000 000 ở lần gọi đầu, 400 000 ở các lần sau (`claude-haiku-5-5`). Bị ép bằng env thì 100 000. Vì vậy `percentage` không phải thước đo ổn định cho ngưỡng 50 % của R15.

### 4. File phiên (R17, AC-06-27)
- **`persistSession: true`:**
  - ghi `<CLAUDE_CONFIG_DIR | ~/.claude>/projects/<cwd mã hoá: mọi ký tự không phải chữ/số → '->/<sessionId>.jsonl`;
  - `listSessions({dir})` liệt kê được.
- **`persistSession: false`:**
  - không có file `.jsonl`;
  - nhưng **Claude Code vẫn tạo thư mục `projects/<cwd>/memory/`** (auto-memory). Thấy ở cả hai trường hợp: preset `claude_code` với `persistSession: false`, và phiên không đặt `systemPrompt` (bài đo nén). Thư mục này còn lại cả sau `deleteSession`;
  - đặt `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` thì không tạo gì (đã kiểm).
- **Xoá an toàn:**
  - `deleteSession(sessionId, { dir: cwd })` xoá đúng `<id>.jsonl` (+ thư mục subagent `<id>/`);
  - phiên khác trong cùng thư mục còn nguyên (đã kiểm với 2 phiên);
  - thư mục project và `memory/` vẫn còn.
- **Bẫy Windows 8.3:**
  - nếu `cwd` là đường dẫn ngắn (`C:\Users\ABC~1.XYZ\…`), Claude Code ghi phiên vào thư mục mã hoá theo tên ngắn;
  - nhưng `getSessionMessages` / `deleteSession({dir})` tìm theo tên dài và báo "Session … not found";
  - phải chuẩn hoá `cwd` bằng `realpath.native` trước khi gọi SDK (liên quan S6).
- **`sessionStore` (alpha):**
  - SessionStore file-based tự viết, ghi `<AIDEV_HOME>/claude-sessions/<projectKey>/<id>.jsonl`, chạy được: `append` 4 lần cho 1 lượt;
  - **resume chỉ từ store** chạy được, kể cả sau khi đã xoá bản cục bộ (`load` 1 lần, đúng `sessionId`, nhớ codeword);
  - `deleteSession(id, {dir, sessionStore})` gọi `store.delete`;
  - nhưng **SDK vẫn ghi bản cục bộ vào `CLAUDE_CONFIG_DIR`**, và **không dùng được với `persistSession: false`**. Lỗi trả về gợi ý đặt `CLAUDE_CONFIG_DIR`.
- **`CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude` + `CLAUDE_SECURESTORAGE_CONFIG_DIR=~/.claude`:**
  - xác thực vẫn chạy;
  - file phiên **chỉ** nằm trong `<AIDEV_HOME>/claude/projects/…`, không có gì trong `~/.claude/projects`.
  - Đây là cách đơn giản nhất để không bao giờ đụng lịch sử Claude Code của dev.
  - Biến `CLAUDE_SECURESTORAGE_CONFIG_DIR` thấy trong mã SDK nhưng chưa có trong tài liệu: rủi ro đổi tên khi nâng SDK, cần test hợp đồng.

## Đề xuất đổi spec
| Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|
| 01-architecture | §8.1 (bảng: "Bản cài (~150 MB)"), README §7 (rủi ro đóng gói) | Sửa ước lượng kích thước bản cài thành con số đo được. Thêm rủi ro "kích thước do hai CLI native"; hướng giảm (tải CLI khi bật provider) cần ADR riêng. | Bản cài NSIS **311,9 MiB**; `win-unpacked` 1 161,8 MB, trong đó `claude.exe` 363,4 MB + Codex 439,4 MB. |
| 01-architecture | §6.4 Electron hardening | Thêm Electron fuses cho bản phát hành: `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on. Ngoại lệ fuse inspect cho bản E2E (ADR-008). | Bản packaged với các fuse trên chạy đủ hai SDK (không cần `ELECTRON_RUN_AS_NODE`), xem mục "Git Bash / Node riêng". |
| F06-agent-step | §4.3 R12 (dừng qua `abortController` / `interrupt()` / `close()`) | Quy định thứ tự dừng: `interrupt()` trước; nếu chưa kết thúc sau ~3 s thì `close()`. Không dùng `abortController` làm đường chính khi cần dừng ≤ 5 s. | Đo 4 lần: `interrupt` 0,92 – 1,20 s; `close` 2,00 s; `abort` 7,04 – 7,19 s. |
| F06-agent-step | §4.3 R12 (`max_turns`), AC-06-22 | Ghi rõ: số vòng trong `agent_turns` đếm theo lần gọi API (message assistant), không theo `num_turns` của SDK. Khi `error_max_turns`, iterator ném lỗi ngay sau message `result`, nên adapter phải coi đó là cùng một kết quả `failed: max_turns`. | `maxTurns: 3` → 3 lần gọi API, `num_turns` = 4, `subtype` `error_max_turns`, rồi lỗi "Reached maximum number of turns (3)". |
| F06-agent-step | §4.3 R15 (`continue_session` khi `getContextUsage()` ≤ 50 %), AC-06-25 | Không dùng `percentage` / `maxTokens` của `getContextUsage()` làm mẫu số. Tính `totalTokens / cửa sổ của model` (cửa sổ lấy từ `modelUsage[model].contextWindow` hoặc cấu hình provider), hoặc đặt ngưỡng bằng token. | Cùng một phiên `claude-haiku-5-5`: `maxTokens` = 1 000 000 ở lần gọi đầu, 400 000 ở các lần sau, `percentage` 0 → 1. `modelUsage.contextWindow` = 1 000 000. |
| F06-agent-step | §4.3 R16 (hook `PreCompact`), AC-06-26 | Xác nhận R16: adapter truyền chỉ dẫn giữ nội dung bằng `systemMessage` trong kết quả hook `PreCompact`, hook phải idempotent (auto gọi nhiều lần). Event `agent_compacted` thêm `postTokens`, `durationMs` (có sẵn trong `compact_metadata`). | `systemMessage` → token giữ có trong bản tóm tắt (manual và auto); `additionalContext` → không. Auto: hook được gọi 3 lần cho 1 `compact_boundary {trigger:auto, pre_tokens:64035, post_tokens:1619, duration_ms:4581}`. |
| F06-agent-step | §4.3 R17 (file phiên), AC-06-27 | (1) Mọi bước chạy Claude Code với `CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude` (+ `CLAUDE_SECURESTORAGE_CONFIG_DIR` trỏ về thư mục đăng nhập của dev), thay cho `sessionStore`. (2) Đặt `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (aidev có memory riêng, F15). (3) Chuẩn hoá `cwd` bằng `realpath.native`. (4) Dọn bằng `deleteSession(id, {dir})`, rồi xoá thư mục project rỗng. | `sessionStore` vẫn ghi bản cục bộ và cấm `persistSession: false`. `CLAUDE_CONFIG_DIR` riêng: phiên chỉ nằm trong AIDEV_HOME, xác thực vẫn chạy. `persistSession: false` vẫn tạo `memory/` nếu không tắt auto-memory. Cwd 8.3 → `deleteSession` báo not found. |
