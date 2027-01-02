# 01 — Kiến trúc hệ thống aidev v2

> Trạng thái: **APPROVED** — Owner duyệt ngày 2026-12-09 (trong chat review); sửa §2, §5.1, §6.3 theo spike Phase 0 (ADR-002, 004, 006, 007) Owner duyệt cùng ngày; đợt 2 sửa §3.3, §6.4, §8, §8.1 (B10, B11, B13, F1, H1, H2; ADR-001, 005, 009) Owner duyệt cùng ngày; §3 thêm `adapters/store` theo kế hoạch Phase 1, Owner duyệt cùng ngày. §3, §5.1 và kiểm CI memory theo F15 mới (ADR-011) Owner duyệt cùng ngày khi duyệt F15; §4 thêm bridge desktop `window.aidev.audit` Owner duyệt 2026-12-10; §3.2 trần `kernel` Phase 1 theo ADR-012, §3.3 `auth.loginHintKey` + `loginCommand`, §4 một bộ tên trạng thái khoá audit, §11 lệnh `diagnostics.export` Owner duyệt cùng ngày. §5.1 thêm `logs/main-YYYYMMDD.log` (gói chẩn đoán gồm cả log này, B2 chạy thử Phase 1) Owner duyệt 2026-12-14 khi merge PR sửa B2. §3, §3.1, §3.2, §3.3 (nơi khai báo vai trò gốc) theo ADR-013 (tách `kernel` thành lõi + package dịch vụ, ngân sách LOC theo từng package) Owner duyệt ADR 2026-12-15; sửa đổi có hiệu lực khi Owner merge PR #146 cùng PR tách `kernel`. §3, §3.1, §3.2, §3.4 (sơ đồ Decider) theo ADR-014 (trần lõi 6 000 cố định, thêm 4 package dịch vụ `decisions`, `audit`, `review`, `config` và trần mới của package dịch vụ) Owner duyệt ADR 2026-12-15; sửa đổi có hiệu lực khi Owner merge PR #152. §3.2 theo ADR-015 (trần lõi 7 000, bundle renderer 1,5 MiB) Owner duyệt 2026-12-21 trong chat Claude Code; bảng cuối (dòng headless: CLI không duyệt / tin cậy) theo Q5-F06-5 sửa cùng ngày. §3.2 trần lõi 9 000 theo ADR-017, Owner chọn 2026-12-24, duyệt khi merge PR. §3, §3.1, §3.2 package `memory-retrieval` theo ADR-018, Owner đồng ý hướng 2026-12-24, duyệt khi merge PR. §6.1, §6.3 thêm tin cậy workflow theo nội dung (INV-21, F05 plan §11), Owner chốt hướng 2026-12-22, duyệt khi merge PR của T-05-09. §6.5 `verify` so với điểm tách nhánh, lỗi lint memory có sẵn chỉ cảnh báo khi PR không chạm kho memory, Owner chốt 2026-12-23 (T-15-21), duyệt khi merge PR. §2, §4 main tự mở lại engine khi engine thoát giữa chừng và báo mọi cửa sổ qua bridge `window.aidev.engine` (T-04-35, F16 R29), Owner chốt 2026-12-27, duyệt khi merge PR. §1, §2, §3, §3.1, §3.2, §5.1, §6.1, §6.5 theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, duyệt 2026-12-29 (PR #746). §3.2 trần `board` và `apps/station` theo plan F17, chờ Owner duyệt khi merge PR. §3, §3.1, §3.2 package `station-link` theo ADR-023, chờ Owner duyệt khi merge PR. §3.2 bundle renderer 1,75 MiB theo ADR-021, Owner chọn 2026-12-29 (báo qua #748), duyệt khi merge PR. §3, §3.1, §3.2 package `project-cleanup` theo ADR-022, chờ Owner duyệt khi merge PR. §3, §3.1, §3.2 package `station-board` theo ADR-025, chờ Owner duyệt khi merge PR. §5.1 thêm `model-lists.json` (T-16-62), chờ Owner duyệt khi merge PR. §3.3 `capabilities.prSource` (F10 R20), chờ Owner duyệt khi gộp PR. §3.2 trần bundle renderer đếm riêng code và chữ của từng ngôn ngữ, nới tổng 40 960 byte (1,6 %), theo ADR-048, Owner đồng ý 2027-01-02 (báo qua #748). §1, §3, §3.1, §5.1, §6.2, §6.3, §8 thêm app trên Ubuntu theo ADR-049, Owner chốt hướng và duyệt câu chữ 2027-01-02 (chat Claude Duet). Mọi lựa chọn công nghệ đánh dấu *(spike Sx)* chỉ được chốt sau khi spike tương ứng có kết luận và ADR.

## 1. Bối cảnh (C4 mức 1)

```
                ┌──────────────────────────────────────┐
   Người dùng ─▶│          aidev v2 (desktop)          │
                └──┬──────────┬──────────┬─────────┬───┘
                   │          │          │         │
        git (local repo,   Model API    GitHub /   Decision API (Jev)
        worktree, push)  (Anthropic,   remote git  TypeSafe trực tiếp
                          OpenAI qua   (push, PR   hoặc AIML API — HTTPS,
                          SDK/CLI)     bằng gh)    chỉ engine gọi, bật theo project)
```

- Một người dùng, một máy **Windows 10/11 x64** hoặc **Ubuntu 24.04, 26.04 x64** (ADR-049). Không có server trung tâm. Nhóm muốn có bảng việc chung thì tự chạy thêm một **trạm tin** (F17, ADR-019); không có trạm app vẫn đủ tính năng. Yêu cầu có sẵn: Git for Windows (git, Git Bash) trên Windows; git và kho khoá của hệ điều hành trên Ubuntu (02 NFR-07).
- Xác thực model dùng phiên đăng nhập sẵn có của Claude Code / Codex CLI hoặc API key trong biến môi trường. App không tự làm OAuth, không lưu token.
- **Jev** (TypeSafe) là model *quyết định*: engine gọi HTTP trực tiếp (không qua process agent), khoá `TYPESAFE_API_KEY` từ env. Ngoài Model API của agent và git / PR, chỉ có hai đường dữ liệu project rời máy, đều mặc định tắt: Jev, bật theo project (F14 R9, INV-17), và trạm tin, chỉ gửi các trường của thẻ việc và ghi nhớ tạm, khi người dùng nối trạm và ghép project (F17 §6, INV-23).

## 2. Process (C4 mức 2)

```
┌──────────────────────────── Electron app ─────────────────────────────┐
│                                                                        │
│  ┌──────────────┐  typed IPC   ┌──────────────┐  MessagePort  ┌─────────────────────┐
│  │  Renderer    │◀────────────▶│  Main        │◀─────────────▶│  Engine             │
│  │  (React UI)  │  contextBridge│ (shell mỏng) │               │  (utilityProcess)   │
│  │  sandboxed   │              │  cửa sổ, menu,│               │  kernel + adapters  │
│  └──────────────┘              │  keychain     │               │  + store (SQLite)   │
│                                └──────────────┘               └───┬──────┬───────┬──┘
└────────────────────────────────────────────────────────────────────┼──────┼───────┼───┘
                                                                     │spawn │spawn  │spawn
                                                     ┌───────────────▼┐ ┌───▼─────┐ ┌▼──────────┐
                                                     │ Agent process  │ │ Check   │ │ git / gh  │
                                                     │ (Claude Code / │ │ process │ │ process   │
                                                     │ Codex CLI qua  │ │ (script)│ │           │
                                                     │ SDK; sandbox)  │ └─────────┘ └───────────┘
                                                     └────────────────┘
```

| Process | Trách nhiệm | Không được làm |
|---|---|---|
| **Renderer** | Hiển thị, nhận thao tác. Gọi engine qua API đã khai báo trong `contracts` | Không có Node, không truy cập file, không chứa logic nghiệp vụ |
| **Main** | Tạo cửa sổ, menu, tray, thông báo OS; giải mã khoá HMAC (safeStorage, API async) và chuyển cho engine lúc khởi động (ADR-007); chuyển tiếp IPC giữa renderer và engine | Không chạy workflow, không gọi SDK |
| **Engine** | Toàn bộ nghiệp vụ: kernel, scheduler, step type, adapter agent/git/check, store; gọi HTTPS ra Decision API (Jev) khi project bật, ra trạm tin khi đã nối (F17) | Không biết gì về UI; không **mở** cổng mạng (chỉ gọi ra) |
| **Agent process** | Claude Code CLI (do Agent SDK spawn), Codex CLI | Không có kênh nào tới engine ngoài stdio của SDK |
| **Check / git process** | Chạy script kiểm tra, git, gh | — |

**Vì sao engine là process riêng**
1. UI không bị đơ khi engine làm việc nặng (SQLite đồng bộ, git, parse transcript).
2. Engine crash không làm sập cửa sổ; main khởi động lại engine, engine chạy `recover()` (F16 R29):
   - engine thoát hoặc báo `fatal` mà main không yêu cầu dừng → main báo mọi cửa sổ (`window.aidev.engine`, §4), chờ 1 s / 3 s / 10 s rồi mở engine mới; tối đa 3 lần liên tiếp, tính cả `fatal` lúc khởi động. Engine chạy đủ 60 s sau khi sẵn sàng thì bộ đếm về 0;
   - hết lượt → main thôi mở lại, chờ người bấm "Thử lại" (đặt lại bộ đếm);
   - trước khi mở engine mới, main dừng hẳn tiến trình engine cũ và chờ nó thoát (quá hạn thì buộc dừng; vẫn không thoát thì không mở engine mới, chờ "Thử lại" như khi hết lượt): không bao giờ có hai engine cùng chạy; thoát app cũng chờ tiến trình engine thoát;
   - engine mới nhận keyring audit hiện tại (sau `rotateKey` là keyring mới) như lúc khởi động; main đăng ký lại các topic renderer đang nghe **trước khi** báo sẵn sàng (02 §11 "Mất kết nối engine");
   - app đang thoát (F16 R18) → không mở lại.
