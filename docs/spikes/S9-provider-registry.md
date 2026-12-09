# S9 — Provider registry và contract agent provider

Ngày: 2026-12-09 · ADR: [ADR-009](../adr/ADR-009-provider-contract-registry.md) (`proposed`)

## Câu hỏi (01 §9)
Cài `provider-claude` và `provider-codex` qua cùng một `provider-testkit`, rồi thêm một provider giả thứ ba mà không sửa
kernel. Câu cần trả lời: contract 02 §5 có đủ cho cả hai SDK không. Phần bổ sung từ F06 §4.3 (R12–R17): đo usage/cache,
nén context, file phiên và `systemAppend` của Codex.

## Đã làm
- **`contracts/src/agent.ts`**: schema zod + type của 01 §3.3 và 02 §5 (`ProviderManifest`, `ModelInfo`, `AgentRef`,
  `RoleAssignment`, `AgentRunInput`, `AgentProvider`, `AgentEvent`, `AgentErrorCode`, `ToolProfile`), bảng
  `ROLE_REQUIREMENTS`, bộ che secret, `classifyErrorText`, `pickAgentEnv` (allowlist).
- **`provider-testkit`**: bộ case contract dùng chung, không phụ thuộc framework test. Các case: manifest/roles khớp
  profile, `listModels`, `authStatus`, lượt thường (usage đúng, đã khử trùng), abort ≤ 5 s và đóng tài nguyên vendor,
  abort trước khi chạy, `limits.timeoutMin`, map lỗi + che secret, tool profile, `outputSchema`. Bất biến mỗi lượt:
  đúng một `done`/`error` ở cuối, có ít nhất một `usage`. Có thêm tiện ích fixture: làm sạch đường dẫn, user, secret; replay.
- **`provider-fake`**: chạy kịch bản và transcript, qua bộ contract.
- **`provider-claude`** (SDK 0.3.337) và **`provider-codex`** (SDK 0.174.0):
  - qua bộ contract ở chế độ **replay**, offline, nằm trong `pnpm test`;
  - fixture ghi từ lượt thật ngắn: Claude `haiku` (claude-haiku-5-5), Codex `gpt-6-luna`;
  - chế độ **thật** chỉ chạy khi `AIDEV_REAL=1`; ghi lại fixture khi thêm `AIDEV_RECORD=1`.
  - Chạy thật cả hai: **12/12** case contract Claude xanh; **14/14** Codex xanh (contract + đo F06).
- **`kernel/src/provider-registry.ts`**: registry tối thiểu.
  - Từ chối manifest tự mâu thuẫn.
  - Từ chối gán vai trò không thoả hai tầng, với lý do `role_not_supported` / `provider_capability` /
    `model_not_found` / `model_capability` / `effort_unsupported`.
  - Đổi alias sang id thật.
- **Provider thứ ba** `echo`:
  - nằm ở `provider-testkit/test/third-provider/`;
  - qua cùng bộ contract, rồi đăng ký vào registry bằng một dòng `register`;
  - kernel không sửa dòng nào cho provider này.

## Kết luận
**02 §5 đủ cho phần lõi của cả hai SDK.** Một interface `AgentProvider` và một union `AgentEvent` chở được text, tool,
usage, done/error, structured output, resume, abort và map lỗi của Claude lẫn Codex; mọi khác biệt nằm trong
`manifest.capabilities` + package provider. Kernel/registry không có nhánh theo `id` (đã thêm `echo` không sửa kernel).

**Chưa đủ** ở các chỗ dưới (đều có bằng chứng, xem "Đề xuất đổi spec"):
- `retryAfterMs` có trong văn xuôi mà thiếu trong type.
- Thiếu mã `max_turns`.
- Thiếu event nén context.
- Thiếu cờ `persistSession`.
- Thiếu kênh guard của engine.
- Quy ước usage chưa chốt, và bị cộng dồn khi resume.
- Profile `chat` khi không có project.

