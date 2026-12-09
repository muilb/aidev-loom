# ADR-004 — Slash command / skill của repo: plugin snapshot đã làm sạch, chặn shell nhúng bằng hai lớp luôn bật
Trạng thái: proposed (viết lại 2026-12-09 theo góp ý của phiên duyệt spec)      Ngày: 2026-12-09

Spike: [S4](../spikes/S4-slash-commands-skills.md). Liên quan: ADR-002 (chuỗi kiểm tra `PreToolUse`, đã chấp nhận), ADR-009 (quyết định 6: `settingSources: []`, đã chấp nhận). Đề xuất đổi spec: A1, A2, B13, B14.

## Bối cảnh
README §6.1 và F06 R2 muốn step `agent` chạy được slash command / skill có sẵn trong repo. Hướng dự kiến là `settingSources: ['project']` + option `skills` của Claude Agent SDK. Spike S4 (84 lượt thật, SDK 0.3.337) cho thấy:
- `['project']` nạp command, skill và CLAUDE.md, nhưng cũng nạp **toàn bộ `.claude/settings.json` của repo**: hook của repo chạy ở mọi lượt, `env` của repo vào process agent, `permissions.allow` của repo được áp. File này agent sửa được trong worktree, nên trái 02 §7.3 ("engine sở hữu hook") và allowlist env của 02 §5.
- **Shell nhúng `` !`cmd` `` trong command/skill không đi qua hook `PreToolUse` của engine** (hook được gọi 0 lần, lệnh vẫn chạy khi profile có Bash, 4/4). Đây là lỗ hổng của chuỗi kiểm tra ADR-002.
- `managedSettings.disableSkillShellExecution` chặn được (4/4), **nhưng** theo tài liệu SDK lớp `managedSettings` bị bỏ qua khi máy có managed settings của IT (MDM), trừ khi admin bật `parentSettingsBehavior: 'merge'`. Chưa kiểm được trên máy có MDM. ADR-002 cũng vì lý do này mà không đặt rule deny vào `managedSettings`.
- Plugin cục bộ (chỉ `commands/` + `skills/`) nạp với `settingSources: []`: command `/<plugin>:<lệnh>` 2/2, skill 3/3, không có hook hay `env` của repo.
- Frontmatter `allowed-tools` của command **không** mở thêm tool khi `tools` tường minh (2/2). Frontmatter `model:` chưa thử.
- Option `skills` không tự thêm tool `Skill` khi `tools` tường minh: phải thêm tay.
- `settingSources: []` không cách ly hoàn toàn: plugin/skill của tier managed trên máy vẫn được nạp.
- Codex không có slash command của repo; Codex tự nạp `AGENTS.md` và `.agents/skills`.

## Phương án
| | Mô tả | Ưu | Nhược |
|---|---|---|---|
| A | `settingSources: ['project']` + `managedSettings` | Giống Claude Code, `/lệnh` không namespace, CLAUDE.md tự nạp | `env`, `permissions` của repo vẫn áp; đọc từ worktree đang sửa (trái INV-04); chặn shell nhúng phụ thuộc MDM |
| B1 | Plugin snapshot, chặn shell nhúng **chỉ** bằng `managedSettings` (bản ADR-004 trước) | Ít code engine | Máy có MDM có thể bỏ lớp này → shell nhúng chạy không qua hook |
| **B2** | **Plugin snapshot đã làm sạch: engine luôn xoá shell nhúng khi dựng snapshot (lớp 1), `managedSettings` là lớp 2** | Không phụ thuộc cấu hình máy; kiểm được bằng test thuần; vẫn có lớp SDK phòng khi bộ làm sạch sót | Phải viết và giữ bộ làm sạch theo cú pháp của Claude Code; command dựa vào `` !`…` `` chạy khác Claude Code |
| C | Engine tự expand command thành prompt thường | Không phụ thuộc vendor | Phải cài lại ngữ nghĩa command; không làm được skill |
| D | Không hỗ trợ command/skill của repo | Đơn giản nhất | Mất điểm mạnh của README §6.1 |

## Quyết định
Chọn **B2** cho provider Claude.