3. Cùng một engine chạy headless được (`aidev-cli`) cho test và CI — không cần Electron.

**Vì sao không mở cổng TCP** (bài học PoC, xem README §2): mọi process trên máy — kể cả agent — đều gọi được một API localhost. IPC của Electron chỉ renderer của chính app mới gọi được. Đây là cơ chế chính của INV-10 (02 §15).

## 3. Component (C4 mức 3) và package

```
packages/
  contracts/        schema zod + type + hàm thuần dùng chung (UI và engine)
  event-log/        ghi event, nối và kiểm chuỗi băm, event bus; nằm dưới lõi, chỉ lõi import, tên công khai xuất lại qua `@aidev/kernel`, helper test qua `@aidev/event-log/testing` (ADR-038)
  guard/            phần quyết định agent được chạy tool nào, đọc được đường dẫn nào; nằm dưới lõi, chỉ lõi import, tên công khai xuất lại qua `@aidev/kernel` (ADR-038)
  kernel/           lõi `@aidev/kernel` (ADR-013): session, workflow runner, scheduler, policy, budget, recover, chat ghi trạng thái (`chat.setAgent`, `project.files`, đăng ký bằng `registerChatHandlers`); API công khai chỉ qua `@aidev/kernel` (gồm hàm thuần `failInfo`), helper test qua `@aidev/kernel/testing`; Phase 2 thêm runner đầy đủ, phần lõi của Decider (registry decision provider, cổng `DecisionGateway`, ghi `decisions` + event trong transaction) và của approval (cổng `HumanGateway`, áp quyết định trong một transaction), port cho package dịch vụ (ADR-014 §2)
  services/         package dịch vụ `@aidev/service-<tên>` (ADR-013, ADR-014), chỉ dùng API công khai của lõi
    settings/         cài đặt app (Phase 2: policy, budget, Jev)
    project/          project, kiểm repo, sức khoẻ (Phase 2: cổng tạo session dùng tin cậy và ràng buộc nhóm của `service-config`)
    project-cleanup/  dọn worktree và branch remote của project (F10 R9), tách từ `project` (ADR-022)
    workspace-precheck/ tiền kiểm git lúc tạo session: chốt base, namespace, `git lfs` (F10 R1, R18), tách từ `project` (ADR-041)
    project-checks/   tab Checks: xem check, tên check trong workflow, Self-test (F08 R6, R7), tách từ `project` và `config` (ADR-029)
    checks-detect/    bộ dò của đề xuất `checks.yaml` (F08 R13): mỗi hệ một hàm thuần, chỉ phụ thuộc `contracts` (ADR-029)
    agents/           resolve agent theo vai trò (§3.3)
    workflow-catalog/ danh mục workflow built-in / project
    diagnostics/      gói chẩn đoán, che secret (§11)
    views/            read model cho UI: cây session (`views/tree`), `chat.list` (đăng ký bằng `registerChatListHandlers`), phần query của màn Audit; chỉ ghi cột hiển thị `title` / `pinned` / `archived`. Không ghi file, không đọc / che secret, không xoá dữ liệu, không ghi event (F13 R4, R6, R9 ở `service-audit`, ADR-014) — điều kiện để ở mức 1 (ADR-013 §2, §5)
    session-views/    read model của màn session (ADR-035): dải bước, tab Thay đổi, tab Kiểm tra, dòng Memory, lý do dừng vì cấu hình git; tóm tắt session cho bước `agent` (F06 R21); chỉ đọc, cùng điều kiện mức 1 như `views/`
    session-rounds/   từng vòng của session (F03 R12): vì sao mở vòng, vấn đề đã đưa cho agent, commit, kết quả; chỉ query; tách từ `session-views` (ADR-044)
    memory/           (Phase 2, F15) nguồn memory, lint, cấu hình, snapshot, query của màn Memory; Phase 3 thêm phần ghi vào — cài đặt interface memory của ADR-011
    memory-retrieval/ (F15, ADR-018; tạo ở ba PR chuyển) phần truy xuất tách từ `memory/`: index, chiến lược, nhãn "cần xác minh", `Packer`, `select`, thử truy xuất; chỉ phụ thuộc `contracts`
    decisions/        (Phase 2, F14) dựng state, bảng điểm built-in, điều phối Decider 02 §5b, `decisions.list` / `decisions.status` (ADR-014)
    workflow-suggest/ (Phase 3, F02 R10) gợi ý workflow bằng Jev khi chưa có session: điều kiện, trần số lần, bản ghi; ghi DB qua port (ADR-045)
    audit/            (Phase 2, F13) xác minh chuỗi, xuất JSONL đã che secret, bộ chạy job nền (ADR-014)
    data-cleanup/     giữ và dọn dữ liệu, nén nền khi rảnh (F13 R9), tách từ `audit` (ADR-042)
    review/           (Phase 2, F09, F06) approval theo loại, hết hạn (ADR-014)
    findings/         (Phase 2, F06, F07, F09) vòng đời finding 02 §10.3, feedback cho bước đích, `session.findings`; tách từ `review` (ADR-027)
    workflow-library/ (Phase 3, F05) workflow của người dùng: nguồn `user`, đọc YAML, kiểm lỗi có số dòng, lưu, xuất (ADR-028)
    workflow-dry-run/ (Phase 3, F05) chạy thử workflow: kịch bản, bước giả, cách đọc kết quả; runner chạy qua port; tách từ `workflow-library` (ADR-028)
    workflow-kit/     (Phase 3, F05) nhập kit nhiều workflow dạng YAML: kiểm cả bộ, chép dòng được chọn; đọc, ghi đĩa qua port; tách từ `workflow-library` (ADR-037)
    repo-outline/     (Phase 3, F05) mục lục lệnh, skill, tài liệu của repo ở commit cấu hình và những thứ chúng dựa vào, cho "Soạn workflow"; đọc git qua port (ADR-040)
    memory-notes/     (Phase 3, F15) ghi nhớ tạm và bài học: lưu ghi nhớ của session, xem trước và tạo PR; git đi qua port (ADR-043)
    memory-lessons/   (Phase 3, F15) từ bài học đã chọn thành đúng nội dung các file của kho; hàm thuần (ADR-047)
    memory-assist/    (Phase 3, F15) gợi ý ở màn chọn bài học: nhờ AI gom nhóm; gọi AI qua port (ADR-046)
    config/           (Phase 2, F08, F10, F12) đọc `.aidev/` ở commit cấu hình, ràng buộc nhóm, plugin snapshot; đọc git qua port (ADR-014)
    config-trust/     (Phase 3, F08, F12) tin cậy lệnh khai trong `.aidev/` (INV-21), cổng đọc git dùng chung; tách từ `config` (ADR-034)
    board/            (Phase 3, F17) nối trạm tin, bản sao bảng việc để xem, nhận và bắt đầu thẻ (ADR-019)
    station-link/     (Phase 3, F17) gọi trạm: ghim chứng chỉ, gửi lệnh, nghe thay đổi, trạng thái nối; tách từ `board` (ADR-023)
    board-take/       (Phase 3, F17) máy tự lấy thẻ đã nhận, lý do chờ, tạm dừng, dừng hết; tách từ `board` (ADR-024)
  station-board/    (Phase 3, F17) bảng việc của trạm tin: DB, luật ghi thẻ, thành viên và máy; chỉ `apps/station` dùng, tách từ đó (ADR-025)
    board-claims/     (Phase 3, F17) thẻ máy này đang giữ, theo dõi session, hàng chờ gửi trạm; tách từ `board` (ADR-026)
    board-notes/      (Phase 3, F17) gửi ghi nhớ tạm lên trạm: điều kiện tự gửi, hàng chờ riêng (ADR-043)
    board-plan/       (Phase 3, F17) lập sprint: bản nháp kế hoạch trên máy người lập, đưa nhiều thẻ sang "Sẵn sàng" (ADR-031)
    board-drafts/     (Phase 3, F17) tạo nhiều thẻ từ danh sách nháp, đi tiếp được sau khi dừng (ADR-033)
    pr-feedback/      (Phase 3, F10) góp ý trên PR GitHub: lưu lần đọc, lịch đọc; đọc GitHub qua port (ADR-030)
    pr-fix/           (Phase 3, F10) giao agent sửa theo góp ý, điều kiện và tóm tắt lần sửa; góp ý đã lưu qua port (ADR-030)
    pr-review/        (Phase 3, F10) bắt đầu session từ một PR đang mở: nguồn đã che khoá, luật chọn workflow; GitHub, thẻ và đính kèm qua port (ADR-036)
    attachments/      (Phase 3, F18) ảnh và file chữ đính kèm: nhận, kiểm loại và giới hạn, che khoá, giữ và dọn; lõi hỏi qua port (ADR-032)
  steps/            step type built-in: agent, review, check, approval, input, git-commit, git-pr, fanout, decide
  providers/
    provider-claude/  Claude Agent SDK  (package DUY NHẤT import @anthropic-ai/claude-agent-sdk)
    provider-codex/   Codex SDK         (package DUY NHẤT import @openai/codex-sdk)
    provider-fake/    agent giả theo kịch bản + record/replay transcript
    provider-testkit/ bộ test contract dùng chung cho mọi provider
    decision-jev/     Jev qua HTTP (profile typesafe | aimlapi) — package DUY NHẤT biết endpoint/khoá Jev
    decision-fake/    quyết định giả theo kịch bản (xác suất cố định / theo nhãn) cho test, dry-run
    decision-testkit/ bộ test contract cho decision provider
  adapters/
    git/            worktree, commit, diff, push, PR, khoá repo (execFile, không shell; 02 §14.1)
    store/          SQLite (better-sqlite3), migration, interface hẹp cho kernel (ADR-005)
    process/        spawn có timeout, kill cây tiến trình, env sạch; một giao diện, bản Windows (Job Object) và bản Linux (ADR-049)
    isolation/      IsolationProvider: mức A (mặc định); chỗ cắm cho mức B/C sau (README §9)
  engine-host/      khởi động engine trong utilityProcess hoặc headless; RPC server trên MessagePort/stdio
apps/
  desktop/          Electron main + preload
  ui/               React renderer
  cli/              aidev-cli (headless: chạy workflow, export audit, `verify` cho CI của nhóm — §6.5) — dùng cho CI và test
  station/          (Phase 3, F17) trạm tin nhóm tự chạy trên Windows hoặc Linux: giữ bảng việc, không chạy AI (ADR-019); không nằm trong bản cài của app
workflows/          workflow built-in (YAML) + prompt mẫu
```

