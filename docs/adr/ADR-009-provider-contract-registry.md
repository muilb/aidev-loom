# ADR-009 — Contract agent provider, provider-testkit và registry hai tầng năng lực
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

Spike: [S9](../spikes/S9-provider-registry.md). Spec: 01 §3.1, §3.3; 02 §5, §7.1, §17; F06 §4.3.

## Bối cảnh
- **Yêu cầu.** aidev v2 dùng Claude (Agent SDK) và Codex (Codex SDK), và phải thêm được provider khác mà không sửa
  kernel / steps / UI (01 §3.3).
- **Bài học PoC.**
  - Hai SDK khác nhau ở mọi mặt: dạng event, usage, mã lỗi, cách chặn tool, abort.
  - PoC để khác biệt này lọt vào lõi: tiền tố lỗi `quota:` trong chuỗi, `if (id === 'claude')`.
  - Phiên bản SDK đổi nhanh: chỉ 1–3 ngày giữa hai bản phát hành.
- **S9 cần chốt bốn điều:**
  1. Hình dạng contract trong `contracts`.
  2. Cách kiểm mọi provider bằng cùng một bộ test.
  3. Cách ghim và nâng cấp SDK.
  4. Nơi registry từ chối gán sai vai trò.

## Phương án

**A. Contract zod trong `contracts` + bộ case dùng chung + fixture replay (chọn).**
- Cách làm:
  - `contracts` giữ schema / type của 02 §5 và các hàm thuần dùng chung: che secret, phân loại lỗi theo văn bản, env allowlist.
  - `provider-testkit` trả danh sách case thuần (`providerContract(harness)`); mỗi provider tự cài harness và đăng ký case vào Vitest.
  - Chạy offline bằng fixture ghi từ lượt thật, đã làm sạch. Chỉ chạy thật khi `AIDEV_REAL=1`.
- Ưu:
  - Một bộ bất biến cho mọi provider, kể cả fake và provider thứ ba.
  - Test offline, xác định.
  - Fixture là bằng chứng hành vi thật của SDK.
- Nhược:
  - Fixture cũ dần theo SDK; phải ghi lại mỗi lần nâng cấp.
  - Harness của từng provider phải tự đọc option SDK để kiểm tool profile.

**B. Test tích hợp thật cho mỗi provider, không có contract chung.**
- Ưu: đúng hành vi thật nhất.
- Nhược:
  - Tốn token, cần đăng nhập, không chạy được trong CI.
  - Không có bất biến chung, nên lặp lại bệnh của PoC.

**C. Provider tự khai báo năng lực, không có registry kiểm.**
- Ưu: đơn giản.
- Nhược: không ai chặn việc gán `codex` cho `implementer`. Lỗi chỉ lộ lúc chạy, trái 01 §3.3 "registry từ chối".

## Quyết định

### 1. Contract
`packages/contracts/src/agent.ts` theo 02 §5 / 01 §3.3. Schema zod là nguồn. Thêm hai điểm:
- `AbortSignalLike` dạng cấu trúc, vì `contracts` không kéo type của DOM hay Node.
- `retryAfterMs?` trong event `error`, theo văn xuôi 02 §5 (đề xuất 1 của S9).

Quy ước usage: `input` gồm cả `cacheRead` và `cacheWrite`.

### 2. `provider-testkit`
Mọi provider, kể cả provider thêm sau, phải qua bộ case. Case bắt buộc:
- manifest đúng schema;
- `roles` khớp profile và năng lực;
- `listModels` / `authStatus` hợp lệ;
- lượt thường kết thúc bằng `done`, usage đúng sau khi khử trùng;
- abort ≤ 5 s và tài nguyên vendor được đóng;
- abort trước khi chạy;
- `timeoutMin` → `timeout`;
- map lỗi sang `AgentErrorCode`, `retryable` đúng, secret không lọt;
- tool profile (`read-only` / `chat`: không ghi, không shell ngoài sandbox, không mạng);
- `outputSchema`.

Bất biến mỗi lượt: đúng một `done`/`error` ở cuối, có ít nhất một `usage`.

### 3. Fixture
- Mỗi provider có `test/fixtures/*.jsonl` ghi từ lượt thật bằng model rẻ.
- Trước khi ghi, làm sạch: cwd, thư mục tạm (cả tên 8.3 lẫn tên dài), home, user, host → placeholder; che secret.
- Chạy replay trong `pnpm test`.
- `AIDEV_REAL=1` chạy cùng bộ case trên SDK thật; thêm `AIDEV_RECORD=1` để ghi lại fixture.

