# F06 — Step `agent`, provider Claude và Codex
Trạng thái: approved (Owner duyệt 2026-12-09; sửa theo spike Phase 0 đợt 1, đợt 2, ADR-003 và chi phí trừ mốc ở R4, Owner duyệt cùng ngày; §4 xếp phase cho AC-06-28…35 theo kế hoạch Phase 1, Owner duyệt cùng ngày; R7 và §4.1 `memory` sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R5, R15 mã `session_not_found`, thêm AC-06-36, AC-06-37, Owner duyệt 2026-12-10; R15, AC-06-25 khi không biết mức context, Owner duyệt 2026-12-23; R2b thêm tin cậy file lệnh, Owner chốt 2026-12-23; §4.1 `agent` theo vai trò, Owner chốt 2026-12-23; AC-06-18, §5, §6 thêm trường cho nhãn cảnh báo "provider này không bị giới hạn đọc" (T-06-50), Owner chốt 2026-12-23, duyệt khi merge PR; R2b plugin theo lượt, theo quyết định tin cậy file lệnh 2026-12-23; R17 cách dọn file phiên Claude theo T-06-43, duyệt khi merge PR sửa R17; R6b, AC-06-40 chữ dở của provider (T-04-34), chờ Owner duyệt khi merge PR; R7, AC-06-38 chạy tiếp chỉ tính file của chính bước (T-06-59), Owner giao 2026-12-27, duyệt khi merge PR; R1, R18, R19, AC-06-41…54 `fail_when` và phần code vừa đổi, Phase 3, Owner chốt hướng 2026-12-31, chờ Owner duyệt khi merge PR; R12, R17, AC-06-22, AC-06-27 ghi đúng cách app ghi lượt và file phiên (T-06-05), chờ Owner duyệt khi merge PR; §4 (Theo phase), AC-06-61, AC-06-62 app trên Ubuntu (ADR-049), Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR)   Phase: 1 (chat), 2 (đầy đủ) — xem đầu §4   Liên quan: 02 §5, §7, INV-09, INV-12, INV-13, F03, F04, F13, F15, spike S1/S2/S4/S9
> Spike S1, S2, S4, S9 đã xong: option SDK ở R2, R8, R12–R17 theo ADR-001, ADR-002, ADR-004, ADR-009 (đã chấp nhận). Nâng SDK phải chạy lại test contract và ghi lại fixture.

## 1. Mục tiêu
Chạy một lượt agent có kiểm soát: đúng vai trò, đúng tool, trong ngân sách, trong sandbox nếu có; chạy được slash command / skill có trong repo (tuỳ chọn).

## 2. Phạm vi
- Trong: step type `agent`; provider registry (01 §3.3); `provider-claude` (Claude Agent SDK, mọi vai trò); `provider-codex` (Codex SDK, vai trò chỉ đọc); `provider-fake`; `provider-testkit`; record/replay transcript; điều khiển lượt, tận dụng prompt cache, nén context, dọn file phiên SDK (§4.3).
- Ngoài: subagent, MCP, WebFetch (tắt ở v1); Codex làm implementer (cần ADR); cô lập mức B/C.

## 3. User story
- Là tác giả workflow, tôi viết `prompt: "/review-security {{params.module}}"` và agent chạy đúng slash command đã có trong `.claude/commands/` của repo.
- Là người dùng, tôi muốn agent sửa đúng theo findings của lần check trước.

## 4. Hành vi
**Theo phase:**
- Phase 1 (đủ cho chat F04): registry, `provider-claude`, `provider-fake`, `provider-testkit`, profile `chat`; R1 (chưa có khối feedback, khối memory), R3–R6, R8, R9, R9b, R10, R11, R12–R14, R16, R17. AC 01, 04–08, 10, 13, 14, 19, 21–24, 26, 27, 32, 33, 36.
- Phase 2: `provider-codex`, khối feedback, memory, `output_schema`, slash command / skill (S4), `continue_session`, `no_changes`, guard script, R15, R6b. AC 02, 03, 09, 11, 12, 15–18, 20, 25, 28–31, 34, 35, 37–40.
- Phase 3: `fail_when`, `changes`, lỗi còn mở của bước (R18–R20), tóm tắt session (R21). AC 41–60.
- Phase 5: app trên Ubuntu (ADR-049). AC 61, 62.

### 4.1 Cấu hình step
```yaml
uses: agent
with:
  role: implementer            # implementer | planner | assistant | vai trò tuỳ chỉnh có base tương ứng (01 §3.3)
  profile: workspace-write     # 02 §7.1
  prompt: "..."                # hoặc prompt_file
  agent: claude/opus           # tuỳ chọn: một provider/model, hoặc chuỗi [claude/opus, claude/sonnet] — thay chuỗi của Settings (02 §7.2)
  memory: { level: standard }  # tuỳ chọn: lean | standard | deep; mặc định theo project, `memory: off` để tắt (F15 R14, R46)
  effort: high                 # tuỳ chọn
  max_turns: 80                # → `maxTurns` của SDK; vượt → step failed `max_turns` (R12)
  task_budget: 200000          # tuỳ chọn: model được biết ngân sách token còn lại để tự điều tiết (R12, chờ S1)
  continue_session: true       # tiếp tục phiên SDK của lần chạy trước cùng bước (khi goto quay lại)
  output_schema: {...}         # tuỳ chọn: JSON Schema thuộc tập con strict (02 §3.8, ADR-003) → output.structured
  skills: off                  # off (mặc định) | all | [tên skill] — skill của repo từ plugin snapshot (R2b)
  changes: session             # tuỳ chọn: off (mặc định) | session | round | both — phần code vừa đổi vào prompt (R19)
  summary: session             # tuỳ chọn: off (mặc định) | session — tóm tắt session vào prompt (R21)
  notes: true                  # tuỳ chọn: thêm khoá `notes` vào output_schema; app lưu thành ghi nhớ tạm (F15 R34)
  project_instructions: false  # true → CLAUDE.md của repo (ở origin/<branch base>) vào systemAppend
```
- Agent được resolve **một lần cho mỗi vai trò** của session (02 §7.2) và ghi vào snapshot theo vai trò. Vì vậy các bước cùng `role` phải khai cùng một `agent` (hoặc cùng không khai); khác nhau → workflow không hợp lệ (`validation_failed`, `workflow_invalid`), Xem trước và `session.create` cùng báo. Muốn hai bước dùng hai agent khác nhau thì dùng vai trò tuỳ chỉnh (F12 R6). *(Owner chốt 2026-12-23.)*