### 3.1 Quy tắc phụ thuộc (kiểm bằng dependency-cruiser trong CI)

```
contracts  ◀── guard, event-log ◀── kernel (lõi) ◀── services/* ◀── engine-host ◀── apps/cli
    ▲                                   ▲   ▲                            ▲
    │                                   │   └── steps ───────────────────┤
    │                                   └── adapters/*, providers/* ─────┘
    └──────────── apps/ui (CHỈ contracts) ;  apps/desktop (contracts + engine-host launcher)
```

- `contracts` không phụ thuộc gì (ngoài zod).
- `kernel` không import adapter / provider cụ thể; chỉ biết interface (`AgentProvider`, `DecisionProvider`, `Workspace`, `ProcessRunner`, `IsolationProvider`, `MemorySource`, `MemoryIndex`, `RetrievalStrategy`, `Consolidator`) khai báo trong `contracts`/`kernel`. Interface memory khai báo ở đây; bản cài đặt nằm ở `services/memory` và `services/memory-retrieval` (ADR-013 §2, ADR-018).
- `guard` và `event-log` **chỉ** import `contracts`, không import nhau. Ngoài lõi và test của chính gói, không ai import thẳng `@aidev/guard`, `@aidev/event-log`; nơi khác lấy các tên đó qua `@aidev/kernel` (ADR-038).
- `kernel` không import `services/*` (cả test). Lõi gọi tới phần dịch vụ chỉ qua port do `engine-host` nối lúc khởi động.
- `services/*` chỉ import API công khai `@aidev/kernel` (không import sâu vào file nội bộ của lõi), `contracts` và package dịch vụ được phép: `service-agents` → `service-settings`; `service-workflow-catalog` → `service-agents`; `service-workflow-library` → `service-workflow-catalog`, `service-agents`, `service-settings` (ADR-028; hai package sau cho Xem trước, T-05-34); `service-workflow-dry-run` → `service-workflow-library` (ADR-028); `service-workflow-kit` → `service-workflow-library` (ADR-037); `service-repo-outline` không phụ thuộc package dịch vụ nào (ADR-040); `service-diagnostics` → `service-settings`; `service-views` → `service-project`; `service-session-views` không import package dịch vụ nào (ADR-035); `service-memory` → `service-memory-retrieval`; `service-memory-retrieval` không phụ thuộc lõi hay package dịch vụ nào (ADR-018); `service-memory-notes` → `service-memory`, `service-memory-lessons` (ADR-043); `service-memory-lessons` → `service-memory`, `service-memory-retrieval` (ADR-047); `service-memory-assist` → `service-memory-notes` (ADR-046); `service-project` → `service-config`, `service-project-checks`, `service-project-cleanup`, `service-workspace-precheck`; `service-project-checks` → `service-checks-detect`, `service-config`; `service-checks-detect` không phụ thuộc package dịch vụ nào (ADR-029); `service-project-cleanup` không phụ thuộc package dịch vụ nào (ADR-022); `service-workspace-precheck` cũng vậy (ADR-041); `service-audit` → `service-views`, `service-diagnostics`; `service-data-cleanup` → `service-audit`, `service-settings` (ADR-042); `service-config` → `service-settings`, `service-config-trust` (đọc git qua port do `engine-host` nối); `service-config-trust` không phụ thuộc lõi hay package dịch vụ nào (ADR-034); `service-decisions`, `service-review` không phụ thuộc package dịch vụ nào (ADR-014 §2); `service-workflow-suggest` → `service-decisions` (ADR-045); `service-findings` cũng vậy (ADR-027); `service-board` → `service-station-link`, `service-board-claims`, `service-board-notes`, `service-board-take`, `service-board-plan`, `service-board-drafts`; `service-board-take` → `service-station-link` (ADR-024); `service-board-claims` → `service-station-link` (ADR-026); `service-board-notes` → `service-station-link` (ADR-043); `service-board-plan` → `service-station-link` (ADR-031); `service-board-drafts` → `service-board-plan`, `service-station-link` (ADR-033); `service-station-link` không phụ thuộc package dịch vụ nào (ADR-019 §2, ADR-023); `service-pr-feedback`, `service-pr-fix`, `service-attachments` không phụ thuộc package dịch vụ nào (ADR-030). Không import `steps`, `engine-host`, `adapters`, `providers`, `apps`.
- Entry `@aidev/kernel/testing` (helper test dùng chung của lõi) chỉ file test được import (quy tắc `kernel-testing-only-in-tests`, canh cả `@aidev/event-log/testing`); test của `services/*` được dùng entry này (ADR-013 §3, bước 5).
- `steps`, `adapters/*`, `providers/*` chỉ biết lõi, không import `services/*`.
- `apps/station` **chỉ** import `contracts`, `adapters/store` và `station-board`; không lõi, package dịch vụ, provider hay SDK AI. Không phần nào khác import `apps/station` (ADR-019 §2).
- `station-board` **chỉ** import `contracts` và `adapters/store`, không gọi mạng. Chỉ `apps/station` import nó (ADR-025).
- `ui` **chỉ** import `contracts`. Cấm import `kernel`, `steps`, `adapters`, `providers` (chặn bệnh "web chép logic core" của PoC).
- Chỉ `providers/provider-*` được import SDK vendor. Provider không import lẫn nhau.
- Chỉ `engine-host` biết danh sách provider cụ thể (nơi đăng ký vào registry) và cài đặt cụ thể của package dịch vụ (registrar, factory).
- **Khác biệt theo hệ điều hành** nằm sau một giao diện chung, mỗi hệ một file hoặc một bảng (ADR-049). `engine-host` và main hỏi hệ điều hành một lần lúc khởi động rồi truyền xuống; `kernel`, `services/*`, `steps`, `ui` không hỏi `process.platform`. Một luật lint chặn việc hỏi ngoài các chỗ đã định, kèm danh sách chỗ cũ (T-08-40); chỗ cũ chuyển khi có task chạm tới, danh sách chỉ được ngắn đi.
- Step type và kernel chỉ hỏi Jev qua `Decider` (`ctx.decide`); không ai ngoài `decision-jev` gọi HTTP tới Jev.

### 3.2 Ngân sách kích thước (lint, CI fail khi vượt)

| Đối tượng | Giới hạn |
|---|---|
| Một file `.ts/.tsx` | 400 dòng (không tính test) |
| Một hàm | 80 dòng |
| Package `kernel` (lõi) | 8 000 dòng, không gắn với phase (ADR-038) |
| Package `guard` | 1 200 dòng (ADR-038) |
| Package `event-log` | 800 dòng (ADR-038) |
| Package dịch vụ `services/*` | `project` 1 600, `project-cleanup` 300 (ADR-022), `workspace-precheck` 300 (ADR-041), `project-checks` 800, `checks-detect` 400 (ADR-029), `views` 1 000 và `session-views` 800 (ADR-035), `session-rounds` 400 (ADR-044), `agents` 1 000, `workflow-catalog` 1 000, `diagnostics` 600, `settings` 500, `memory` 3 000 (ADR-016), `memory-retrieval` 2 400 (ADR-018), `decisions` 900, `workflow-suggest` 300 (ADR-045), `audit` 1 000, `data-cleanup` 700 (ADR-042), `review` 400 và `findings` 800 (ADR-027), `config` 1 200 (ADR-014 §4) và `config-trust` 600 (ADR-034); `workflow-library` 1 000 và `workflow-dry-run` 300 (ADR-028), `workflow-kit` 300 (ADR-037), `repo-outline` 400 (ADR-040), `memory-notes` 1 400 (ADR-043), `memory-assist` 400 (ADR-046), `memory-lessons` 620 (ADR-047); `board` 1 600 (ADR-026), `station-link` 1 000 (ADR-023), `board-take` 500 (ADR-024), `board-claims` 600 (ADR-026), `board-notes` 400 (ADR-043), `board-plan` 500 (ADR-031), `board-drafts` 400 (ADR-033), `pr-feedback` 600, `pr-fix` 400 (ADR-030), `pr-review` 600 (ADR-036), `attachments` 700 (ADR-032) |
| `station-board` | 1 200 dòng (ADR-025) |
| `apps/station` | 1 600 dòng (ADR-025) |
| Một step type | 300 dòng |
| Component React | 250 dòng |
| Bundle renderer (JS + CSS trong `apps/ui/dist`) | Code (mọi thứ trừ chữ dịch) 2 176 KiB; chữ tiếng Việt 184 KiB; chữ tiếng Nhật 240 KiB; ngôn ngữ chưa khai trần → fail (ADR-048). Phần nạp lúc mở app 1,5 MiB (ADR-039) |

