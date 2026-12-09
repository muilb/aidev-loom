# Spike S4 — Slash command / skill của repo qua SDK

Ngày: 2026-12-09 · Code: `spikes/s4-slash-commands` (`@aidev/spike-s4`) · ADR: [ADR-004](../adr/ADR-004-repo-slash-commands-skills.md)

## Câu hỏi (01 §9, README §6.1, F06 R2)
Chạy slash command / skill có sẵn trong repo qua Agent SDK (`settingSources: ['project']`, option `skills`):
- gọi command thế nào;
- skill có được nạp và kích hoạt không;
- `['project']` kéo theo những gì (CLAUDE.md, hook, permissions, env của `.claude/settings.json`);
- có tách được "chỉ commands/skills" không;
- profile read-only còn được tôn trọng không;
- Codex có cơ chế tương đương không.

Cần ra: **cách khai báo trong step `agent` (F06)**.

## Đã làm
- SDK ghim: `@anthropic-ai/claude-agent-sdk` 0.3.337, `@openai/codex-sdk` 0.174.0. Model: Claude `haiku`, Codex `gpt-6-luna`.
- Fixture `src/fixture.ts`: một repo git tạm cho mỗi lượt, gồm:
  - `.claude/commands/hello.md` (`$ARGUMENTS`);
  - `writefile.md` (frontmatter `allowed-tools: Write, Bash`);
  - `bang.md` (shell inline `` !`node -e …` ``);
  - `.claude/skills/greeter/SKILL.md`, `CLAUDE.md`;
  - `.claude/settings.json` có hook `SessionStart` + `UserPromptSubmit` (ghi file), `env.S4_ENV_MARK`, `permissions.allow: [Write, Edit, Bash]`;
  - `AGENTS.md` và `.agents/skills/greeter/SKILL.md` cho Codex.

  Mỗi cơ chế có một marker riêng. Tác dụng phụ được phát hiện qua file sinh ra trong repo.
- 5 vòng kịch bản (`src/scenarios.ts`):
  - `settingSources` `[]` / `['project']`;
  - `skills` `'all'` / `[..]` / `[]` / bỏ trống;
  - "plugin snapshot": thư mục plugin tạm chỉ chép `commands/` + `skills/` của repo, nạp qua `plugins: [{type:'local'}]`;
  - hook `PreToolUse` của engine (callback SDK) chặn Bash;
  - `managedSettings` khoá chặt.
- Chạy: `AIDEV_REAL=1 pnpm --filter @aidev/spike-s4 run measure [-- <tiền tố kịch bản>]`. Số liệu thô: `spikes/s4-slash-commands/results/` (đã che đường dẫn; skill/plugin của máy chỉ ghi số lượng). Test offline: `test/options.test.ts`.
- Token: 84 lượt (80 Claude + 4 Codex). Input 136k, output 11k, cache read 556k, cache write 201k; ước tính 0,05 USD cho phần Claude.

## Kết quả
| Cơ chế | `settingSources: []` | `settingSources: ['project']` | Plugin snapshot + `[]` |
|---|---|---|---|
| `/hello world` (command repo) | 0/2: model trả lời "lệnh chưa cài" | **3/3**; `/hello Alice and "Bob B"` → `$ARGUMENTS` = nguyên chuỗi sau tên lệnh (1/1) | `/hello` 0/2; **`/s4repo:hello` 2/2** (có namespace) |
| Skill tự kích hoạt, profile read-only **không** có tool `Skill` | 0/2 | 0/13 (mọi giá trị `skills`) | 0/3 |
| Skill tự kích hoạt, thêm `Skill` vào `tools` | — | `skills:'all'` 5/5; bỏ trống 3/3; `skills:[]` 0/3; `skills:['other']` 0/2 | **3/3** (+2/2 khi có khoá managed) |
| Skill gọi bằng slash `/greeter Alice` | — | 2/2, **kể cả `skills: []`** (bộ lọc không chặn đường slash) | — |
| CLAUDE.md vào context | Không (model tự Grep ra file) | Có 2/2 | Không |
| Hook trong `.claude/settings.json` | Không | **Chạy ở mọi lượt** (`SessionStart`, `UserPromptSubmit`) | Không |
| `env` trong `.claude/settings.json` | Không | **Áp vào process agent** (Bash đọc được `S4_ENV_MARK`) | Không |
| `permissions.allow` của repo | `dontAsk`, không giới hạn `tools`: Write bị từ chối | `dontAsk`, không giới hạn `tools`: **Write được phép, file được tạo** | — |
| Profile read-only (`tools` chỉ định) | Tôn trọng | Tôn trọng: Write không tồn tại (2/2); `allowed-tools` trong frontmatter **không** mở thêm tool | Tôn trọng |
| Shell inline `` !`cmd` `` trong command | — | read-only: bị chặn `Shell command permission check failed` (2/2). Có Bash trong profile: **chạy** (3/3) | read-only: bị chặn (1/1). Có Bash: **chạy** (2/2) |
| … khi engine gắn hook `PreToolUse` chặn Bash | — | **Vẫn chạy** (2/2); hook engine được gọi **0 lần** | **Vẫn chạy** (2/2), 0 lần. Đối chứng: tool Bash thường bị hook chặn (1/1) |

