# ADR-004 — Slash command / skill của repo: nạp qua plugin snapshot, không qua `settingSources: ['project']`
Trạng thái: proposed      Ngày: 2026-12-09

## Bối cảnh
README §6.1 và F06 R2 muốn step `agent` chạy được slash command / skill có sẵn trong repo. Hướng dự kiến là `settingSources: ['project']` + option `skills` của Claude Agent SDK. Spike S4 ([ghi chú](../spikes/S4-slash-commands-skills.md), 84 lượt thật, SDK 0.3.337) cho thấy:
- `['project']` nạp command, skill và CLAUDE.md, nhưng cũng nạp **toàn bộ `.claude/settings.json` của repo**:
  - hook của repo chạy ở mọi lượt;
  - `env` của repo được áp vào process agent;
  - `permissions.allow` của repo được áp.

  File này agent sửa được trong worktree. Như vậy trái 02 §7.3 ("engine sở hữu hook, không dùng hook trong `.claude/settings.json` của repo") và trái allowlist env của 02 §5.
- Shell inline `` !`cmd` `` trong command/skill **không đi qua hook `PreToolUse` của engine**: hook được gọi 0 lần, lệnh vẫn chạy khi profile có Bash. Chỉ `managedSettings.disableSkillShellExecution` chặn được (4/4).
- Plugin cục bộ (chỉ `commands/` + `skills/`) nạp với `settingSources: []` thì:
  - chạy được command `/<plugin>:<lệnh>` (2/2) và skill (3/3);
  - không có hook hay `env` của repo.
- Option `skills` không tự thêm tool `Skill` khi `tools` tường minh: phải thêm tay.
- Codex không có slash command của repo. Codex tự nạp `AGENTS.md` và `.agents/skills`.

## Phương án
| | Mô tả | Ưu | Nhược |
|---|---|---|---|
| A | `settingSources: ['project']` (+ `managedSettings` chặn shell inline và hook repo) | Giống Claude Code. `/lệnh` không cần namespace. CLAUDE.md tự nạp. | `env` và `permissions` của repo vẫn được áp (`managedSettings` không chặn được `env`). Đọc từ worktree mà agent đang sửa, không theo commit cấu hình (INV-04). |
| **B** | **Plugin snapshot**: engine chép `.claude/commands/**` + `.claude/skills/**` từ commit cấu hình vào thư mục plugin của session. Nạp bằng `settingSources: []` + `plugins` + `managedSettings: {disableSkillShellExecution, allowManagedHooksOnly}`. Viết lại `/<lệnh>` → `/<plugin>:<lệnh>`. | Chỉ nạp đúng thứ cần. Bất biến trong session. Hook/env/permissions của repo bị loại. Hook engine vẫn chạy. Kiểm tra được lúc validate. | Phải viết lại prompt sang namespace. Engine phụ thuộc định dạng plugin của Claude Code. CLAUDE.md phải tự đưa vào `systemAppend`. |
| C | Engine tự "expand" command: đọc file, thay `$ARGUMENTS`, gửi như prompt thường | Không phụ thuộc vendor, Codex dùng được. Không có shell inline. | Phải tự cài lại ngữ nghĩa command (`$1`, `@file`, frontmatter, thư mục con). Không làm được skill (cần tool `Skill` và nạp dần nội dung). |
| D | Không hỗ trợ command/skill của repo | Đơn giản nhất | Mất điểm mạnh của phương án C trong README §6.1. |

## Quyết định
Chọn **B** cho provider Claude:
1. Snapshot lấy từ commit cấu hình (02 §3.9), đưa vào snapshot session. Không chép `settings*.json`, `hooks/`, `.mcp.json`, `agents/`.
2. Adapter luôn dùng:
   - `settingSources: []`;
   - `plugins: [{type:'local', path, skipMcpDiscovery: true}]`;
   - `managedSettings: {disableSkillShellExecution: true, allowManagedHooksOnly: true}`. **Không** dùng `allowManagedPermissionRulesOnly`, vì nó làm mất `allowedTools` của engine;
   - `tools` / `allowedTools` tường minh theo profile;
   - thêm `Skill` chỉ khi step khai báo `skills`.
3. Prompt `/<lệnh> …`:
   - lệnh phải có trong snapshot, kiểm lúc validate;
   - engine viết lại thành `/<plugin>:<lệnh> …`;
   - transcript ghi cả hai dạng.
4. CLAUDE.md chỉ vào ngữ cảnh khi step bật `project_instructions`, qua `systemAppend`.
5. `manifest.capabilities.slashCommands`: claude `true`, codex `false`.

## Hệ quả
- F06 R2, README §6.1, 02 §7.1/§7.3 cần đổi (xem "Đề xuất đổi spec" trong ghi chú S4). AC-06-02 dùng fixture replay của plugin snapshot.
- Hook, `env` và luật quyền trong `.claude/settings.json` của repo **không có hiệu lực** khi chạy qua aidev. Nhóm nào dựa vào chúng phải chuyển sang guard (02 §7.3) hoặc settings của project aidev.
- Shell inline trong command/skill của repo luôn bị tắt: command dựa vào `` !`…` `` để lấy ngữ cảnh sẽ chạy khác so với Claude Code.
- Rủi ro còn lại:
  - `managedSettings` có thể bị tier managed của IT bỏ qua (máy có MDM), nên cần kiểm lại trên máy công ty. Phương án dự phòng: tiền xử lý snapshot, xoá `` !` ``;
  - plugin/skill của tier managed trên máy vẫn được nạp;
  - Codex tự nạp `AGENTS.md` và `.agents/skills` của worktree, engine không kiểm soát.
- Mất: gọi `/lệnh` y hệt Claude Code mà không cần namespace; CLAUDE.md tự nạp; mọi tuỳ biến của repo trong `.claude/settings.json`.