Ngân sách package (ADR-013 §4, bảng trần theo ADR-014 §4, trần lõi theo ADR-038): `scripts/size-check.ts` đếm từng package theo bảng `PACKAGE_LOC_BUDGETS`; vượt trần → fail. Thư mục dưới `packages/services/` không có trong bảng → fail (package mới thêm trần trong cùng PR tạo nó). Đạt 90 % trần → cảnh báo, không fail. Không nâng trần nào khi chưa có ADR. Mỗi `plan.md` chạm lõi ghi số dòng dự kiến thêm vào lõi; nếu tổng dự kiến của lõi vượt 7 200 (mức cảnh báo 90 %), plan đó đề xuất tách tiếp hoặc ADR nâng trần, quyết ở bước plan (ADR-038).

### 3.3 Kiến trúc provider và model (Q3)

Mục tiêu:
- Dùng Claude và Codex ngay. Thêm provider khác (Gemini CLI, Copilot, model nội bộ…) khi cần, **mà không sửa kernel, steps hay UI**.
- Đơn vị được gán cho một vai trò là **cặp provider + model**, không phải chỉ provider. Ví dụ: không có Codex thì reviewer vẫn chạy được bằng một model Claude khác với model của implementer.

**Hai tầng năng lực:**
- Tầng **provider**: cách chạy và kiểm soát agent (ghi file được không, chặn được từng tool không, đăng nhập thế nào).
- Tầng **model**: khả năng của từng model (structured output, effort, cửa sổ ngữ cảnh, hạng chi phí).

Một vai trò chỉ nhận cặp provider + model thoả **cả hai tầng**.

```ts
// contracts: mô tả provider — UI đọc cái này để hiển thị, không biết code provider
interface ProviderManifest {
  id: string;                          // 'claude', 'codex', ...
  displayName: string;                 // hiển thị (khoá i18n)
  roles: AgentRole[];                  // vai trò provider được phép nhận
  capabilities: {                      // năng lực của tầng provider
    write: boolean;                    // làm implementer (ghi file) được không
    readScope: 'enforced' | 'none';    // chặn được từng lần gọi tool (hook) không — 02 §7.3
    prSource?: boolean;                // chạy được trong session bắt đầu từ một PR (F10 R20); vắng = chưa
    resume: boolean;                   // tiếp tục phiên (cần cho chat)
    slashCommands: boolean;            // chạy được slash command / skill của repo qua plugin snapshot (claude true, codex false;
                                       // Codex tự nạp AGENTS.md, .agents/skills của worktree — engine không kiểm soát)
    maxTurns: boolean;                 // áp được limits.maxTurns (codex false: SDK không có option tương đương)
    isolationLevels: IsolationLevel[];
  };
  auth: { methods: ('cli-login' | 'env-key')[]; envKeys: string[]; loginHintKey: string; loginCommand?: string };
  // loginHintKey: khoá i18n trong namespace của provider (NFR-10), không chứa câu chữ cứng.
  // loginCommand: lệnh CLI nguyên văn, không dịch; UI chỉ hiện / sao chép, KHÔNG BAO GIỜ chạy. Bỏ trống khi provider chỉ dùng env-key.
}

interface ModelInfo {                  // provider trả qua listModels(); có danh sách tĩnh dự phòng
  id: string;                          // 'claude-opus-…', 'gpt-…' (id thật của vendor)
  alias?: string;                      // 'opus', 'sonnet' — hiển thị, cho phép ghi ngắn trong workflow
  family: string;                      // nhóm để so "khác model" (ví dụ 'claude-opus', 'claude-sonnet', 'gpt')
  capabilities: {
    structuredOutput: boolean;         // cần cho reviewer
    image?: boolean;                   // nhận ảnh đính kèm (F18 R11); thiếu = chưa biết, vẫn cho gửi
    imageTokens?: { patch: number; maxEdge: number; maxTokens: number }; // cách hãng tính token của ảnh (F18 R10); thiếu = chưa đo, UI không hiện số
    effort: ('low' | 'medium' | 'high')[];
    contextTokens?: number;            // có thể thiếu ở listModels() (Claude không trả); cập nhật sau lượt đầu (modelUsage.contextWindow)
  };
  costTier: 'low' | 'mid' | 'high';    // hiển thị, cảnh báo budget
}

// cách gán cho một vai trò: CHUỖI ưu tiên, không phải một giá trị
type AgentRef = { provider: string; model: string; effort?: 'low' | 'medium' | 'high' };
interface RoleAssignment {
  chain: AgentRef[];                   // thứ tự ưu tiên, ví dụ reviewer: [codex/gpt-…, claude/opus, claude/sonnet]
  diversity?: 'model' | 'provider' | 'none';  // chỉ cho reviewer: khác implementer ở mức nào (mặc định 'model')
  onUnavailable?: 'fail' | 'next';     // lỗi lúc chạy (model_unavailable/quota): dừng hay thử mục kế tiếp (mặc định 'fail')
}

// engine-host: đăng ký
registry.register(claudeProvider);     // import từ providers/provider-claude
registry.register(codexProvider);
```

**Resolve lúc tạo session** (`resolveAgent(role, ctx)`, 02 §7.2). Duyệt `chain` theo thứ tự, lấy mục **đầu tiên dùng được**. Một mục bị bỏ qua khi rơi vào một trong các trường hợp sau:

| Lý do bỏ qua | Ví dụ |
|---|---|
| Provider chưa đăng nhập / thiếu khoá | Máy không có Codex CLI → bỏ qua `codex/*` |
| Model không có trong `listModels()` của tài khoản | Gói không có `opus` |
| Provider không nhận vai trò này / thiếu năng lực tầng provider | `codex` cho `implementer` (`write: false`) |
| Model thiếu năng lực vai trò cần | Model không có `structuredOutput` cho `reviewer` |
| Vi phạm `readScope` | Project `readScope: worktree`, provider `readScope: 'none'` (Codex) và chưa bật `allowUnscopedProviders` |
| Bị ràng buộc nhóm loại (`team_restricted`) | `.aidev/project.yaml` có `restrict.providers: [claude]` → bỏ qua `codex/*` (02 §12.1) |
| Session bắt đầu từ một PR, provider chưa khai `prSource` (`pr_source`) | Bản đầu: bỏ qua `codex/*`, dùng mục kế tiếp (F10 R20) |
| Vi phạm `diversity` | Reviewer `diversity: model`, mục này cùng model với implementer đã resolve |

- Không mục nào dùng được → **không tạo session**. Hộp thoại Session mới hiện lý do của từng mục và gợi ý sửa (đăng nhập, thêm model vào chuỗi, hạ `diversity`).
- Kết quả resolve (mục được chọn + lý do bỏ qua từng mục trước nó) ghi vào **snapshot** và hiển thị nguyên văn ở Xem trước (F02) và header session (F03).
- **Dự phòng lúc chạy** chỉ khi `onUnavailable: next`, chỉ đi tiếp **trong chuỗi đã snapshot**, phải thoả lại các điều kiện trên, và ghi event `agent_fallback {from, to, reason}`. Mặc định `fail`, để không âm thầm đổi sang model đắt hơn hoặc yếu hơn.

**Mặc định built-in** (người dùng đổi ở Settings › Agent, F12):

| Vai trò | Chuỗi mặc định | `diversity` |
|---|---|---|
| `implementer` | claude/opus → claude/sonnet | — |
| `reviewer` | codex/(model mặc định của Codex) → claude/opus → claude/sonnet | `model` |
| `planner` | claude/opus → codex → claude/sonnet | — |
| `assistant` (chat) | claude/sonnet → claude/opus → codex | — |

Ví dụ: máy chỉ có Claude, implementer resolve ra `claude/opus`. Reviewer bỏ qua `codex` (chưa đăng nhập), bỏ qua `claude/opus` (trùng model với implementer), và chọn `claude/sonnet`.

**Vai trò gốc và vai trò tuỳ chỉnh.** Vai trò quyết định *ai chạy* (chuỗi provider + model) và *được phép gì* (năng lực, tool profile, `diversity`). Vai trò **không** phải prompt: agent làm gì do prompt của bước quyết định.
- **4 vai trò gốc cố định** (khai báo ở `contracts`; resolve ở `service-agents`, ADR-013): `implementer`, `reviewer`, `planner`, `assistant`.
- **Vai trò tuỳ chỉnh** kế thừa một vai trò gốc, dùng khi một loại việc cần **chuỗi model riêng**. Ví dụ: viết test dùng sonnet cho rẻ, review bảo mật luôn dùng opus.