### 4.2 Quy tắc
- R1. **Message đầu của bước** = [khối memory nếu có (`ctx.memory.select`, F15 R26), trong khung dữ liệu] + [khối feedback nếu có `ctx.feedback`: danh sách findings dạng `file:line [severity] message`] + [ghi chú resume nếu có] + [khối việc dở nếu chạy tiếp một lần chạy chưa xong, R7] + [prompt đã render] + [file chữ và ghi chú về ảnh đính kèm, nếu bước nhận yêu cầu của session hoặc tin chat có đính kèm, F18 R12–R16] + [lỗi còn mở của chính bước này nếu bước khai `fail_when`, R20] + [phần code vừa đổi nếu bước khai `changes`, R19]. Khối feedback có giới hạn 20 KB, cắt theo mức độ nghiêm trọng.
  - `systemAppend` chỉ chứa chỉ dẫn **cố định theo vai trò + profile**, cộng CLAUDE.md khi bật `project_instructions` (đọc ở `origin/<branch base>` lúc tạo session, kể cả khi session tách từ session khác hay sửa tiếp trong PR; F07 R1d) — không memory, không feedback, không thời gian, không id, không đường dẫn — để phần đầu prompt giống hệt nhau giữa các bước và session (R13).
- R2. Adapter Claude ánh xạ profile → option SDK *(ADR-002, ADR-004)*:
  - `tools` = đúng tool của profile, `disallowedTools` = phần còn lại, `allowedTools` = profile, `permissionMode: 'dontAsk'` (02 §7.1);
  - hook `PreToolUse` của engine chạy chuỗi 02 §7.3, chỉ trả deny hoặc `{}` — **không bao giờ `allow`**; matcher `onFailure: 'block'`;
  - `settings` chứa rule deny sinh từ danh sách nhạy cảm (02 §7.3);
  - `settingSources: []`: **không** nạp `.claude/settings.json` của repo (hook, `env`, quyền trong đó không có hiệu lực); CLAUDE.md chỉ vào khi bật `project_instructions`;
  - command/skill của repo qua plugin snapshot (R2b): `plugins: [{type: 'local', path, skipMcpDiscovery: true}]`, `managedSettings: {disableSkillShellExecution: true, allowManagedHooksOnly: true}` (không dùng `allowManagedPermissionRulesOnly` — nó bỏ cả `allowedTools` của engine); tool `Skill` chỉ thêm khi `skills` khác `off`;
  - `mcpServers: {}`, `outputFormat` khi có `output_schema`.

  Không dùng `sandbox` của SDK (README §9): trên Windows vì nó không giữ được lệnh shell, trên Ubuntu vì v1 giữ Mức A (ADR-049). Adapter Codex: `sandboxMode: read-only` cả thread lẫn config, `approvalPolicy: never`, không mạng, `outputSchema` khi có `output_schema`.
- R2b. **Plugin snapshot** (chỉ Claude, `manifest.capabilities.slashCommands`):
  - Lúc tạo session, engine chép `.claude/commands/**` từ commit cấu hình (02 §3.9), `.claude/skills/**` và `CLAUDE.md` từ `origin/<branch base>` vào snapshot (INV-04). Session tách từ session khác hay sửa tiếp trong PR vì vậy không dùng skill chưa ai duyệt; muốn đổi skill thì đưa vào branch base. Có bước dùng skill mà không đọc được ở branch base → không tạo session (`team_rules_unreadable`, F07 R1d); skill không có trong repo thì chỉ báo. Không chép `settings*.json`, `hooks/`, `.mcp.json`, `agents/`.
  - Plugin đưa cho mỗi lượt chỉ gồm `skills/**` và **đúng file lệnh mà lượt đó gọi** (Claude Code coi file trong `commands/` cũng là skill); lượt không gọi lệnh nhận plugin không có `commands/`. File khác trong `commands/` (kể cả file đi kèm `SKILL.md` của một lệnh dạng thư mục) không vào plugin. Áp cho mọi nguồn workflow, kể cả built-in.
  - **Làm sạch** mọi file `.md` được chép (luôn bật, không có cờ tắt; ADR-004):
    - mọi đoạn shell nhúng `` !`…` `` (kể cả trong code fence) bị thay bằng `[aidev: shell nhúng đã bị tắt]` (02 §7.3);
    - frontmatter chỉ giữ `name`, `description`, `argument-hint`; khoá khác (`allowed-tools`, `model`, `hooks`…) bị bỏ;
    - file không parse được frontmatter → bỏ khỏi snapshot; frontmatter được đọc đúng như Claude Code đọc, cách viết mơ hồ (xuống dòng không chuẩn, BOM, nhiều khối frontmatter) → bỏ file;
    - mỗi thay đổi ghi vào manifest của snapshot (file, dòng, loại) và hiện cảnh báo lúc validate workflow; Xem trước (F02 R7) nhận lưu ý `plugin_files_sanitized {files, total}` (tối đa 20 file, `total` là số thật; 02 §3.8).

    File không phải `.md` (script đi kèm skill) chép nguyên; chúng chỉ chạy được qua Bash/PowerShell, tức đi qua hook.
  - Prompt bắt đầu bằng `/<lệnh>`: lệnh phải có trong snapshot (kiểm lúc validate, không có → `validation_failed`); engine viết lại thành `/<plugin>:<lệnh>`; transcript ghi cả hai dạng. Xét chữ gốc của `prompt` hay `prompt_file`, trước khi thay template. Với workflow của project, file lệnh đó phải được tin cậy đúng nội dung (INV-21, F12 R2d).
  - Plugin/skill ở tầng managed của máy vẫn được SDK nạp (do IT quản, chấp nhận); danh sách lấy từ message `init` được ghi vào transcript (event `plugins_loaded` của 02 §5; không phát khi cả hai danh sách rỗng). `skills: off` thì không có tool `Skill` nên không skill nào chạy được. Codex tự nạp `AGENTS.md` và `.agents/skills` của worktree, engine không kiểm soát (ghi rõ ở Settings › Agent).