### 4. Ghim SDK chính xác
- `@anthropic-ai/claude-agent-sdk` **0.3.337**: tag `latest`. Bản `next` 0.3.340 chưa đủ 1 ngày.
- `@openai/codex-sdk` **0.174.0**: 0.175.0 mới phát hành trong ngày.

Nâng cấp = PR riêng, gồm: ghi lại fixture, chạy lại contract thật và replay (01 §3.3).

### 5. Registry
`kernel/src/provider-registry.ts` (`createProviderRegistry`):
- `register` từ chối id trùng, manifest sai schema, manifest tự mâu thuẫn (nhận `implementer` mà `write: false`).
- `check` / `assign` từ chối cặp provider + model không thoả **hai tầng**, theo `ROLE_REQUIREMENTS` trong `contracts`.
- Kernel không có nhánh theo `id`.
- `resolveAgent` đầy đủ (02 §7.2) là việc của Phase 1 và dùng lại `check`.

### 6. Adapter Claude
- `permissionMode: 'dontAsk'`, `permissionPrompts: 'none'`, `tools = allowedTools` theo profile, `disallowedTools`.
- Hook `PreToolUse` (`onFailure: 'block'`): lớp profile + chỗ cắm guard của engine. Cho phép `StructuredOutput` khi có `outputSchema`.
- `mcpServers: {}`, `strictMcpConfig`, `settingSources: []` (tới khi S4/S2 chốt).
- `systemPrompt` preset + `excludeDynamicSections`.
- Env allowlist.
- Usage phát dần theo `message.id`, chốt theo `modelUsage` khi lượt không resume.

### 7. Adapter Codex
- Chỉ đọc: sandbox read-only 2 lớp (thread + config; config của người gọi không ghi đè được), `approvalPolicy: never`, không mạng, không web search.
- `systemAppend` → `config.developer_instructions`.
- `listModels` từ `codex debug models`.
- `workspace-write` → lỗi; `roles` không có `implementer`.

### 8. F06 §4.3 với Codex (đo thật)
| Hạng mục | Kết quả |
|---|---|
| Usage | `cached_input_tokens` → `cacheRead`, `cache_write_input_tokens` → `cacheWrite`. `input_tokens` đã gồm cả hai. **Lượt resume báo usage cộng dồn cả thread** (20 442 = 10 210 + 10 232). |
| Nén context | Codex tự nén (cấu hình được bằng `model_auto_compact_token_limit`), nhưng **stream SDK không có event nén**: không có tương đương `compact_boundary`. |
| File phiên | Ghi ở `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<threadId>.jsonl`. Đổi `CODEX_HOME` thì đổi luôn nơi đọc auth. Không tắt ghi được qua SDK (`config.ephemeral` bị bỏ qua). Xoá an toàn bằng `codex delete --force <threadId>`, chỉ với id do aidev ghi. |
| `systemAppend` | Tương đương là `developer_instructions`. Được tuân theo, cả khi resume. Phần đầu prompt (khoảng 10,2k token) được cache giữa các lượt. |

Các chỗ khác F06 §4.3 nằm ở mục "Đề xuất đổi spec" của S9 (đề xuất 2, 4, 5).

## Hệ quả

**Được:**
- Thêm provider = package + harness + 1 dòng `register`. Đã chứng minh bằng provider `echo`: không sửa kernel.
- Lỗi vendor thành mã có cấu trúc.
- Usage có một quy ước duy nhất.
- Test provider chạy offline trong CI Windows.

**Mất / chấp nhận:**
- Fixture phải ghi lại mỗi lần nâng cấp SDK. Fixture chỉ phản ánh model / phiên bản lúc ghi.
- Kiểm tool profile ở replay dựa vào option SDK mà harness đọc được. Kiểm hành vi thật chỉ có ở `AIDEV_REAL=1`.
- `turn-control.ts` bị chép giữa hai provider, vì provider không import lẫn nhau.
- `maxTurns` không áp được cho Codex.
- Codex resume làm usage cộng dồn. Phải chốt cách trừ mốc (S9 đề xuất 2) trước khi bật budget cho chat/resume.
- Giá trị tạm, sẽ sửa sau:
  - `error_max_turns` tạm map sang `timeout` (chờ đề xuất 3);
  - `contextTokens` của Claude tạm đặt 200k (chờ đề xuất 10);
  - `costTier` của Codex suy theo tên model.

**Rủi ro:**
- **`settingSources: ['project']`** (F06 R2) cũng nạp hook của repo, mâu thuẫn 02 §7.3. Phải được S4/S2 giải trước Phase 2.
- **SDK đổi mặc định lặng lẽ**, ví dụ `permissionMode` nay mặc định `auto`, `settingSources` bỏ trống thì nạp mọi nguồn. Vì vậy adapter đặt rõ mọi option an toàn, không dựa vào mặc định.