```ts
interface RoleDefinition {
  id: string;                          // [a-z][a-z0-9-]{1,30}; không trùng 4 vai trò gốc
  base: 'implementer' | 'reviewer' | 'planner' | 'assistant';
  label: string | { vi?: string; ja?: string };  // hiển thị; chuỗi = một nhãn cho mọi ngôn ngữ; object cần ít nhất một ô, ô trống → hiện ô kia
  description?: string;
  chain?: AgentRef[];                  // bỏ trống = dùng chuỗi của vai trò gốc
  diversity?: 'model' | 'provider' | 'none';   // chỉ khi base = reviewer; bỏ trống = của vai trò gốc
  onUnavailable?: 'fail' | 'next';
  instructions?: string;               // chỉ ở .aidev/roles.yaml: file hướng dẫn của vai trò (F12 R6d)
}
```

```yaml
# Settings › Agent (cấp app) hoặc .aidev/roles.yaml (cấp project, đọc từ commit cấu hình — 02 §3.9)
schema: aidev/roles@1
roles:
  tester:            { base: implementer, label: Viết test,     chain: [claude/sonnet, claude/opus] }
  security-reviewer: { base: reviewer,    label: Review bảo mật, chain: [claude/opus, codex] }
  db-reviewer:       { base: reviewer,    label: { vi: Review CSDL, ja: DBレビュー }, instructions: roles/db-reviewer.md }
```

Quy tắc vai trò tuỳ chỉnh:
- **Kiểm soát luôn theo vai trò gốc**: năng lực bắt buộc, tool profile được phép, `diversity`, `readScope`. Vai trò tuỳ chỉnh chỉ đổi *chuỗi model*, *nhãn* và *file hướng dẫn* (F12 R6d), không mở thêm quyền nào.
- **`diversity` so với implementer thật của session.** Implementer có thể là `implementer` hoặc một vai trò có `base: implementer` mà bước ghi file đầu tiên dùng.
- **Nguồn và ghi đè:** app (Settings) < project (`.aidev/roles.yaml` ở commit cấu hình). Cùng `id` thì project ghi đè chuỗi model, nhưng **không được đổi `base`**. Đổi `base` thì validate báo lỗi.
- **Workflow tham chiếu vai trò chưa khai báo:** lỗi validate, kèm gợi ý dùng vai trò gốc.
- **Định nghĩa vai trò được đưa vào snapshot** cùng workflow (INV-04).

Quy tắc:
- **Thêm provider** = package mới `providers/provider-<id>`:
  - cài `AgentProvider` (02 §5) + `ProviderManifest` + `listModels()` (hoặc danh sách tĩnh);
  - qua **bộ test contract** `provider-testkit`: abort ≤ 5 s, usage đúng, che secret, map lỗi, tool profile được tôn trọng;
  - thêm 1 dòng `register` ở `engine-host`.

  Không sửa chỗ nào khác.
- **Thêm model** của provider đã có: không cần code nếu provider trả về qua `listModels()`; nếu không, cập nhật danh sách tĩnh trong package provider.
- Registry **từ chối** gán vai trò không khớp năng lực của cả hai tầng.
- v1:
  - `claude`: mọi vai trò.
  - `codex`: `reviewer`, `planner`, `assistant` (chỉ đọc, sandbox read-only của Codex).

  Cho Codex ghi file = ADR riêng (cần lớp kiểm soát tương đương hook `PreToolUse` của Claude).
- Settings, hộp thoại Session mới, màn hình session lấy danh sách provider/model từ registry qua API — không có danh sách cứng trong UI (lỗi `webParity` của PoC).
- Phiên bản SDK của mỗi provider được ghim; nâng cấp = PR riêng chạy lại test contract + fixture replay.

### 3.4 Decision provider — Jev (F14)

Agent provider (Claude, Codex) *làm việc* và trả text tự do. **Decision provider** chỉ *chọn* trong tập phương án đã khai báo và trả **xác suất**. Ở v1, decision provider là Jev của TypeSafe. Đây là registry thứ hai, độc lập với agent provider.

```
 step type / điểm built-in
        │ ctx.decide.ask(point, {state, question, threshold, on_uncertain})
        ▼
 kernel/decider: registry, cổng DecisionGateway (lõi, ADR-014 §2)
        │
        ▼
service-decisions: bật? ngân sách? memo? ── che secret, cắt state ── xáo phương án + "other"
        │                                                              │
        │                                         decision-jev ──HTTPS──▶ api.typesafe.ai/v1/systemone
        │                                                              │   (hoặc api.aimlapi.com/v1/decisions)
        ▼                                                              ▼
 resolveDecision (contracts, hàm thuần): xác suất ≥ ngưỡng? ── có ──▶ nhãn (source: jev)
        │ không / lỗi / timeout 15 s
        ▼
 on_uncertain: human (thẻ "Cần bạn", kèm xác suất gợi ý) | default | fail
        │
        ▼
 decisions + event decision_made — lõi ghi cùng transaction với kết quả bước (INV-16)
```

Vì sao làm như vậy:
- **Quyết định thành dữ liệu đo được.** Mỗi lần rẽ nhánh có xác suất, ngưỡng và nguồn, nên Owner xem lại được, và đổi ngưỡng bằng số liệu eval (F14 R20) chứ không theo cảm giác.
- **Rẻ và nhanh hơn hỏi agent.** Agent chỉ còn làm việc nặng; câu hỏi phân loại, so khớp, kiểm tra đã-xử-lý đi qua Jev.
- **Ranh giới rõ.** Jev chỉ chọn nhãn trong tập đã khai báo. Jev không bao giờ là quyền, không duyệt, không override, không thay lớp bảo mật nào (INV-15). Khi không chắc, quyết định lên người hoặc theo hướng an toàn.

Điểm dùng Jev ở v1:
- Step `decide` cho tác giả workflow.
- Gợi ý "vượt phạm vi" trên thẻ duyệt (chỉ hiển thị).
- Finding đã xử lý chưa / hai finding có trùng không trong `review`.
- Gợi ý workflow phù hợp với yêu cầu vừa nhập ở hộp thoại Session mới.

Chi tiết ở F14 §4.4.

## 4. Giao tiếp và API

- **Một API duy nhất** cho engine: `EngineApi` khai báo trong `contracts` gồm `commands` (thay đổi trạng thái), `queries` (đọc), `subscribe` (luồng event). Chi tiết ở 02 §11.
- Mỗi message có `apiVersion`; engine từ chối version không khớp.
- Renderer gọi `window.aidev.call(name, input)` / `window.aidev.subscribe(topic, cb)` (preload, `contextBridge`). Input/output đều validate bằng zod ở **cả hai đầu**.
- **Bridge riêng của desktop** (không qua `EngineApi`, cho việc chỉ process main làm được): `window.aidev.dialog.pickFolder()`, và `window.aidev.audit` cho khoá audit (ADR-007, F12 R12b):
  - `state()` → `{status: 'ok' | 'no_safe_storage' | 'active_key_lost', activeKeyId?, createdAt?, keyCount}`; **không bao giờ** trả vật liệu khoá;
  - `rotateKey()`, `resetKey(reason)`: main làm việc với `safeStorage` rồi gửi keyring mới cho engine qua kênh điều khiển main ⇄ engine; engine ghi `key_rotated` / `key_reset`. Chỉ chạy khi engine sẵn sàng; engine không chạy (đang khởi động, đã dừng, đang chạy lại) → lỗi `conflict` + `reason: engine_unavailable`, tệp khoá giữ nguyên, UI báo "Engine đang không chạy, thử lại sau".
  - Trạng thái khoá chỉ đổi lúc khởi động hoặc khi người dùng thao tác, nên UI đọc `state()` khi mở app và sau mỗi thao tác; không có topic riêng.
  - **Một bộ tên duy nhất** `ok | no_safe_storage | active_key_lost` (kiểu `AuditKeyStatus` trong `contracts`) cho cả bridge lẫn kênh điều khiển main ⇄ engine; không có bộ tên nội bộ thứ hai cần ánh xạ. Trường hợp ADR-007 gọi là `unavailable` mang tên `no_safe_storage`.
- `window.aidev.engine` cho kết nối tới engine (§2 ý 2, F16 R29); engine không tự báo được cái chết của chính nó nên đây không phải topic của `EngineApi`:
  - `state()` → `EngineConnection` (kiểu trong `contracts`, một bộ tên cho main, preload và UI): `{state: 'starting' | 'ready' | 'down' | 'stopped', generation, cause?, restarting?, problem?}`. `generation` tăng mỗi lần main mở engine mới; `cause` (`exited` | `fatal`) và `restarting` chỉ có khi `down`; `problem: 'data_too_new'` khi dữ liệu do bản app mới hơn ghi (F16 R29), main không tự mở lại;
  - `onState(cb)`: main đẩy cho **mọi** cửa sổ mỗi lần trạng thái đổi; trả hàm huỷ;
  - `restart()`: nút "Thử lại", chỉ có tác dụng khi `down` và `restarting: false`.
- `window.aidev.window.dataDirNotPrivate()` → đường dẫn thư mục dữ liệu mà app không đặt được quyền riêng (§5.1, F16 R33), hoặc `null`. Chỉ cửa sổ chính hỏi, một lần lúc mở.
- Một kết nối subscribe cho cả app; UI lọc theo topic (bài học PoC: mỗi panel tự mở SSE).
- Event tới UI được gộp (batch) tối đa 10 lần/giây; transcript dài được đọc theo trang.