## Ghi chú SDK từ PoC (README §2), đối chiếu phiên bản hiện tại

### Claude Agent SDK 0.3.337 (CLI 2.1.337)

| Ghi chú PoC | Hiện tại |
|---|---|
| `permissionMode: 'dontAsk'` | Vẫn có. **Mặc định đã đổi**: bỏ trống thì lấy `permissions.defaultMode` trong settings, nếu không có thì `auto` (classifier). Phải đặt rõ `dontAsk` + `permissionPrompts: 'none'`. |
| `tools` / `allowedTools` | `tools` giới hạn tập tool thật. Đo thật: model gọi `Write`/`Bash`/`PowerShell` dưới `read-only` thì nhận lỗi "No such tool available", file không được tạo. |
| Hook `PreToolUse` | Có `onFailure: 'block'` (fail-closed). Hook trả deny thì model nhận "PreToolUse:<Tool> hook error: <lý do>". **Mới:** `outputFormat` chạy qua tool nội bộ **`StructuredOutput`**. Hook chặn tool này (lớp profile) thì mất structured output; adapter phải cho phép nó khi có `outputSchema`. Đây là đầu vào cho S2/S3. |
| `settingSources` | **Bỏ trống = nạp mọi nguồn** (user + project + local), giống CLI. Adapter đặt `[]`. Muốn nạp `CLAUDE.md`, slash command thì cần `'project'`; nhưng `'project'` cũng nạp hook/permission của `.claude/settings.json` (02 §7.3 cấm) → S4/S2 phải chốt. |
| abort + `close()` | Vẫn đúng. Adapter còn đua `next()` của stream với abort, nên lượt luôn kết thúc dù SDK chậm. Đo thật: abort giữa lúc sinh văn bản kết thúc ≤ 5 s. |
| Usage theo `message.id` | Vẫn lặp id: mỗi content block là một assistant message. `usage` trên các bản lặp **chưa chốt** (output 16 / 3 so với 163 của result). `result.usage` chỉ gồm vòng chính. `result.modelUsage` có thêm lời gọi phụ, khoảng **+1,18k token input mỗi lượt** (mọi fixture có `result`), nhưng theo tài liệu SDK thì **cộng dồn qua resume**. Adapter phát usage dần theo id (giữ bản mới nhất) và chốt cuối lượt theo `modelUsage` nếu lượt không resume, theo `result.usage` nếu có resume. |
| Phân loại lỗi | Nay có trường cấu trúc: `assistant.error` (`model_not_found`, `rate_limit`, `authentication_failed`, `billing_error`, `overloaded`…), `system/api_retry`, `rate_limit_event.rate_limit_info.{status,resetsAt (giây)}`, `result.subtype` (`error_max_turns`, `error_max_structured_output_retries`), `startup_failure_reason`. Model sai → assistant message tổng hợp có `error: model_not_found` + `result` thành công với `is_error: true`. Văn bản chỉ dùng khi không có mã. |
| Env | Đo thật trên Windows: Claude Code chạy được với allowlist **chỉ** `PATH, HOME, USERPROFILE, LANG, TEMP, TMP` (đăng nhập bằng CLI). |

### Codex SDK 0.174.0 (codex-cli 0.174.0, binary đi kèm SDK)

| Ghi chú PoC | Hiện tại |
|---|---|
| Sandbox read-only 2 lớp | Vẫn cần: `sandboxMode` của thread (`--sandbox`) + `config.sandbox_mode`. Adapter đặt config sandbox **sau** config của người gọi để không bị ghi đè. Đo thật: Codex vẫn có shell, chạy `powershell Set-Content` bị "Access to the path … is denied", file không được tạo. |
| `outputSchema` | Vẫn có: SDK ghi schema ra file tạm và dùng `--output-schema`. Đo thật: `finalResponse` = `{"answer":4}`; adapter `JSON.parse`, lỗi parse → `schema`. |
| Event `error` cấp stream không kết thúc lượt | Vẫn đúng. Đo thật với 401: 5 lần "Reconnecting… n/5" qua WebSocket, chuyển HTTPS, thêm 5 lần nữa, rồi mới `turn.failed`. Chỉ `turn.failed` hoặc process exit ≠ 0 kết thúc lượt. |
| Khác | `item.completed{type:'error'}` là cảnh báo không chặn (ví dụ "Model metadata … not found", "`ephemeral` is ignored"). `listModels`: `codex debug models` trả catalog JSON (slug, `context_window`, mức reasoning) mà **không gửi lượt nào**. `maxTurns` không có tương đương (bị bỏ qua). Env allowlist tối thiểu chạy được trên Windows. |