1. **Nguồn snapshot.** Lấy `.claude/commands/**` và `.claude/skills/**` từ commit cấu hình (02 §3.9), đưa vào snapshot session (bất biến trong session, INV-04). Không chép `settings*.json`, `hooks/`, `.mcp.json`, `agents/`.
2. **Lớp 1 — làm sạch khi dựng snapshot (luôn bật, không có cờ tắt).** Với mọi file `.md` được chép:
   - thay mọi shell nhúng `` !`…` `` (cả trong code fence) bằng chuỗi cố định `[aidev: shell nhúng đã bị tắt]`;
   - frontmatter chỉ giữ khoá trong allowlist: `name`, `description`, `argument-hint`. Khoá khác (`allowed-tools`, `model`, `hooks`, …) bị bỏ — `model` vì chưa kiểm có ghi đè model đã resolve không (02 §7.2);
   - file không parse được frontmatter → bỏ khỏi snapshot;
   - mỗi thay đổi ghi vào manifest của snapshot (file, dòng, loại) và hiện cảnh báo lúc validate workflow.
   File không phải `.md` (script đi kèm skill) được chép nguyên; chúng chỉ chạy được qua tool Bash/PowerShell, tức đi qua hook `PreToolUse` (ADR-002).
3. **Lớp 2 — `managedSettings`.** Adapter luôn truyền `managedSettings: {disableSkillShellExecution: true, allowManagedHooksOnly: true}`. **Không** dùng `allowManagedPermissionRulesOnly` (làm mất `allowedTools` của engine). Lớp này có thể không có hiệu lực trên máy có MDM; an toàn không dựa vào nó.
4. **Option SDK.** `settingSources: []` (ADR-009); `plugins: [{type:'local', path, skipMcpDiscovery: true}]`; `tools` / `allowedTools` tường minh theo profile; thêm `Skill` chỉ khi step khai báo `skills`. Rule deny của ADR-002 vẫn đi qua `settings`.
5. **Prompt `/<lệnh> …`.** Lệnh phải có trong snapshot (kiểm lúc validate); engine viết lại thành `/<plugin>:<lệnh> …`; transcript ghi cả hai dạng.
6. **CLAUDE.md** chỉ vào ngữ cảnh khi step bật `project_instructions`, qua `systemAppend`.
7. **Manifest.** `capabilities.slashCommands`: claude `true`, codex `false`.
8. **Test bắt buộc** (Phase có command/skill, không chặn Phase 1 vì Phase 1 chỉ chat read-only):
   - unit cho bộ làm sạch: shell nhúng ở đầu dòng, giữa dòng, nhiều trên một dòng, trong code fence, backtick lồng; frontmatter lạ; file hỏng;
   - contract test (fixture replay + `AIDEV_REAL=1`): command chứa `` !`…` `` ở profile `workspace-write` **không** tạo file đánh dấu, **khi không truyền `managedSettings`** (chứng minh lớp 1 tự đứng được);
   - hook trong `.claude/settings.json` của repo không chạy; `env` của repo không vào process agent.

## Hệ quả
- F06 R2, README §6.1, 02 §7.1/§7.3 cần đổi (A1, A2, B13, B14). §7.3 thêm "làm sạch snapshot" như một lớp bắt buộc đứng trước chuỗi `PreToolUse`. AC-06-02 dùng fixture replay của plugin snapshot.
- Hook, `env` và luật quyền trong `.claude/settings.json` của repo **không có hiệu lực** khi chạy qua aidev. Nhóm nào dựa vào chúng phải chuyển sang guard (02 §7.3) hoặc settings của project aidev.
- Command dựa vào `` !`…` `` để lấy ngữ cảnh chạy khác Claude Code: agent thấy placeholder và phải tự gọi tool (đi qua hook).
- Bộ làm sạch phụ thuộc cú pháp shell nhúng của Claude Code. Nâng SDK phải chạy lại contract test ở quyết định 8; nếu Claude Code thêm cú pháp mới thì lớp 2 là chỗ dựa tạm cho tới khi cập nhật bộ làm sạch.
- Rủi ro còn lại:
  - vẫn nên kiểm trên máy có MDM để biết lớp 2 có hiệu lực không (không chặn việc viết `provider-claude`);
  - plugin/skill của tier managed trên máy người dùng vẫn được nạp — chấp nhận (do IT quản), ghi vào transcript danh sách plugin/skill từ message `init`;
  - Codex tự nạp `AGENTS.md` và `.agents/skills` của worktree, engine không kiểm soát (ghi vào ADR provider-codex ở Phase 2).
- Mất: gọi `/lệnh` y hệt Claude Code mà không cần namespace; CLAUDE.md tự nạp; mọi tuỳ biến của repo trong `.claude/settings.json`.