## 5. Dữ liệu

### 5.1 Nơi lưu
```
<AIDEV_HOME>/                      (mặc định: thư mục userData của Electron; đổi được bằng AIDEV_HOME —
                                    khi đó userData = <AIDEV_HOME>/electron, để `Local State` đi cùng khoá)
  aidev.db                         SQLite (WAL): trạng thái + event miền
  backup/aidev-v<N>-<giờ UTC>.db   bản chép `aidev.db` trước khi nâng cấu trúc; giữ tối đa ba bản, xoá sau 30 ngày (F16 R32)
  engine.lock                      khoá một engine mỗi thư mục (F16 R22); file rỗng, xoá khi không có engine chạy cũng không sao
  audit-keys.json                  keyring HMAC, từng khoá mã hoá bằng safeStorage (ADR-007);
                                    chép sang user/máy khác thì không kiểm được MAC của dữ liệu cũ
  model-lists.json                 danh sách model đã đọc của từng provider, kèm lúc đọc và mã băm tài khoản (F12 R6); xoá được
  station-key.json                 (F17) khoá của máy để nối trạm tin, mã hoá bằng safeStorage như keyring audit
  tmp/attachments/                 (F18) bản nháp đính kèm chưa gửi; xoá hết khi mở app
  sessions/<sessionId>/
     inputs/                       (F18) ảnh, file chữ đã gửi; tên file là mã băm
     transcript/<stepRunId>-<turn>.jsonl   stream agent nguyên văn (đã che secret)
     artifacts/…                   output của step (diff, báo cáo check, findings)
     decisions/<decisionId>.json   state đã gửi tới Jev (đã che secret)
  worktrees/<sessionId>/           git worktree của session
  pr-command/pr-*/                 (F10 R6e) bản sạch tạm cho lệnh tạo PR có `pr.env`; xoá khi lệnh xong
  logs/main-YYYYMMDD.log           log kỹ thuật của main (JSON lines); Phase 1 gồm cả stdout / stderr của engine
  logs/engine-YYYYMMDD.log         log kỹ thuật của engine (xoay vòng)
```

Thư mục này chỉ tài khoản đang dùng app đọc và ghi được. Trên Linux app tạo và giữ nó ở quyền `0700` (T-13-31).

### 5.2 Mô hình bảng (rút gọn — đầy đủ ở 02 §10)

| Bảng | Vai trò |
|---|---|
| `projects` | Repo đã đăng ký |
| `sessions` | **Nguồn sự thật** trạng thái session; `parent_id` cho session con |
| `step_runs` | Mỗi lần chạy một bước (kể cả lần thử lại): vòng (`iteration`), lý do chạy (`cause` + step run gây ra), commit trước/sau, commit đã kiểm |
| `loop_counters` | Bộ đếm `max_attempts` theo cặp (bước trượt → bước đích); không reset khi resume (INV-18) |
| `findings` + `finding_occurrences` | Finding có định danh ổn định qua các vòng (`fingerprint`), vòng đời open → resolved / reopened / dismissed; mỗi lần bị báo lại là một occurrence |
| `step_run_feedback` | Finding nào đã được đưa vào prompt của lượt sửa nào |
| `agent_turns` | Một lượt agent: provider, model, usage, đường dẫn transcript |
| `approvals` | Điểm chờ người: loại, quyết định, ai, khi nào |
| `events` | Event miền (nhỏ), chuỗi hash + HMAC; **không** chứa token stream |
| `decisions` | Mỗi quyết định Jev / người / mặc định / memo: câu hỏi, xác suất, ngưỡng, nhãn, nguồn, model, độ trễ, token |
| `workflow_snapshots` | Nội dung workflow + policy đã băm, bất biến (gồm phiên bản các nguồn memory và chiến lược memory) |
| `memory_units` + `memory_fts` + `memory_links` | Cache index của các nguồn memory theo phiên bản (dựng lại được, không phải nguồn sự thật) |
| `memory_usage` | Mục memory nào được chèn / được đọc ở step run nào, theo chiến lược nào (`active` / `shadow`), vì sao, ≈ bao nhiêu token |
| `memory_eval_runs` | Kết quả eval chiến lược memory trên dataset của project |
| `memory_notes` + `memory_batches` + `memory_commits` | Ghi nhớ tạm trên máy này, từng lần chốt bài học, commit memory do engine tạo (căn cứ cho ngoại lệ policy) |
| `personal_memory` | Ghi chú cá nhân, chỉ trên máy này |
| `leases` | Khóa "một executor mỗi session" |
| `settings` | Cấu hình app |

**Quy tắc ghi:** thay đổi trạng thái + event miền trong **một transaction**; chỉ phát event ra UI **sau commit** (outbox). Không có code nào dựng lại trạng thái bằng cách quét event.

## 6. Kiến trúc bảo mật

### 6.1 Vùng tin cậy

| Vùng | Tin cậy | Ghi chú |
|---|---|---|
| Người dùng + UI | Tin cậy | Nguồn duy nhất của lệnh duyệt / thay đổi cấu hình |
| Engine | Tin cậy | Chạy code của app |
| Repo đích (code, `.aidev/`) | **Bán tin cậy** | Cấu hình chỉ lấy từ commit cấu hình (02 §3.9); lệnh trong `.aidev/` phải được tin cậy khi đăng ký **và mỗi khi đổi**, kể cả do đồng đội commit; workflow, `prompt_file` và file lệnh mà prompt gọi phải được tin cậy theo nội dung trước khi chạy (INV-21) |
| aidev trên máy dev khác (nhìn từ phía nhóm) | **Không tin cậy** cho mục đích nhóm | Dev có toàn quyền trên máy mình (sửa app, override, bỏ qua finding). Nhóm chỉ tin CI + branch protection + `aidev-cli verify` (§6.5) |
| Kho memory nhóm (`.aidev/memory/` ở commit base) | **Bán tin cậy** | Đã qua người duyệt + review PR; vẫn có thể chứa chỉ thị độc hại lọt qua → luôn đưa vào prompt trong khung dữ liệu (INV-20) |
| Agent + mọi thứ nó tạo ra (file, output, process) | **Không tin cậy** | Có thể bị prompt injection |
| Output của check | **Không tin cậy** về nội dung | Trạng thái lấy từ exit code; summary chỉ để hiển thị |
| Trạm tin và thẻ do người khác viết (F17) | **Bán tin cậy** | Nội dung thẻ là dữ liệu: máy chỉ chạy đúng nội dung người phụ trách đã nhận trên máy đó (INV-22), bằng workflow đã tin cậy (INV-21); trạm không ra lệnh cho máy nào. App chỉ nối với đúng chứng chỉ người dùng đã xác nhận (F17 R2) |
| Decision API (Jev) | **Bán tin cậy** | Kết quả chỉ là nhãn trong tập đã khai báo + xác suất; state đầu vào có thể chứa text do agent tạo (prompt injection) → không bao giờ là quyền (INV-15) |

### 6.2 Các lớp kiểm soát (defense in depth)

| Lớp | Cơ chế | Vai trò |
|---|---|---|
| L0 — Không có đường tới control plane | IPC only, không cổng TCP; cấu hình session bất biến (snapshot) | Agent không tự duyệt, không đổi luật |
| L1 — Giới hạn tool + phạm vi đọc | Tool profile theo vai trò; danh sách nhạy cảm built-in; `readScope` (mặc định chỉ worktree); guard hook script của người dùng — tất cả chạy trong hook `PreToolUse` do engine sở hữu (02 §7.3) | Chắc chắn với tool file của Claude; best-effort với Bash/PowerShell; không áp được cho Codex |
| L2 — Cô lập OS | Do `IsolationProvider` cung cấp. **v1: không có**, trên cả Windows lẫn Ubuntu (mức A, README §9, ADR-049) — sandbox của SDK không giữ được lệnh shell trong thư mục trên Windows. Chỗ cắm cho mức B (user Windows riêng) / C (WSL2, container + `sandbox` của SDK) | Ranh giới bảo mật thật cho Bash — khi có |
| L3 — Hậu kiểm | Trên diff `base..HEAD` đã commit: đường dẫn bảo vệ, file thực thi/shim mới, cấu hình runner/test, test bị xoá/skip | **Quyết định cuối**; vi phạm → chặn PR, chỉ người override được |
| L4 — Push an toàn | Engine tự push: ghim SHA đã qua check (HEAD pin), `core.hooksPath` rỗng, env sạch, refspec tường minh | Không chạy hook do agent cài; đẩy đúng commit đã kiểm |
| L5 — Ghi vết | Event có chuỗi hash + HMAC (khóa trong safeStorage) | Phát hiện sửa log |

### 6.3 Mô hình đe doạ (rút gọn)