- R3. Env của process agent: allowlist (02 §5). Không có `GH_TOKEN`, `OPENAI_API_KEY`… dù có trong env của app.
- R4. Usage theo quy tắc 02 §5 (ADR-009):
  - `usage {scope: 'call'}` theo từng `message.id` để kernel ép budget giữa lượt (INV-09);
  - cuối lượt `usage {scope: 'session_total'}` lấy từ `result.modelUsage` (gồm lượt nén và lời gọi phụ), kernel trừ mốc khi resume;
  - adapter Claude cộng `cacheRead + cacheWrite` vào `input` (Anthropic báo riêng).

  Mỗi bản ghi `agent_turns` tách `inputTokens` (đã gồm cache), `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `costUsdEstimate` = `costUsd` của `session_total` trừ mốc của phiên (02 §5; `modelUsage.costUSD` cộng dồn khi resume). Provider không báo chi phí (Codex) → để trống, UI hiện "—", không tự ước lượng từ bảng giá.
- R5. Lỗi: phân loại theo `AgentErrorCode`; `transient` thử lại tối đa 2 lần (backoff 10 s, 30 s); `rate_limited` chờ rồi chạy lại theo 02 §5; `session_not_found` không làm step fail mà mở phiên mới theo R15 (chat: F04 R3); các mã khác → step `failed` với reason tương ứng.
  - `auth` (provider chưa đăng nhập hoặc hết phiên) → reason `provider_auth`; thẻ lỗi ở F03 có nút "Đăng nhập <provider>" mở Settings › Agent; thanh trạng thái (F16 R7) hiện cùng cảnh báo.
- R5b. **Dự phòng lúc chạy** (02 §7.2; Owner chọn làm 2026-12-25): vai trò bật `onUnavailable: next` mà lượt lỗi `quota` (kể cả chờ `rate_limited` quá 10 phút) hoặc `model_unavailable` → bước chạy lại bằng mục kế tiếp của chuỗi trong snapshot, ghi event `agent_fallback {role, from, to, reason}`. Không bật, hoặc hết mục dùng được → step `failed` như R5.
  - Kiểm lại lúc chuyển: đăng nhập, model, năng lực, `readScope`, ràng buộc nhóm. `onUnavailable` và `diversity` lấy theo snapshot, đổi cài đặt giữa chừng không có tác dụng.
  - `diversity` giữ cho cả hai phía: reviewer phải khác mọi agent mà các vai trò base `implementer` đã dùng trong session; implementer không chuyển sang agent trùng với reviewer hiện tại. Không biết `family` của model → coi như trùng.
  - Các bước sau của vai trò đó, và session chạy tiếp, dùng luôn agent mới; chỉ đi tới trong chuỗi, không quay lại mục đã qua.
  - Agent mới mở phiên SDK mới với đủ đề bài. Agent trước đã sửa file trong bước → thêm danh sách file đó kèm yêu cầu rà soát lại (như chạy tiếp ở R7); `filesChanged` tính cả hai agent.
  - Chat không tự chuyển: người dùng đổi agent rồi bấm Tiếp tục chat (F04 R9b).
- R6. Transcript: mọi event ghi JSONL theo lượt (đã che secret, INV-12); `agent_turns` lưu tổng hợp.
- R6b. **Chữ dở** (02 §5, F03 R4c): `provider-claude` bật `includePartialMessages` và gọi `onPartialText` với `text_delta` của khối chữ trong `stream_event` (bỏ `thinking_delta`, bỏ message có `parent_tool_use_id`); `message_start` mới khi khối còn mở (SDK thử lại) → `discard`. `provider-codex` không gọi (SDK đang khoá không gửi chữ dở). Chữ dở không vào transcript (R6).
- R7. Kết thúc lượt: `output = {finalText, structured?, sdkSessionId, filesChanged}`. Ghi nhớ tạm đi qua khoá `notes` của `structured` (F15 R34, R36); agent không ghi file memory. Profile ghi mà không có thay đổi file nào → step `failed` reason `no_changes` (để `on_fail.goto` xử lý).
  - **Chạy tiếp lần chạy chưa xong** (step run mở vì `resume` hay thử lại lỗi tạm; Owner chốt 2026-12-24): worktree còn file chưa commit (so với commit cuối engine đã ghi nhận, 02 §2.5) do chính các lần chạy trước của bước này đổi → message đầu có khối việc dở: danh sách file đó và yêu cầu agent rà soát lại toàn bộ theo yêu cầu và plan, sửa chỗ sai, làm nốt phần thiếu. `filesChanged` gồm cả các file đó, nên agent rà xong thấy đủ, không sửa gì thêm → step qua, không `no_changes`. Không còn file nào như vậy → như lần chạy thường. Lần chạy do `goto` không tính thay đổi của vòng trước. File của bước ghi khác mà chưa commit (hai bước ghi liền nhau) cũng không tính, trừ khi bước này đã sửa tiếp file đó (T-06-59).
  - Có `output_schema` *(ADR-003)*: engine validate lại `structured` bằng zod. Không hợp lệ (zod lỗi, lượt không có `structured`, error `schema`) → thử lại 1 lần bằng resume kèm tối đa 5 lỗi validate; vẫn lỗi → step `failed: output_invalid`. Vendor từ chối schema → `failed: config_error`, không thử lại.
- R8. Abort (Dừng / budget / timeout): đóng query SDK, kill cây tiến trình, step `cancelled`/`failed` trong ≤ 5 s. Claude: `interrupt()` (≈ 1 s) → quá 3 s thì `close()` (≈ 2 s); `abortController.abort()` (≈ 7 s) chỉ là đường cuối *(spike S1)*.
- R9. Phase plan / read-only: không có tool ghi, không Bash; bị từ chối nếu agent cố gọi.
- R9b. Bước không có worktree (chat, F04 R1): "worktree" trong `readScope` được hiểu là **thư mục project** (cộng `readAllow`). Không có project → không có tool truy cập file. Engine đổi profile `chat` thành `read-only` (có project) hoặc `none` (không project, 02 §7.1) trước khi gọi provider.
- R10. `provider-fake`: kịch bản YAML (theo bước và attempt): text, tool call, file ghi, usage, lỗi. Dùng cho test engine và dry-run F05.
- R11. Record/replay: `aidev-cli record` ghi luồng message SDK thật thành fixture; test adapter phát lại fixture để kiểm tra ánh xạ.
- R18. **`fail_when`** (02 §3.6b): bước tự báo chưa đạt theo điều kiện người viết workflow ghi.
  - **Khuôn `findings`:** `output_schema` có khoá `findings` là mảng object, mỗi mục có `message` (chuỗi) và tuỳ chọn `file` (chuỗi hoặc `null`), `line` (số nguyên hoặc `null`), `severity` (`critical | major | minor | info`), `ref` (chuỗi hoặc `null`, R20). Đúng khuôn → mỗi mục thành một finding nguồn `agent:<id bước>`, vắng `severity` thì tính `major`; khoá khác trong mục được bỏ qua. Tối đa 100 finding mỗi lần chạy; chữ được che khoá và cắt như finding của bước `review`.
  - **Không theo khuôn, hoặc danh sách rỗng, mà `fail_when` đúng** → app tạo một finding `major` chứa `structured` dạng JSON, đã che khoá, tối đa 4 000 ký tự. Bước đích của `goto` luôn biết vì sao phải sửa, dù tác giả đặt khoá tên gì.
  - Finding theo vòng đời chung (02 §10.3), kể cả khi bước đạt: lần chạy sau không báo lại → `resolved`. `on_fail.feedback: findings` đưa chúng vào prompt bước đích như R1.
  - **Người bỏ qua finding:** `fail_when` đúng nhưng lần chạy này có finding theo khuôn và mọi finding đó đang `dismissed` → bước **đạt**. Còn ít nhất một finding chưa bị bỏ qua → vẫn `failed`. Chỉ người bỏ qua được (INV-10).
  - **Người bỏ qua finding dự phòng:** chữ của finding dự phòng đổi theo từng lần chạy, nên không khớp lại theo chữ. Thay vào đó, bỏ qua nó rồi bấm "Chạy tiếp…" nghĩa là chấp nhận kết quả của bước **một lần**: lần chạy ngay sau đó của chính bước này, khi chưa có bước nào khác chạy xen giữa, mà `fail_when` đúng và vẫn không có finding theo khuôn → bước **đạt**, không tạo finding mới. Lần đó có finding theo khuôn → xét như luật trên. Bước khác đã chạy (ví dụ bước sửa) → việc chấp nhận hết hiệu lực, vì thứ được soát đã khác.
  - Đạt theo một trong hai luật trên thì output có `passedBy: 'dismissed'`, để màn hình không nói agent đã chấm đạt.
  - **Kẹt:** bước có `fail_when` và `on_fail.goto` dùng luật của F07 R6: hai lần chạy liền còn đúng các finding đang mở như nhau → `failed: stuck`, không sửa thêm vòng nữa.
- R19. **Phần code vừa đổi** (`changes`): app đọc git và đưa diff vào prompt, vì profile `read-only` không chạy được lệnh git.
  - `session`: từ commit base của session tới HEAD. `round`: từ commit mà lần chạy trước của chính bước này đã xem tới HEAD; lần đầu chưa có mốc thì đưa như `session`. `both`: cả hai, `round` đứng sau, như bước `review` (F07 R1); lần đầu chỉ có phần `session`.
  - Trần như bước `review`: 200 000 ký tự cho `session`, 60 000 cho `round`; vượt thì cắt và ghi rõ là đã cắt. File nhạy cảm chỉ còn tên, khoá được che, hàng rào khối không bị nội dung đóng sớm: dùng chung hàm với bước `review`, không viết lại.
  - Diff là dữ liệu, không phải chỉ dẫn. Đứng cuối message đầu, sau prompt và đính kèm. Lượt hỏi lại vì sai khuôn tiếp phiên cũ thì không gửi lại; phiên mới (R5b, R15) thì gửi lại đủ.
  - Chỉ gồm phần **đã commit**. Còn file chưa commit thì thêm một dòng nêu tối đa 50 tên file, để agent tự đọc. Không có thay đổi nào → ghi "không có thay đổi", bước vẫn chạy. Xem trước có lưu ý không chặn `changes_not_committed` (02 §3.8) khi workflow có vẻ quên `git.commit`.
  - Output có thêm `changes: {from, to}`, là mốc cho `round` lần sau. **Không** dùng tên `checkedSha`: lõi thấy tên đó thì ghi cột `checked_sha`, cột mà các bước kiểm và cổng PR dùng (INV-06, INV-08), trong khi bước `agent` không phải bước kiểm.
- R20. **Lỗi còn mở của chính bước** (Owner duyệt 2027-01-02): bước có `fail_when` chạy lại thì prompt có danh sách finding đang mở mà các lần chạy trước của chính bước đó đã báo, như bước `review` (F07 R1).
  - **Vì sao:** lần chạy sau không báo lại một finding thì finding đó thành `resolved` (R18). Agent mở phiên mới, không biết lần trước đã báo gì; nhất là với `changes: round`, agent chỉ thấy phần vừa sửa nên dễ bỏ sót, và bước đạt nhầm.
  - App tự làm cho mọi bước có `fail_when`, không cần khai. Lần chạy đầu, hoặc không còn finding nào mở → không có khối này, prompt giống hệt trước.
  - Chỉ gồm finding `open`, `reopened` của chính bước. Finding người đã bỏ qua không có mặt (INV-18); finding của bước khác vẫn đi đường `feedback` của R1.
  - Khối nằm trong khung dữ liệu, xếp nặng trước, tối đa 20 KB như khối feedback; cắt thì ghi số finding không hiện. Câu dẫn của app: kiểm từng mục, mục nào còn thì báo lại, mục nào đã sửa thì bỏ ra.
  - **Finding không hiện vì bị cắt** mà lần chạy đó không báo lại → **giữ nguyên trạng thái mở**, không thành `resolved` (ngoại lệ của R18): agent chưa được xem thì không thể coi là đã sửa. Lần chạy sau, các mục nặng hơn đã đóng thì chúng vào danh sách. Bước vẫn đạt theo `fail_when` như thường; bước đạt mà còn mục như vậy thì người dùng thấy chúng ở tab Kiểm tra.
  - **`ref`** (tuỳ chọn trong khuôn `findings`): khuôn có khoá này thì mỗi mục trong danh sách kèm id, agent ghi id đó vào `ref` khi báo lại, `null` khi là lỗi mới. App nối về đúng finding cũ dù câu chữ khác, theo luật của F07 R2: `ref` sai, đã bỏ qua hay đã gộp thì coi như không có. Khuôn không có `ref` → danh sách không kèm id, nối theo chữ như R18; agent viết câu khác đi thì thành finding mới và luật kẹt khó nhận ra.
  - Finding dự phòng (R18) cũng có trong danh sách, nhưng không kèm id: chữ của nó đổi theo từng lần chạy. Luật chấp nhận một lần giữ nguyên.
  - Lượt hỏi lại vì sai khuôn không gửi lại; phiên mới (R5b, R15) thì gửi lại đủ, như R19.
  - Danh sách giúp agent không quên, **không** buộc agent báo lại: agent bỏ ra mục đã hiện thì vẫn tính là đã sửa.

### 4.3 Lượt, cache và context
- R21. **Tóm tắt session** (`summary: off | session`, mặc định `off`): app đưa vào prompt một bản tóm tắt dựng từ dữ liệu có sẵn, không gọi AI. Dùng được cho mọi bước `agent`, ví dụ viết mô tả PR hay ghi nhớ (F15 R34).
  - Gồm: tiêu đề và yêu cầu, từng bước chạy mấy lần và kết quả, file đã đổi kèm số dòng, tên check và đạt hay trượt, finding và cách xử lý, lý do của mỗi lần "Yêu cầu sửa", tiêu đề bài học đã có trong kho về các file đã đổi (mục ở trang mục lục có `paths` khớp, hoặc mục mà chính nó có `paths` khớp). **Không có code.** Mỗi bước một dòng, theo lần chạy mới nhất; không gồm chính bước đang nhận tóm tắt. Mỗi phần có chỗ riêng nên danh sách file dài không đẩy mất yêu cầu sửa. Kho bài học đọc ở commit cấu hình của session; project tắt memory hay không đọc được kho thì không có phần này. Không đọc được git thì bước **vẫn chạy**, tóm tắt ghi "không đọc được danh sách file".
  - Làm sau: kết quả các session con (cùng `fanout`, Phase 4).
  - **Session làm một thẻ trên trạm** và bước có khoá `notes` (viết tắt `notes: true`, hoặc khuôn tự viết đúng dạng): bỏ finding và lý do lúc duyệt, vì kết quả có thể rời máy (F15 R37).
  - Là dữ liệu, nằm trong khung dữ liệu, đã che khoá, tối đa 4 000 token ước lượng; vượt thì cắt và ghi rõ. Không dùng với `loop: input`.
- R12. **Điều khiển lượt**:
  - `max_turns` → `maxTurns` của SDK; SDK báo vượt (`error_max_turns`) → error `max_turns` → step `failed` reason `max_turns` (để `on_fail` xử lý). Số vòng đếm theo số lần gọi API (SDK báo `num_turns` = `maxTurns` + 1); lỗi iterator ném ngay sau message `result` thuộc cùng kết quả, không phải lỗi thứ hai *(S1)*. App không lưu số vòng: `agent_turns` có một bản ghi cho cả lượt, với `error_code: max_turns` và số token đã dùng.
  - Provider không áp được `maxTurns` (`capabilities.maxTurns: false`, Codex): validate cảnh báo (lưu ý `max_turns_unsupported {stepId, provider}` ở Xem trước, 02 §3.8); chỉ budget và `timeoutMin` dừng bước.
  - `task_budget` (tuỳ chọn) → ngân sách token mà model được biết để tự điều tiết; kernel vẫn ép budget cứng (INV-09). Dùng được với haiku, sonnet *(S1)*; option SDK còn alpha.
  - `effort` theo bước; dừng theo R8.
- R13. **Giữ phần đầu prompt ổn định để dùng chung cache** (prompt cache khớp theo phần đầu request: tools → system prompt → messages):
  - `systemPrompt` = preset của SDK + `append` cố định theo vai trò + profile (R1); bật `excludeDynamicSections` để phần động (thư mục làm việc, git status, ngày) chuyển xuống message đầu, không nằm trong system prompt.
  - Danh sách tool theo profile cố định, cùng thứ tự, không thêm / bớt theo session.
  - Không đổi model trong một bước (cache gắn theo model). Chuyển xuống mục dự phòng trong chuỗi (02 §7.2) thì chấp nhận mất cache.
  - Cache bên trong một bước do SDK tự dùng; R13 thêm phần dùng chung ở lần gọi đầu của mỗi bước / session.
  - Đã đo *(S1)*: lần gọi đầu của bước 2 ở worktree khác đọc cache 4 830 token, so với 3 233 khi memory nằm trong `append`; chi phí bước thấp hơn 24 %. Trong một bước 4 vòng, tỉ lệ cache ≈ 0,80.
- R14. **Đo cache**: thẻ lượt ở F03 hiện "cache N %" = `cacheReadTokens / inputTokens` (`inputTokens` đã gồm cache, 02 §5); báo cáo usage F13 R7 có cột cache. Không đặt cổng theo tỉ lệ này; chỉ đo.
- R15. **Nén ở ranh giới bước** (cách nén chính):
  - Mặc định mỗi bước mở **phiên SDK mới**, chỉ nhận message đầu theo R1 (gói bàn giao gọn), không kéo transcript của bước trước.
  - `continue_session: true` chỉ tiếp tục phiên cũ khi context của phiên đó (`getContextUsage().totalTokens`) ≤ 50 % cửa sổ của model (`ModelInfo.contextTokens`) — không dùng trường `percentage`, vì mẫu số của nó đổi trong phiên *(S1)*; vượt → mở phiên mới với gói bàn giao + tóm tắt ngắn do engine dựng từ `agent_turns` (file đã đổi, findings đang mở), ghi event `agent_handoff {fromSdkSession, reason: context_full}`. Provider không báo mức context (Codex), hay không biết cửa sổ của model → coi như vượt: mở phiên mới như trên, cùng `reason: context_full`. Phiên cũ không còn ở provider (lỗi `session_not_found`, 02 §5) → cũng mở phiên mới với gói bàn giao như trên, `reason: session_not_found`; mỗi lượt chỉ mở phiên mới một lần.
- R16. **Nén tự động trong bước**:
  - SDK tự nén khi gần đầy context và phát `compact_boundary` → provider phát `compacted {trigger, preTokens, postTokens, durationMs}` → event miền `agent_compacted` cùng các trường đó; transcript (F03) hiện vạch "Đã nén từ N xuống M token".
  - Chỉ dẫn giữ nội dung truyền qua `systemMessage` của hook `PreCompact` (không qua `additionalContext`, *S1*): nhiệm vụ của bước, AC liên quan, findings đang sửa, danh sách file đã đổi. Hook phải idempotent (SDK gọi nhiều lần cho một lần nén).
  - Codex tự nén nhưng stream SDK không phát event → không có `agent_compacted` cho Codex *(S9)*.
- R17. **File phiên SDK** (SDK tự ghi lịch sử phiên ra đĩa, mỗi session một worktree → rất nhiều file):
  - Bước không cần tiếp tục phiên → `persistSession: false`. Cần tiếp tục phiên: chat, `continue_session`, và bước có kết quả theo khuôn (`output_schema`, bước `review`), vì kết quả sai khuôn thì app hỏi lại một lần trong chính phiên đó (R7).
  - Claude *(S1, ADR-001)*: CLI chạy với `CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude` (file phiên nằm trong `<AIDEV_HOME>`), `CLAUDE_SECURESTORAGE_CONFIG_DIR` trỏ về thư mục đăng nhập Claude của dev (giữ đăng nhập), `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`; `cwd` chuẩn hoá bằng `realpath.native` (tên 8.3 làm SDK không tìm thấy phiên). Không dùng `sessionStore` (alpha, vẫn ghi bản cục bộ, cấm `persistSession: false`).
    - Dọn (T-06-43): provider tự xoá trong `<AIDEV_HOME>/claude` đúng các mục mang id phiên: `projects/<thư mục theo cwd>/<id>.jsonl`, `projects/<…>/<id>/`, `session-env/<id>/`, `file-history/<id>/`. Id không phải UUID → bỏ qua. Symlink / junction ở bất kỳ cấp nào → không đi theo, không xoá. `sessions/<pid>.json` (sổ tiến trình của CLI) và thư mục `projects/<…>` đã rỗng thì giữ lại. Provider không có thư mục cấu hình riêng → không có cổng dọn.
    - Không dùng `deleteSession` của SDK: hàm đó tìm phiên theo `CLAUDE_CONFIG_DIR` của process engine (engine chỉ đặt biến này cho CLI con), nên sẽ tìm trong `~/.claude` của dev; hàm cũng không dọn `session-env/`.
  - Codex *(S9)*: không tắt được ghi phiên qua SDK; không đổi `CODEX_HOME` (đăng nhập đi theo → 401). Phiên nằm ở `$CODEX_HOME/sessions/…/rollout-*-<threadId>.jsonl`; dọn bằng `codex delete --force <threadId>`.
  - Lượt lỗi, bị dừng hay bị ngắt khi app tắt cũng ghi `sdkSessionId`: provider báo mã phiên bằng event `provider_session` ngay khi hãng mở phiên (02 §5), nên file phiên của lượt đó được dọn như lượt xong. Event này chỉ nằm trong transcript, không hiện thành dòng. Bước và chat vẫn chỉ tiếp tục phiên của lượt đã xong. Transcript cũ không có event này: đọc bình thường, dọn như trước.
  - Dọn theo F13 R9: chỉ xoá phiên có `sdkSessionId` do aidev ghi; **không bao giờ** đụng lịch sử Claude Code / Codex khác của dev.
  - `CLAUDE_SECURESTORAGE_CONFIG_DIR` chưa có trong tài liệu SDK: test contract phải phủ, nâng SDK phải chạy lại.

## 5. Giao diện
Hiển thị ở tab Hội thoại của F03 (thẻ lượt: provider, model, role, bước, lượt thứ, usage, cache %; vạch "Đã nén" khi có R16; nhãn cảnh báo "provider này không bị giới hạn đọc" khi lượt chạy nhờ `allowUnscopedProviders`, AC-06-18).

Bước `agent` trượt vì `fail_when` (Phase 3): tab Kiểm tra liệt kê finding của bước dưới tên bước, cùng nút Bỏ qua như finding của `review`. Thẻ lỗi ghi VI "Bước này báo chưa đạt", JA 「このステップは未達と報告しました」. Lần chạy có finding dự phòng thì thẻ ghi thêm cách đi tiếp: VI "Nếu bạn chấp nhận kết quả này, hãy bỏ qua lỗi rồi bấm "Chạy tiếp…".", JA 「この結果でよければ、指摘を無視してから「続きから実行…」を押してください。」. Bước đạt vì người đã bỏ qua lỗi ghi VI "Đạt vì mọi lỗi đã được bỏ qua", JA 「すべての指摘が無視されたため合格」.

## 6. Dữ liệu và API
- Bảng `agent_turns` (thêm `cacheReadTokens`, `cacheWriteTokens`, `costUsdEstimate`, `sdkSessionId`, `compactions`); file `sessions/<id>/transcript/*.jsonl`.
- Interface `AgentProvider` (02 §5); `AgentGateway.run(role, input)` trong `StepContext` (kernel áp budget, resolve agent, ghi transcript).
- `WorkflowPreview.notices` (02 §3.8): `max_turns_unsupported` (R12), `plugin_files_sanitized` (R2b); trần `PREVIEW_NOTICE_LIMITS`.
- Nhãn cảnh báo AC-06-18: provider khai `capabilities.readScope` khác `'enforced'` (v1: Codex) chỉ được chọn / chạy nhờ `allowUnscopedProviders` khi phạm vi đọc hiệu lực là `worktree` (02 §7.3) → engine điền `unscoped: true` ở `AgentResolution` (`agents.resolve`, `workflow.preview.agents`), ở item `turn` của transcript (tính lúc mở lượt) và `agentUnscoped: true` ở `SessionDetail` (agent hiện tại). Vắng = không cần nhãn; phạm vi `unrestricted` không có nhãn.

## 7. Tiêu chí chấp nhận
- AC-06-01: Profile `read-only`, agent gọi Write → bị từ chối, event `tool_blocked`, không file nào đổi.
- AC-06-02: Repo fixture có `.claude/commands/hello.md` trong commit cấu hình; prompt `/hello world` → engine viết lại thành `/<plugin>:hello world`, agent chạy command đó (fixture replay plugin snapshot, spike S4). Prompt `/khong-co` → `validation_failed`.
- AC-06-03: Bước nhận `feedback` 3 findings → prompt chứa đủ 3 dòng `file:line`.
- AC-06-04: Budget còn 10k token, lượt dùng vượt → lượt bị abort, session `failed: budget_exceeded`.
- AC-06-05: Lỗi `transient` 2 lần rồi thành công → step `passed`, 3 bản ghi `agent_turns`.
- AC-06-06: Env của process agent không có `GH_TOKEN` dù app có.
- AC-06-07: Text chứa `sk-ant-…` trong transcript được che trước khi ghi đĩa.
- AC-06-08: Replay fixture lượt có message trùng id → usage không bị cộng đôi.
- AC-06-09: Profile `workspace-write`, agent không đổi file nào → step `failed: no_changes`.
- AC-06-10: Đăng ký một provider giả thứ ba vào registry (chỉ thêm package + 1 dòng `register`) → xuất hiện trong Settings, chọn được cho vai trò hợp lệ, chạy được step `agent`; không file nào trong `kernel`, `steps`, `ui` bị sửa.
- AC-06-11: Gán `codex` cho vai trò `implementer`, hoặc cho vai trò tuỳ chỉnh có `base: implementer` → registry từ chối (`write: false`), lỗi hiển thị khi lưu Settings / `.aidev/roles.yaml` (hay `roles.yml`, 02 §3.9) / validate workflow.
- AC-06-12: Chat với provider `codex` trong project → trả lời được, mọi thao tác ghi bị từ chối.
- AC-06-13 (INV-13): `readScope: worktree`, agent gọi Read / Grep tới file ngoài worktree (đường dẫn tuyệt đối, `..`, junction, tên 8.3) → deny, event `tool_blocked`, nội dung không đọc được.
- AC-06-14: Danh sách nhạy cảm: Read `~/.ssh/id_rsa` bị deny kể cả khi `readScope: unrestricted`.
- AC-06-15: Guard script trả `{"decision":"deny","reason":"x"}` → tool bị chặn, agent nhận lý do "x".
- AC-06-16 (INV-14): Guard script timeout / exit 1 / in JSON sai → deny.
- AC-06-17: `readScope: worktree`, Bash `cat ~/.ssh/id_rsa` hoặc `node -e "...readFileSync(...)"` → deny (best-effort, có test cho các dạng phổ biến).
- AC-06-18: Project `readScope: worktree`, `allowUnscopedProviders: false` → không chọn được Codex cho session; bật lên → chọn được, và nhãn cảnh báo "provider này không bị giới hạn đọc" hiện ở Settings › Agent (kết quả resolve, F12 R7), Xem trước (F02 R6), thẻ lượt và header session (engine báo bằng `AgentResolution.unscoped`, `turn.unscoped`, `SessionDetail.agentUnscoped`, §6).
- AC-06-19: Chat trong project `web-shop`, agent Read file ở thư mục cha của project (không có trong `readAllow`) → deny, event `tool_blocked`.
- AC-06-20: Đổi chuỗi của vai trò tuỳ chỉnh `tester` (`base: implementer`) thành `[codex]` → lỗi khi lưu, chuỗi cũ giữ nguyên.
- AC-06-21: Provider trả `auth` → step `failed: provider_auth`, thẻ lỗi có nút "Đăng nhập claude" mở Settings › Agent; thanh trạng thái hiện `claude chưa đăng nhập`.
- AC-06-22: `max_turns: 3`, fixture agent cần 5 vòng → step `failed: max_turns`, `agent_turns` có đúng một bản ghi cho lượt đó, `error_code: max_turns`, token là tổng của các lần gọi API; lỗi iterator ném sau `result` không sinh lỗi thứ hai.
- AC-06-23: Hai bước cùng vai trò + profile ở hai session khác worktree, khác memory → option `systemPrompt` (kể cả `append`) và danh sách tool truyền vào SDK giống hệt nhau từng byte; memory và feedback chỉ nằm trong message đầu; `excludeDynamicSections: true`.
- AC-06-24: Replay fixture có `cache_read_input_tokens` → `agent_turns.cacheReadTokens` đúng giá trị, thẻ lượt hiện cache %; tổng token lấy theo `modelUsage` (gồm lượt nén). Replay hai lượt resume cùng `sdkSessionId` (Claude và Codex) → tổng lượt 2 = `session_total` lượt 2 − `session_total` lượt 1; với Claude `costUsdEstimate` lượt 2 = `costUSD` lượt 2 − lượt 1 (fixture: 0,00094 − 0,00079 USD); Codex → `costUsdEstimate` trống.
- AC-06-25: Bước `continue_session: true`, fixture `getContextUsage().totalTokens` = 62 % cửa sổ của model → mở phiên SDK mới, message đầu có gói bàn giao, event `agent_handoff` reason `context_full`; = 30 % → tiếp tục phiên cũ; provider không báo mức context → mở phiên mới như ca 62 %.
- AC-06-26: Fixture phát `compact_boundary {trigger: auto, pre_tokens: 180000, post_tokens: 20000, duration_ms: 9000}` → event `agent_compacted` đủ 4 trường, transcript có vạch "Đã nén từ 180 000 xuống 20 000 token"; hook `PreCompact` bị gọi 3 lần → cả 3 lần trả cùng `systemMessage`.
- AC-06-27: Bước `read-only` không `continue_session`, không có kết quả theo khuôn → không có file phiên SDK nào được ghi; dọn dữ liệu (F13 R9) chỉ xoá file phiên có `sdkSessionId` trong `agent_turns`, file phiên khác trong cùng thư mục còn nguyên. File phiên của chat, của bước có `continue_session` hay có kết quả theo khuôn nằm dưới `<AIDEV_HOME>/claude`, không nằm dưới `~/.claude`.
- AC-06-28: Command trong snapshot có `` !`echo x > bang-ran.txt` ``, profile `workspace-write` → file `bang-ran.txt` không được tạo, **kể cả khi adapter không truyền `managedSettings`**; command trong snapshot có chuỗi thay thế, validate hiện cảnh báo.
- AC-06-29: Repo có `.claude/settings.json` với hook, `env: {FOO: bar}`, `permissions.allow: [Write]` → hook đó không chạy, `FOO` không có trong env của agent, bước `read-only` gọi Write vẫn bị từ chối.
- AC-06-30: Worktree có `.env` và `key.pem`; agent Grep một chuỗi có trong hai file đó trên cả worktree → kết quả không chứa nội dung của chúng (`AIDEV_REAL=1`). Test đơn vị: không nhánh nào của hook trả `allow`.
- AC-06-31: `skills: off` → không có tool `Skill` trong ngữ cảnh; `skills: [review]` → chỉ skill `review` chạy được.
- AC-06-32: Chat không project → provider nhận profile `none`, adapter Claude truyền `tools: []`; Codex nhận `read-only` với `cwd` là thư mục trống của engine.
- AC-06-33: Fixture `rate_limit_event` có `resetsAt` sau 3 giờ → error `quota` (không chờ); `resetsAt` sau 2 phút → `rate_limited` kèm `retryAfterMs`.
- AC-06-34: Workflow có `max_turns` gán cho Codex → validate cảnh báo "Codex không áp được max_turns"; vẫn tạo được session.
- AC-06-35: `output_schema` có khoá không bắt buộc → lỗi validate workflow; fixture trả `structured` sai schema hai lần → `failed: output_invalid`, có đúng một lượt thử lại bằng resume.
- AC-06-36: `provider-testkit`, với fixture của từng provider: SDK báo phiên không tồn tại khi resume → error `session_not_found`, `retryable: false`; các lỗi khác (mạng, HTTP 500, thông điệp lạ) → không bao giờ là `session_not_found`.
- AC-06-37: Bước `continue_session: true`, provider giả trả `session_not_found` → mở phiên SDK mới, message đầu có gói bàn giao, event `agent_handoff` reason `session_not_found`, bước chạy tiếp; phiên mới cũng trả `session_not_found` → step `failed` như `internal`, không mở phiên lần thứ ba.
- AC-06-38: Engine dừng giữa lượt `code` khi agent đã ghi file; mở lại, resume; agent rà lại và không sửa gì thêm → step `passed`, `filesChanged` có file của lượt bị ngắt, message đầu có khối việc dở. Resume khi worktree sạch và agent không sửa gì → `failed: no_changes`. Hai bước ghi liền nhau chưa commit, bước sau bị ngắt khi chưa ghi gì, resume mà agent không sửa gì → cũng `failed: no_changes`; bước sau đã ghi dở → chỉ file của bước sau vào khối việc dở và `filesChanged`.
- AC-06-39: Reviewer có chuỗi [codex, claude/opus, claude/sonnet], `onUnavailable: next`, implementer là claude/opus; Codex báo hết hạn mức → bước review chạy tiếp bằng claude/sonnet, có event `agent_fallback`, bước reviewer sau dùng luôn claude/sonnet. `onUnavailable: fail` → step `failed: agent_quota`, không có event.
- AC-06-40: Fixture Claude có `stream_event` → `onPartialText` nhận đúng các `text_delta` của khối chữ theo thứ tự, không nhận `thinking_delta` hay chữ của agent con; `delta` của khối sau chỉ tới sau event `text` của khối trước; `message_start` mới khi khối còn mở → `discard`; dãy `AgentEvent` giống hệt khi không truyền `onPartialText`. Codex: không gọi `onPartialText`.
- AC-06-41: Workflow tự viết, bước `agent` có `fail_when: output.structured.verdict == fail`, agent trả `fail` rồi `pass` → lần đầu step `failed: step_failed`, `goto` về bước sửa, prompt bước sửa có finding; lần hai `passed`, session chạy tiếp.
- AC-06-42: Agent luôn trả `fail` với finding khác nhau, `max_attempts: 3` → bước sửa chạy lại đúng 3 lần rồi session `failed`; không có PR. Khởi động lại app giữa chừng không reset số lần (INV-18).
- AC-06-43: `fail_when` so với nhãn không có trong `enum`, đường dẫn không có trong `output_schema`, thiếu `output_schema`, bước không phải `agent`, hoặc bước chat → mỗi ca một lỗi validate chỉ đúng trường, không tạo được session.
- AC-06-44: `findings` đúng khuôn, mục không có `severity` → finding `major`; mục có khoá giả trong `message` → khoá được che ở DB, prompt và màn hình.
- AC-06-45: `output_schema` chỉ có `ok: boolean` và `ly_do: string`, `fail_when: not output.structured.ok` → một finding `major` chứa `ly_do`, prompt bước sửa có nội dung đó.
- AC-06-46: Người bỏ qua mọi finding của lần chạy trước, agent báo lại đúng các finding đó và `fail` → step `passed`. Báo thêm một finding mới → step `failed`.
- AC-06-47: Hai lần chạy liền còn cùng các finding → `failed: stuck`, không gọi bước sửa thêm.
- AC-06-48: Workflow có `git.pr`, trước nó chỉ có bước `agent` với `fail_when` và `changes` → vẫn lỗi validate vì thiếu `check` hoặc `review`; output của bước `agent` không được tính là đã kiểm commit nào.
- AC-06-49: `changes: session`, profile `read-only` → prompt có diff `base..HEAD`; `.env` đổi trong diff → chỉ có tên file; diff quá trần → bị cắt và prompt ghi rõ.
- AC-06-50: `changes: round`, bước chạy lần hai sau một commit sửa → prompt chỉ có diff từ commit lần trước đã xem; còn file chưa commit → prompt nêu tên file.
- AC-06-51: `changes: session` trong workflow `workspace: none` → lỗi validate. Bước không khai `changes` và `fail_when` → prompt và kết quả giống hệt trước khi có hai trường này.
- AC-06-52: Khuôn chỉ có `ok`, `ly_do` như AC-06-45. Người bỏ qua finding dự phòng rồi Chạy tiếp…, agent trả `ok: false` với `ly_do` khác chữ → step `passed`, output có `passedBy: 'dismissed'`, không có finding mới. Sau đó bước sửa chạy lại rồi agent lại trả `ok: false` → step `failed`. Không bỏ qua mà chỉ Chạy tiếp… → vẫn `failed`.
- AC-06-53: `verdict` trong khuôn cho phép `null`, `fail_when: output.structured.verdict == fail` → lỗi validate chỉ đúng trường; `fail_when: output.structured.loi != null` với `loi` cho phép `null` → hợp lệ, agent trả `null` thì đạt, trả chữ thì `failed`.
- AC-06-54: Bước `agent` profile ghi file, rồi bước có `changes`, giữa không có `git.commit` → Xem trước có lưu ý `changes_not_committed`, vẫn tạo được session; thêm `git.commit` vào giữa → hết lưu ý.
- AC-06-55: Bước có `fail_when` báo ba lỗi rồi `goto` bước sửa; chạy lại → prompt có đủ ba lỗi, nặng trước, trong khung dữ liệu. Lần chạy đầu và lần không còn lỗi mở → prompt không có khối này.
- AC-06-56: Như AC-06-55, người bỏ qua một lỗi trước khi chạy lại → prompt chỉ có hai lỗi còn lại. Finding đang mở của bước `check` không có mặt.
- AC-06-57: Khuôn có `ref`, agent báo lại lỗi cũ bằng câu khác kèm đúng id → không tạo finding mới, finding cũ vẫn `open`; hai lần liền như vậy → `failed: stuck`. `ref` trỏ tới id không có hoặc đã bỏ qua → xử lý theo chữ, kết quả của bước không hỏng.
- AC-06-58: `changes: round`, bước sửa chỉ sửa một trong ba lỗi, agent báo lại hai lỗi kia → step `failed`, đúng một finding thành `resolved`.
- AC-06-59: Danh sách dài hơn 20 KB → cắt từ mục nhẹ nhất, prompt ghi số mục không hiện; agent không báo lại mục nào → mục đã hiện thành `resolved`, mục bị cắt vẫn mở. Bước không có `fail_when` → prompt giống hệt trước khi có R20.
- AC-06-60 (R21): `summary: session` → prompt có tên từng bước và kết quả, file đã đổi, check, finding, tiêu đề bài học đã có về file đã đổi, trong khung dữ liệu, không có code, không quá trần; không gọi AI. Không đọc được git → bước vẫn chạy, tóm tắt ghi rõ. Session làm thẻ và bước có `notes` → không có finding và lý do lúc duyệt. Không khai `summary` → prompt giống hệt trước.
- AC-06-61 (INV-13): Trên Ubuntu, Read / Glob / Grep / Write / Edit với đường dẫn viết theo cách của Linux (tuyệt đối, tương đối, `~`, qua liên kết, khác hoa thường) → cho hoặc chặn đúng theo file mà hệ điều hành sẽ mở; không xác định được → chặn. Bộ ca của Windows giữ nguyên kết quả.
- AC-06-62: Trên Ubuntu, mở app bằng icon, `node` cài bằng `nvm` → check và agent tìm thấy lệnh đó. Env của agent và check chỉ có các biến ở 02 §5.

## 8. Câu hỏi mở
- (Để sau, Owner 2026-12-23) Agent theo từng bước thay vì theo vai trò: mỗi bước dùng đúng `agent` của nó. Cần đổi snapshot (theo bước), luật `diversity`, `continue_session` và dự phòng `onUnavailable` (đều đang theo vai trò); kernel phải dời code trước (ADR-014 §3). Xem xét lại nếu vai trò tuỳ chỉnh không đủ.
- (Để sau) Allowlist mạng: phase 5, cùng mức cô lập B/C.