`managedSettings` (cấp policy do SDK truyền):
- **`{disableSkillShellExecution: true, allowManagedHooksOnly: true}`:**
  - shell inline bị thay bằng placeholder, không chạy (4/4, kể cả qua plugin);
  - hook của repo không chạy (0 sự kiện);
  - hook callback của engine vẫn chạy và chặn được (1/1);
  - `allowedTools` của engine vẫn hiệu lực (Write ghi được);
  - command và skill vẫn chạy;
  - **nhưng `env` của repo vẫn được áp** (1/1).
- **Thêm `allowManagedPermissionRulesOnly: true`:** cả `allowedTools` của engine cũng bị bỏ qua → Write/Bash bị từ chối trong `dontAsk` (3/3). Không dùng được cho `workspace-write`.

Khác:
- `settingSources: []` **không** cách ly hoàn toàn: plugin và skill từ tier managed/policy của máy vẫn được nạp (máy này: 5 plugin, 20 skill trong message `init`).
- Message `system/init` liệt kê `slash_commands`, `skills`, `plugins`. Engine dùng nó để kiểm command có tồn tại trước khi chạy.
- Option `skills` **không** tự thêm tool `Skill` khi `tools` được chỉ định, dù tài liệu SDK ghi "không cần thêm `Skill` vào `allowedTools`".
- Một lượt command trên haiku: khoảng 4 s, khoảng 3,5k token cache write.

**Codex (ngắn):**
- `AGENTS.md` của repo tự nạp (1/1).
- `.agents/skills/<tên>/SKILL.md` tự phát hiện và kích hoạt (2/2): Codex đọc SKILL.md bằng lệnh shell trong sandbox read-only.
- Không có slash command của repo trong `codex exec`: `/hello world` bị hiểu là văn bản thường (0/1). Custom prompt của Codex chỉ có ở cấp user (`~/.codex/prompts`), không dùng được cho repo.
- Không tìm thấy option SDK để tắt AGENTS.md / skill của repo. Có thể dùng config `project_doc_max_bytes`, nhưng chưa thử.

## Kết luận
1. Gọi slash command bằng prompt `/<lệnh> <tham-số>` hoạt động. `$ARGUMENTS` nhận nguyên phần sau tên lệnh.
2. **Không dùng `settingSources: ['project']`.** Nó nạp luôn `.claude/settings.json` của repo:
   - hook của repo chạy trên máy người dùng;
   - `env` của repo vào process agent, trái allowlist 02 §5;
   - `permissions.allow` của repo được áp.

   File đó agent sửa được trong worktree, nên mâu thuẫn trực tiếp với 02 §7.3 ("engine sở hữu hook"). Riêng `env` thì `managedSettings` cũng không chặn được.
3. **Tách được "chỉ commands/skills"** bằng plugin snapshot:
   - engine chép `.claude/commands/**` và `.claude/skills/**` từ **commit cấu hình** (02 §3.9, INV-04) vào một thư mục plugin của session;
   - nạp với `settingSources: []` + `plugins` + `managedSettings: {disableSkillShellExecution, allowManagedHooksOnly}`;
   - command gọi bằng namespace `/<plugin>:<lệnh>`. Engine tự viết lại `/<lệnh>` thành dạng này.
4. **Shell inline của command/skill (`` !`…` ``) đi vòng qua hook `PreToolUse` của engine.** Đây là lỗ hổng của chuỗi kiểm tra 02 §7.3, nên `disableSkillShellExecution` phải **luôn bật**.
5. **Skill cần tool `Skill` trong profile.** Tool này chỉ thêm khi step bật skill. Lọc bằng `skills: [..]` có tác dụng với model, nhưng không chặn đường `/skill` (engine phải tự kiểm khi viết lại prompt).
6. **Profile read-only được tôn trọng** khi `tools` luôn được chỉ định tường minh. Frontmatter `allowed-tools` của command không mở thêm quyền.
7. **Codex:** `slashCommands: false`. Skill / AGENTS.md của repo được Codex nạp tự động, engine không kiểm soát được.