| Mối đe doạ | Kiểm soát | Rủi ro còn lại |
|---|---|---|
| Agent tắt bước duyệt PR / tự duyệt | L0 | — |
| Agent ghi `.github/workflows`, `.husky`, `.claude`, `.aidev` | L3 (chặn PR) | Không còn (L3 luôn bật) |
| Agent làm check pass giả (sửa test, cấu hình runner, file shim `npm.cmd`) | Check chạy trên **cây sạch** của commit (02 §6.4, `git clean -ffdx` xoá cả repo lồng); L3 phát hiện shim/cấu hình | Test bị "rút ruột" có chủ đích → reviewer + người duyệt |
| Agent đọc secret (`~/.ssh`, token gh, repo khác) và gửi ra ngoài | Env allowlist (không truyền token vào process agent); L1: danh sách nhạy cảm (rule deny của provider + hook, 02 §7.3) + `readScope: worktree` + guard hook; mức B/C (sau): chặn ở OS | **Còn qua Bash/PowerShell (lách được) và qua Codex khi bật `allowUnscopedProviders`** — UI ghi rõ (README §9) |
| Agent cài hook git trong repo chính | Worktree dùng `core.hooksPath` riêng; L4 | — |
| Agent sửa `aidev.db` | L5 phát hiện; mức B/C ngăn | **Mức A: chỉ phát hiện** (DPAPI cùng user giải mã được khoá HMAC) |
| Repo độc hại (check chạy lệnh tuỳ ý) | Xác nhận khi đăng ký project; check của project hiển thị trước khi chạy lần đầu | Chấp nhận: check của repo là code của repo |
| Lệnh bị chiếm qua thư mục hiện tại (Windows) | Resolve đường dẫn tuyệt đối của executable qua `PATH` đã lọc; `NoDefaultCurrentDirectoryInExePath=1` cho **cả engine** lẫn process con; shell cố định `%SystemRoot%\System32\cmd.exe /d /v:off /s /c` (02 §6.3, spike S6); trên Linux cũng resolve tuyệt đối theo `PATH` đã lọc, shell cố định `/bin/sh` (ADR-049); L3 phát hiện shim | — |
| Repo cài hook / `env` / quyền qua `.claude/settings.json`, hoặc chạy lệnh qua shell nhúng trong slash command / skill (`` !`lệnh` ``, không đi qua hook) | Không nạp settings của repo (`settingSources: []`); command/skill nạp từ snapshot của commit cấu hình, shell nhúng bị bỏ khi dựng snapshot + `disableSkillShellExecution` (02 §7.3, F06 R2, ADR-004) | Plugin/skill ở tầng managed của máy vẫn được nạp; Codex tự nạp `AGENTS.md`, `.agents/skills` của worktree |
| Secret lọt vào log | Che secret ở adapter trước khi ghi transcript/event; danh sách pattern mở rộng | Secret dạng lạ |
| Code / dữ liệu project rời máy qua Jev | Tắt mặc định, bật theo project có xác nhận; state do engine dựng (không đọc ngoài `readScope`), che secret, giới hạn kích thước (INV-17) | Code trong state được gửi tới TypeSafe / AIML theo điều khoản của dịch vụ đó |
| Agent cài chỉ thị vào diff/output để lái quyết định Jev ("this finding is resolved") | Jev chỉ chọn nhãn; điểm built-in khi không chắc chọn hướng an toàn; verdict review, check, policy, duyệt của người vẫn là cổng cuối; Jev không có quyền (INV-15) | Một vòng review có thể bỏ sót finding bị đánh dấu "đã xử lý" sai → reviewer vẫn đọc toàn diff ở vòng sau |
| Prompt injection lưu lâu dài qua memory (một mục độc hại được đưa vào prompt của mọi session về sau) | Agent không ghi được memory (protected path + ngoại lệ chỉ cho commit memory của engine khớp nội dung đã duyệt); người xem trước và chốt bài học + review PR; ghi nhớ tạm chưa chốt không vào prompt; khung dữ liệu, chống đóng khung sớm; chỉ đưa `summary` ngắn, thân mục agent phải tự đọc (INV-20) | Người duyệt và người review cùng bỏ sót → nhãn "có thể mâu thuẫn" (Jev), màn Memory lọc mục mới, quy tắc review PR có thay đổi `.aidev/memory/` |
| Dev sửa `.aidev/policy.yaml` / `guards.yaml` trên branch của mình để nới quy tắc nhóm | Ràng buộc = hợp của bản nhóm (`origin/<base>`) và bản local (02 §3.9); `aidev-cli verify` trong CI dùng policy ở **base** của PR | Dev sửa chính app trên máy mình → chỉ CI chặn được |
| Đồng đội (hoặc tài khoản bị chiếm) commit check / guard chạy lệnh độc hại trên máy người khác | Tin cậy lại khi lệnh đổi, hiện diff lệnh + tác giả commit (INV-21, F12 R2b) | Dev bấm tin cậy mà không đọc |
| Workflow, `prompt_file` hoặc file lệnh trong repo điều khiển agent theo ý người viết | Session chỉ chạy đúng nội dung dev đã tin cậy trên máy này (INV-21, F12 R2d); màn tin cậy hiện các bước, profile, toàn văn prompt và file lệnh, commit, tác giả; lưu ý khi PR không có bước duyệt; `policy` vẫn tự chèn trước `git.pr` (INV-08) | Dev bấm tin cậy mà không đọc; skill và CLAUDE.md mà workflow bật được làm sạch (ADR-004) nhưng chưa nằm trong tập tin cậy |
| Branch của dev này đè branch của dev khác trên remote | Namespace `aidev/<user>/`, kiểm `ls-remote`, adapter chỉ push vào namespace của mình, không force (F10 R1, R7) | — |
| Khoá Jev lọt sang agent | Khoá chỉ có trong env của engine; env agent là allowlist (02 §5) | — |