## Đo F06 §4.3 cho Codex (lượt thật, gpt-6-luna)

### 1. Usage và cache
`turn.completed.usage` có 5 trường:
- `input_tokens`
- `cached_input_tokens`
- `cache_write_input_tokens`: mới; SDK điền `0` nếu thiếu.
- `output_tokens`
- `reasoning_output_tokens`

`input_tokens` **đã gồm** cả phần cache. Ví dụ lượt 1: 10 210 = 3 + `cache_write` 10 207.

Ánh xạ: `cached_input_tokens` → `cacheRead`, `cache_write_input_tokens` → `cacheWrite`, `input` = `input_tokens`.

`reasoning_output_tokens` coi là đã nằm trong `output_tokens` theo cách tính của OpenAI. Contract chưa có trường riêng cho reasoning.

**Bất thường:** lượt **resume** báo usage **cộng dồn cả thread**:

| | input | cacheRead | cacheWrite | output |
|---|---|---|---|---|
| Lượt 1 | 10 210 | 0 | 10 207 | 12 |
| Lượt 2 (resume) | 20 442 = 10 210 + 10 232 | 10 207 | 10 229 = 10 207 + 22 | 25 = 12 + 13 |

Hệ quả: nếu không trừ thì budget bị tính đôi. Provider không biết mốc của lượt trước, vì provider không giữ trạng thái giữa các lượt.

### 2. Nén context
Có tự nén: đặt `config.model_auto_compact_token_limit` thấp thì rollout ghi 3 mục `compacted` / `compaction`. Nhưng
**stream của SDK không có event nào** cho việc này. Event thấy được chỉ có:
- `thread.started`, `turn.started`, `turn.completed`;
- `item.started` / `item.completed` cho `agent_message` và `command_execution`.

Không có tương đương `compact_boundary`. Muốn biết thì chỉ có cách đọc rollout.

### 3. File phiên
- **Nơi lưu:** `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<thời điểm>-<threadId>.jsonl`. Ngoài ra có index:
  `session_index.jsonl`, `state_*.sqlite`, `thread_history_*.sqlite`.
- **Đổi chỗ được không:** đặt `CODEX_HOME=<AIDEV_HOME>/…` thì chuyển được, nhưng **auth cũng đi theo**. Đo thật:
  `CODEX_HOME` trống → 401 → `auth`. Người dùng phải `codex login` lại cho thư mục đó, hoặc dùng `OPENAI_API_KEY`.
- **Tắt ghi phiên:** cờ `--ephemeral` của CLI có, nhưng SDK không truyền được. `config.ephemeral` thì CLI báo
  "`ephemeral` is ignored", file vẫn được ghi.
- **Xoá an toàn:** `codex delete --force <threadId>` chỉ xoá đúng phiên đó. Đã thử trên một thread của chính spike:
  rollout biến mất, 73 file khác còn nguyên. Không `--force` thì CLI từ chối vì không có terminal. Xoá phải theo
  `sdkSessionId` mà aidev đã ghi. Không xoá theo thư mục: `CODEX_HOME` mặc định là lịch sử chung của dev.

### 4. Tương đương `systemAppend`
Có: `config.developer_instructions`. Đo thật: chỉ dẫn "kết thúc bằng [S9-DEV]" được tuân theo ở lượt đầu và cả lượt resume.