### Cách khai báo trong step `agent` (F06), đề xuất
```yaml
uses: agent
with:
  role: implementer
  profile: workspace-write
  prompt: "/review-security {{params.module}}"   # dòng đầu "/<lệnh> …" = slash command của repo (từ commit cấu hình)
  skills: [security-checklist]   # tuỳ chọn: off (mặc định) | all | [tên…] — thêm tool Skill vào profile
  project_instructions: true     # tuỳ chọn, mặc định false: CLAUDE.md (từ commit cấu hình) vào systemAppend
```
- Validate (02 §3.8):
  - `/<lệnh>` phải có trong `.claude/commands/` của commit cấu hình;
  - tên trong `skills` phải có trong `.claude/skills/`;
  - provider của chuỗi phải có `capabilities.slashCommands` khi prompt là slash command. Khi resolve, mục không đủ năng lực bị bỏ qua và ghi lý do.
- Adapter Claude luôn dùng:
  - `settingSources: []`;
  - `plugins: [{type:'local', path:<snapshot>, skipMcpDiscovery: true}]`;
  - `managedSettings: {disableSkillShellExecution: true, allowManagedHooksOnly: true}`;
  - `tools`/`allowedTools` tường minh, cộng `Skill` khi có `skills`;
  - prompt viết lại `/<lệnh>` → `/<plugin>:<lệnh>`.
- Transcript ghi prompt gốc, prompt đã viết lại và danh sách `slash_commands` / `skills` từ `init`.

## Việc còn mở
- Chưa thử command trong thư mục con (`.claude/commands/a/b.md` → `/a:b`?) và tham số vị trí `$1`, `$2`; chưa thử `@file` trong command.
- Chưa thử frontmatter `model:` của command: có ghi đè model đã resolve không. Cần chặn để giữ snapshot 02 §7.2.
- `managedSettings` bị **bỏ qua** khi máy có tier managed của IT, trừ khi admin bật `parentSettingsBehavior: 'merge'` (theo tài liệu SDK). Máy này vẫn áp được, nhưng trên máy công ty có MDM cần kiểm lại. Nếu bị bỏ qua thì phải chặn bằng cách khác: tiền xử lý snapshot, xoá các dòng `` !` ``.
- Plugin/skill của tier managed trên máy người dùng vẫn được nạp với `settingSources: []`. Cần quyết định: chấp nhận hay lọc bằng `skills`.
- Codex: chưa thử tắt `AGENTS.md` / `.agents/skills` (config `project_doc_max_bytes`, `skills`).

## Đề xuất đổi spec
| Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|
| F06 | §4.2 R2 | Thay "`settingSources` (gồm `project` để nạp CLAUDE.md, slash command, skill của repo)". Thay bằng:<br>• `settingSources: []`;<br>• plugin snapshot gồm `commands/` + `skills/` từ commit cấu hình;<br>• `managedSettings: {disableSkillShellExecution: true, allowManagedHooksOnly: true}`;<br>• `tools` luôn tường minh.<br>Ghi rõ: không nạp `.claude/settings.json` của repo. | `['project']` chạy hook của repo ở 100 % lượt, áp `env` của repo, áp `permissions.allow` (Write được phép). Plugin snapshot: command 2/2, skill 3/3, không hook/env. |
| F06 | §4.1 + §7 | Thêm khoá `skills` (off\|all\|[tên]) và `project_instructions` (CLAUDE.md → `systemAppend`).<br>Quy tắc: prompt `/<lệnh>` được validate và viết lại `/<plugin>:<lệnh>`.<br>Thêm AC:<br>• command có `` !`cmd` `` không chạy shell, kể cả ở `workspace-write`;<br>• hook trong `.claude/settings.json` của repo không chạy;<br>• `env` của repo không vào process agent.<br>AC-06-02 đổi fixture sang plugin snapshot. | Bảng kết quả trên; `/hello` không namespace 0/2 khi dùng plugin. |
| 02 | §7.1 + §7.3 | Bảng profile: tool `Skill` chỉ có khi step bật `skills`. §7.3: shell inline của command/skill không đi qua `PreToolUse`, phải tắt bằng `disableSkillShellExecution` (thêm vào chuỗi kiểm tra như một lớp bắt buộc). | Hook engine được gọi 0 lần, `bang-ran.txt` vẫn được tạo (4/4). Có khoá managed: 0 lần chạy (4/4). |
| README | §6.1 | Sửa "(`settingSources: ['project']`, option `skills`)" thành "(plugin snapshot từ commit cấu hình + option `skills`; không nạp settings của repo)". | Như hàng F06 R2. |
| 01 | §3.3 `ProviderManifest` | Giữ `slashCommands` (claude `true`, codex `false`). Ghi chú: Codex tự nạp `AGENTS.md` / `.agents/skills` của worktree, engine không kiểm soát. | Codex: `/hello` 0/1; AGENTS.md 1/1; skill 2/2. |