### 6.4 Electron hardening
`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP chặt, không tải nội dung từ xa, chặn `window.open`/điều hướng, chỉ một preload với API tối thiểu. Bản phát hành bật Electron fuses: tắt `runAsNode`, biến `NODE_OPTIONS`, đối số inspect; bật kiểm toàn vẹn asar, chỉ nạp app từ asar, mã hoá cookie *(ADR-001; bản E2E bật lại fuse inspect — ADR-008)*.

### 6.5 Nhiều dev trên một repo
Mỗi dev cài và dùng aidev riêng; không có server chạy session chung (README §4). Phần dùng chung là remote git, PR, CI, `.aidev/` đã commit và, khi nhóm dùng, bảng việc trên trạm tin (F17). Trạng thái thẻ chỉ để phối hợp, không thay CI hay branch protection.

- **Ranh giới tin cậy:** mọi kiểm soát trong app (policy, override có lý do, bỏ qua finding, Jev, guard) bảo vệ **dev đang dùng app**. Nhóm không có lý do để tin kết quả do app trên máy người khác báo lên; nhóm tin **CI + branch protection**.
- **`aidev-cli verify --base <sha> --head <sha> [--format md|json] [--strict-memory]`** cho CI của nhóm (không cần DB, không gọi agent, không gọi Jev, không mạng). **Diff của PR** = cây ở head so với **điểm tách nhánh** (merge-base của base và head), như diff PR trên GitHub: thay đổi mới trên nhánh đích sau điểm đó không tính vào PR. Nhiều điểm tách nhánh (lịch sử merge chéo) thì gộp thay đổi so với từng điểm. Thiếu lịch sử để tìm chắc điểm tách nhánh (clone nông) → "không kiểm được", nêu cách sửa (clone đủ lịch sử, ví dụ GitHub Actions `fetch-depth: 0`), không so hai điểm `base..head` thay thế; base và head không có tổ tiên chung → cũng "không kiểm được".
  1. Chạy policy = mặc định + `policy.yaml` ở **base** của PR (không dùng bản ở head, để PR không tự nới policy của chính nó) trên diff của PR.
  2. Kho memory: lint kho ở head (F15 R15, R21). PR chạm `.aidev/memory/**`: báo "cần người review memory" (cảnh báo; `--strict-memory` để fail), lỗi lint làm fail. PR không chạm: lỗi lint có sẵn ở head chỉ là cảnh báo, không làm fail. CI không có `memory_commits` của máy dev nên không kiểm được ngoại lệ INV-20.
  3. Diff của PR có thay đổi `.aidev/**` khác (`policy`, `guards`, `checks`, `project`, `roles`, workflows): **fail** mặc định với thông báo "PR thay đổi cấu hình nhóm", trừ khi CI cho phép (`--allow-config-change`) — nhóm nên gán CODEOWNERS cho `.aidev/`.
  4. Đọc trailer `Aidev-*` và mục nguồn gốc trong PR (F10 R6) để in báo cáo; không dựa vào chúng để quyết định pass/fail.

  Policy override trên máy dev **không** có hiệu lực ở `verify`; nhóm tự quyết bằng cơ chế review của mình.
- **Nhận diện:** branch `aidev/<user>/…`, commit mang danh tính dev + trailer `AI-Agent`, PR có label `aidev` và mục nguồn gốc (F10).
- **Cùng phiên bản:** `requires` trong `.aidev/project.yaml` và quy tắc phiên bản schema (02 §3.9b) giữ các bản app khác nhau trong nhóm không hiểu sai cấu hình của nhau.

## 7. Luồng chạy chính

### 7.1 Tạo và chạy session
```
UI: hộp thoại Session mới — yêu cầu "Thêm validate email", chọn workflow "implement", bấm Bắt đầu
 → commands.session.create {workflowId, request, params, projectId}
Engine:
 1. fetch base (F10 R1c) → resolve workflow (built-in < user < project@commit cấu hình), áp ràng buộc nhóm (02 §3.9, §12.1), validate yêu cầu + params
 2. snapshot workflow + policy + agent resolution → workflow_snapshots
 3. INSERT session(state=queued) + event(session_created)   [1 transaction]
 4. scheduler: còn slot? → acquire lease → state=running
 5. workspace.prepare (worktree tại base sha)
 6. runner duyệt các bước: step_run(running) → step type.run(ctx) → step_run(passed|failed)
    - bước cần người → state=waiting, nhả slot, tạo approval
 7. kết thúc: state=succeeded|failed|cancelled, nhả lease, event(session_ended)
```

### 7.2 Khôi phục sau crash
Engine khởi động → mọi session `running` có lease của executor cũ → `interrupted` (state `failed`, reason `interrupted`, `resumable = true`). Chỉ còn bước phụ (`on_fail: ignore`) mà mọi bước chính đã xong thì session vẫn `succeeded` (02 §3.7). Không tự chạy lại. Người dùng bấm Resume → chạy lại **từ đầu bước đang dở** (bước phải idempotent hoặc khai báo `resumable: false`).

Quy tắc trên chỉ đúng khi engine cũ đã chết, nên mỗi `AIDEV_HOME` chỉ có một engine: engine lấy khoá `engine.lock` trước khi mở DB, không lấy được thì không khởi động (F16 R22).

## 8. Công nghệ

| Hạng mục | Chọn | Lý do | Phương án thay |
|---|---|---|---|
| Vỏ desktop | **Electron** | SDK Claude/Codex là package Node và spawn CLI → cần Node; Electron có sẵn Node trong main/utilityProcess | Tauri: phải kèm Node sidecar → 2 runtime, đóng gói phức tạp hơn |
| Ngôn ngữ | TypeScript strict | Một ngôn ngữ cho UI + engine | — |
| UI | React + Vite; TanStack Query (cache, invalidate theo event); Radix primitives (a11y) | Đơn giản, phổ biến | — |
| Editor workflow | CodeMirror 6 với JSON Schema sinh từ zod; engine kiểm lỗi *(ADR-028)* | Gợi ý, validate tức thì → custom workflow dễ; nhẹ hơn Monaco nhiều lần | Monaco + monaco-yaml; form editor (phase sau) |
| DB | SQLite WAL qua **`better-sqlite3` 13.x** (prebuild N-API, một file `.node` chạy được ở Node lẫn Electron, không rebuild; chỉ adapter store import) | Một file, transaction thật; cùng bản SQLite ở app, CLI và test *(ADR-005)* | `node:sqlite` khi toolchain ≥ Node 24.15 và module lên Stable (ADR mới) |
| Schema | zod → JSON Schema | Một nguồn cho validate UI, engine, YAML | — |
| Test | Vitest; Playwright `_electron` cho E2E | Chạy được trên runner Windows và Ubuntu của CI | — |
| Lint | ESLint + dependency-cruiser + `max-lines` | Ép quy tắc 3.1, 3.2 | — |
| i18n | i18next (+ react-i18next); tệp `vi.json`, `ja.json`; khoá chuỗi tiếng Anh | Phổ biến, hỗ trợ plural/interpolation; kiểm thiếu khoá trong CI | FormatJS |
| Font | Font hệ thống có glyph Việt + Nhật: Windows dùng Segoe UI + Yu Gothic UI / Meiryo; Ubuntu dùng font mặc định + Noto Sans CJK JP | Không phải đóng gói font | Noto Sans JP (đóng gói) |
| Đóng gói | electron-builder, target **Windows NSIS x64** và **Ubuntu `.deb` x64** (ADR-049) | Bản cài + gỡ chuẩn của từng hệ; `.deb` cài kèm hồ sơ AppArmor để hộp cát ở §6.4 luôn bật | electron-forge (Squirrel); AppImage, Snap (ADR-049) |

### 8.1 Desktop hay web localhost (Q1)

| Tiêu chí | Electron | Web localhost |
|---|---|---|
| Agent gọi được control API | **Không** (IPC) | Có, trừ khi thêm token + bảo vệ token khỏi agent |
| Thông báo OS, tray, mở thư mục | Có sẵn | Hạn chế |
| Phân phối | Bản cài (đo ở S1: 312 MiB khi kèm cả hai CLI; Phase 1 chỉ kèm `claude.exe` — ADR-001) | `pnpm start` / `npx` |
| Giữ khóa bí mật | safeStorage | Tự làm |
| Chạy headless / CI | Qua `aidev-cli` (cùng engine), `AIDEV_HOME` riêng, không dùng chung với app. Không có lệnh duyệt / tin cậy (INV-10): session cần duyệt hoặc project cần tin cậy thì chạy trong app desktop | Có sẵn |

Kết luận đề xuất: **Electron**. Engine tách package nên vẫn có thể thêm vỏ web sau này nếu cần, khi đó bắt buộc ADR về xác thực.

## 9. Spike (Phase 0)

| ID | Câu hỏi | Kết quả cần có |
|---|---|---|
| S1 | Agent SDK (Claude) và Codex SDK chạy trong Electron `utilityProcess` ở bản **đóng gói** trên Windows (binary CLI trong asar-unpacked) | Demo + cấu hình đóng gói |
| S2 | Hook `PreToolUse` trên Windows: độ trễ khi gọi guard script (Node, PowerShell); chuẩn hoá đường dẫn (junction, tên 8.3, tiền tố long path `\\?\`); thêm lớp `permissions.deny` của Claude Code (`Read(...)`) qua `managedSettings` có hoạt động cùng `dontAsk` không | Thiết kế chuỗi kiểm tra 02 §7.3 + số đo độ trễ |
| S3 | `outputFormat: json_schema` (Claude) và `outputSchema` (Codex) cho reviewer — độ tin cậy, hành vi khi sai schema | Quy tắc parse/thử lại cho F07 |
| S4 | Chạy slash command / skill của repo qua SDK (`settingSources: ['project']`, `skills`) — ví dụ một command trong `.claude/commands/` của repo | Cách khai báo trong step `agent` (F06) — khả năng tuỳ chọn |
| S5 | SQLite trong Electron: `better-sqlite3` rebuild vs `node:sqlite` | Chọn 1 + ADR |
| S6 | Windows: kill cây tiến trình (Job Object), chặn tìm lệnh ở cwd, đường dẫn 8.3 (`realpath.native`); git: `git lfs push` đúng sha khi tắt hook, worktree + submodule + sparse-checkout trên repo lớn | Thư viện `adapters/process`, `adapters/git` + test |
| S7 | HMAC key trong safeStorage; xoay khóa | ADR audit |
| S8 | Playwright điều khiển Electron đóng gói trong GitHub Actions `windows-latest` | Workflow CI mẫu |
| S9 | Provider registry: cài `provider-claude` + `provider-codex` qua cùng `provider-testkit`; thử thêm một provider giả thứ ba không sửa kernel | Xác nhận contract 02 §5 đủ cho cả hai SDK |
| S10 | Jev: (1) contract thật của 2 profile (`api.typesafe.ai/v1/systemone` và `api.aimlapi.com/v1/decisions`) — ghi fixture; (2) độ trễ p50/p95, token mỗi câu hỏi; (3) độ chính xác trên dataset có nhãn 50–100 ví dụ cho mỗi điểm built-in, **gồm state tiếng Việt / tiếng Nhật**; (4) thiên lệch theo thứ tự phương án (xáo và so); (5) hành vi lỗi 413/429/529 | ADR chọn profile mặc định + ngưỡng ban đầu từng điểm + fixture cho `decision-testkit` |

## 10. Khả năng mở rộng

| Điểm mở rộng | Cách thêm | Cần sửa kernel? |
|---|---|---|
| Workflow mới | File YAML (UI editor, thư mục user, hoặc `.aidev/workflows/` của project) | Không |
| Prompt / skill | File markdown tham chiếu từ workflow; skill của Claude Code trong repo | Không |
| Check mới | Script theo contract check (02 §6) | Không |
| Quy tắc policy | Thêm vào policy file của project (02 §8) | Không |
| Step type mới | Component trong `packages/steps` theo `StepType` contract + test contract | Không (đăng ký vào registry) |
| Agent provider mới | Package `providers/provider-*` theo `AgentProvider` contract + test contract | Không |
| Decision provider mới | Package `providers/decision-*` theo `DecisionProvider` contract (02 §5b) + `decision-testkit` | Không |
| Điểm quyết định mới | Trong workflow: step `decide` (không cần code). Điểm built-in mới: ADR + dataset eval | Không |

## 11. Quan sát và chẩn đoán
- Log kỹ thuật có cấu trúc (JSON lines) theo ngày, mức `info` mặc định.
- Nút "Xuất gói chẩn đoán" (F12 R12): UI chọn thư mục bằng `window.aidev.dialog.pickFolder()` rồi gọi command `diagnostics.export({targetDir, includeTranscripts?: false})` → `{path, bytes}`.
  - Engine ghi `aidev-diagnostics-<thời điểm>.zip`: log + phiên bản + cấu hình (đã che secret). **Không bao giờ** gồm mã nguồn.
  - Transcript chỉ có khi người dùng đánh dấu và xác nhận, vẫn qua bộ che secret.
  - Luôn che: token / API key, giá trị biến môi trường, nội dung `.env` và file nhạy cảm (02 §7.3), khoá audit (ADR-007).
  - Thư mục không ghi được → lỗi `invalid_input`.
- Màn hình Settings hiển thị: phiên bản SDK, mức isolation thực tế, trạng thái đăng nhập provider, trạng thái khoá + model Jev.