Prompt nền của model (`base_instructions`, khoảng 10,2k token) đứng đầu và được cache:
- lượt 1 ghi cache 10 207 token;
- lượt resume đọc lại đúng 10 207 token từ cache.

Vậy `developer_instructions` cố định giữ phần đầu prompt ổn định, giống `append` của Claude.

Chưa kiểm: chỉ dẫn này đứng trước hay sau phần động (cwd, môi trường) trong prompt, nên chưa biết nó có làm vỡ cache khi cwd đổi không.

## Chỗ thiếu / việc còn mở
- **Guard chain 02 §7.3:**
  - Adapter Claude mới có lớp 1 (profile) + một chỗ cắm `guard` (option của provider).
  - Danh sách nhạy cảm, `readScope` và guard script là việc của S2.
  - Cần cho phép `StructuredOutput`.
- **`settingSources: ['project']`** (F06 R2, S4) đối nghịch với 02 §7.3: nạp `project` là nạp luôn hook của repo. Chưa có cách đã kiểm để chỉ nạp `CLAUDE.md` + command. S4/S2 chốt.
- **Bash/PowerShell khi env tối thiểu:** chưa kiểm với profile `workspace-write`. Có thể cần thêm `SYSTEMROOT`, `COMSPEC`, `PATHEXT`. Có `envAllow` để thêm.
- **`ModelInfo.contextTokens` của Claude:**
  - `supportedModels()` không trả giá trị này; tạm đặt 200k.
  - Nhưng `modelUsage.contextWindow` của haiku-5-5 là 1 000 000, nên 200k là sai.
  - `costTier` của Codex suy theo tên model, vì catalog không có giá.
- **Claude `persistSession: false` / `sessionStore`** (F06 R17): có trong type, chưa chạy thật. Contract chưa có cờ để truyền xuống.
- **Kernel phải tự trừ mốc usage khi resume**, cho cả Claude `modelUsage` lẫn Codex `turn.completed`. Phụ thuộc đề xuất 2.
- **`turn-control.ts` bị chép** giữa provider-claude và provider-codex: provider không import lẫn nhau, còn contracts không có timer. Chấp nhận ở v1; nếu có provider thứ ba thật thì cân nhắc thêm một package helper (cần ADR, 01 §3).
- **Chuyển `echo` thành package `providers/provider-echo` thật:** cần thêm include `spikes/**` hoặc một package mới vào vitest config, nằm ngoài phạm vi S9. Hiện chứng minh bằng test trong `provider-testkit`.

## Đề xuất đổi spec

| # | Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|---|
| 1 | 02 | §5 `AgentEvent` | Thêm `retryAfterMs?: number` vào event `error`; chỉ dùng cho `rate_limited`. | Văn xuôi 02 §5 đã nói "event có thể kèm `retryAfterMs`" nhưng type thiếu. Claude có `rate_limit_event.resetsAt`. `contracts/src/agent.ts` đã thêm trường optional này. |
| 2 | 02 + F06 | 02 §5 quy tắc usage; F06 R4 | Chốt một quy tắc. Đề xuất: **phát dần theo `message.id`** (giữ bản mới nhất); **tổng lượt = `modelUsage` (Claude) / `turn.completed` (Codex) trừ mốc của phiên khi resume**. Mốc do kernel giữ theo `sdkSessionId`, truyền xuống qua `AgentRunInput.resumeUsageBaseline?`, hoặc kernel tự trừ. Ghi rõ `input` **gồm** `cacheRead + cacheWrite`. | 02 §5 + README §2 nói không dùng `modelUsage`; F06 R4 nói dùng. Fixture thật: `modelUsage` nhiều hơn `result.usage` khoảng 1,18k input mỗi lượt. Tài liệu SDK: `modelUsage` cộng dồn qua resume. Codex resume: 20 442 = 10 210 + 10 232 (`provider-codex/test/fixtures/{dev-instructions,resume}.jsonl`). Codex `input_tokens` đã gồm cache, Anthropic thì không. |
| 3 | 02 | §5 `AgentErrorCode`, §13 | Thêm mã `max_turns` (không thử lại). | F06 R12 cần step `failed: max_turns`; Claude có `result.subtype = error_max_turns`. Hiện tạm map sang `timeout` (`provider-claude/src/map.ts`). Codex không có `maxTurns`. |
| 4 | 02 + F06 | 02 §5 `AgentEvent`; F06 R16 | Thêm event `{type:'compacted', trigger:'auto'\|'manual', preTokens}`. F06 R16 ghi thêm: Codex **không phát** được event này. | Claude có `system/compact_boundary {compact_metadata.trigger, pre_tokens}` (sdk.d.ts). Codex: rollout có 3 mục `compacted`, nhưng stream SDK chỉ có 5 loại event (`provider-codex/test/fixtures/compact.jsonl`). |
| 5 | 02 + F06 | 02 §5 `AgentRunInput`; F06 R17 | Thêm `persistSession?: boolean`. F06 R17 ghi thêm cho Codex: không tắt được ghi phiên qua SDK; dọn bằng `codex delete --force <threadId>`; không đổi `CODEX_HOME` mặc định (đổi là auth đi theo). | Claude có `Options.persistSession`. Codex: `--ephemeral` chỉ có ở CLI, `config.ephemeral` bị "ignored" (`fixtures/ephemeral.jsonl`). `CODEX_HOME` trống → 401 (`fixtures/auth-error.jsonl`). `codex delete --force` chỉ xoá đúng một rollout. |
| 6 | 02 | §5 `AgentRunInput`, §7.3 | Thêm kênh để engine cắm guard chain vào provider: `toolGuard?(call) → {decision, rule, reason}`, hoặc quy định provider được dựng theo session kèm guard. | 02 §7.3 nói "Engine sở hữu hook", 02 §5 nói "kernel không truyền option vendor", nhưng `AgentRunInput` không có chỗ cho guard. Adapter Claude tạm nhận `guard` qua option của provider. Fixture `guard-blocked.jsonl`: deny → `tool_blocked`. |
| 7 | 02 + F06 | 02 §7.1 (`chat`); F06 R9b | `chat` khi không có project → "không tool": cần biểu diễn được trong contract, ví dụ profile `none`, hoặc `cwd` optional. | `AgentRunInput.cwd` bắt buộc; provider không phân biệt được "chat có project" với "chat không project". |
| 8 | 02 | §7.1 bảng profile | Ghi chú: với Codex, `read-only` = shell vẫn chạy nhưng trong sandbox OS chỉ đọc. Không phải "Bash ✘". | Fixture `write-probe.jsonl`: Codex chạy PowerShell, ghi bị Access denied. Codex không tắt được shell. |
| 9 | 02 | §5 `rate_limited` | Ghi rõ: provider báo `quota` (không phải `rate_limited`) khi thời điểm reset xa hơn trần chờ 10 phút. | Claude `rate_limit_event` của gói thuê bao có `resetsAt` theo cửa sổ 5 giờ / 7 ngày; chờ 10 phút vô ích. Đã cài: `RATE_LIMIT_WAIT_CAP_MS`. |
| 10 | 01 | §3.3 `ModelInfo` | `contextTokens` optional, hoặc cho phép cập nhật sau lượt đầu. | Claude `supportedModels()` không trả cửa sổ ngữ cảnh; `modelUsage.contextWindow` = 1 000 000 cho haiku-5-5 (`fixtures/*.jsonl`). |
| 11 | 01 + 02 | 01 §3.3 `ProviderManifest.capabilities`; 02 §5 `limits` | Thêm `maxTurns: boolean` vào capabilities, hoặc ghi rõ `limits.maxTurns` là best-effort. | Codex SDK không có option tương đương (`ThreadOptions`, `TurnOptions`). |
