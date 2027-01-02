# aidev v2 — Kế hoạch làm lại từ đầu

> Trạng thái: **APPROVED** — Owner duyệt ngày 2026-12-09 (trong chat review); sửa §6.1 (đợt 1), §7 và bảng ghi chú PoC (đợt 2) theo spike Phase 0, Owner duyệt cùng ngày; §5 thêm cột trạng thái phase (Phase 0 đạt tiêu chí thoát) và ghi spec chuyển sang `aidev-loom`, Owner duyệt cùng ngày; mục F15 và Phase 2/3 theo F15 mới (ADR-011) Owner duyệt cùng ngày; §5 điều kiện ADR-013 trước Phase 2 (ADR-012) Owner duyệt 2026-12-10; F05 có phần màn Workflows chỉ đọc ở Phase 2 (bảng feature, §5) theo quyết định của Owner khi duyệt kế hoạch Phase 2, 2026-12-15; §3 (P6), §5, §6.2, §6.3, §7 theo ADR-013 (accepted 2026-12-15), hiệu lực khi Owner merge PR #146; bảng feature, §3 (P8, P9), §4, §5 (Phase 3) đổi phạm vi theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, chờ Owner duyệt câu chữ khi merge PR; §3 (P8), §4, §5, §6, §8 (Q0), §9 thêm app trên Ubuntu theo ADR-049, Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR. Đã chốt toàn bộ Q0–Q8 (2026-12-08, mục 8–10; Q8 = Jev, F14); duyệt từng spec feature đang tiếp tục song song với Phase 0. Mọi tài liệu trong `docs/v2/` là đầu vào cho SDD: chưa có spec được duyệt thì chưa viết code.
> Owner: **Lê Bá Mùi**.
> Hệ thống hiện tại (`apps/`, `packages/`) được coi là **PoC kiểm chứng gọi SDK**. Không mang code kiến trúc sang; chỉ mang kiến thức (mục 2).

## Mục lục

| Tài liệu | Nội dung |
|---|---|
| [README.md](README.md) | Cách hiểu yêu cầu, bài học từ PoC, nguyên tắc, lộ trình, phương án làm việc, việc cần chốt |
| [01-architecture.md](01-architecture.md) | Kiến trúc: process, component, dữ liệu, bảo mật, công nghệ |
| [02-framework-spec.md](02-framework-spec.md) | Spec khung: session, workflow DSL, contract của step / agent / check / policy, store, API, bất biến |
| [03-sdd-process.md](03-sdd-process.md) | Quy trình SDD, ID, template, cổng chất lượng, vai trò |
| [features/](features/) | Spec từng chức năng F01–F18 (bảng dưới) |

| ID | Chức năng | Phase |
|---|---|---|
| [F01](features/F01-session-sidebar/spec.md) | Sidebar session dạng cây (theo ảnh tham khảo) | 1 |
| [F02](features/F02-new-session/spec.md) | Tạo session: nhập yêu cầu, chọn workflow có sẵn, chạy tự động | 1–2 |
| [F03](features/F03-session-view/spec.md) | Màn hình session: bước, hội thoại, thay đổi, kiểm tra | 1–2 |
| [F04](features/F04-chat/spec.md) | Chat tự do (chỉ đọc) | 1 |
| [F05](features/F05-workflow-library/spec.md) | Thư viện + editor workflow YAML, dry-run | 2–3 |
| [F06](features/F06-agent-step/spec.md) | Step `agent` + adapter Claude | 1–2 |
| [F07](features/F07-review-step/spec.md) | Step `review` (Codex/Claude, structured output) | 3 |
| [F08](features/F08-checks-policy/spec.md) | Step `check` (cây sạch) + `policy` (hậu kiểm) | 2 |
| [F09](features/F09-human-approval/spec.md) | Step `approval` / `input` | 2 |
| [F10](features/F10-git-workspace-pr/spec.md) | Worktree, commit, push an toàn, PR, fork | 2 |
| [F11](features/F11-fanout/spec.md) | Điều phối: `fanout` + session con | 4 |
| [F12](features/F12-projects-settings/spec.md) | Màn **Projects** (theo project) và màn **Settings** (cấp app): provider, giới hạn, mức cô lập | 1–2 |
| [F13](features/F13-audit-history/spec.md) | Audit, xác minh chuỗi, xuất, báo cáo usage | 2 |
| [F14](features/F14-jev-decisions/spec.md) | **Jev**: decision provider, step `decide`, quyết định có ngưỡng + dự phòng + audit | 2–3 |
| [F15](features/F15-project-memory/spec.md) | **Memory dự án**: kiến trúc mở theo tầng, chiến lược truy xuất / ghi vào thay được và so sánh bằng `shadow` + eval, trần theo % context, ghi nhớ tạm → cả nhóm chọn bài học | 2–3 |
| [F16](features/F16-app-shell/spec.md) | Khung ứng dụng: thanh icon, 6 màn + hàng Cần bạn, thanh trạng thái, project đang chọn, phím tắt toàn cục | 1 |
| [F17](features/F17-team-board/spec.md) | **Bảng việc nhóm**: trạm tin nhóm tự chạy, bảng năm cột, nhận việc một lần cho sprint, máy từng người tự chạy (ADR-019) | 3 |
| [F18](features/F18-attachments/spec.md) | **Ảnh và file ở ô nhập**: dán, kéo thả, chọn ảnh và file chữ ở chat và hộp Session mới | 3 |

---

## 1. Cách hiểu yêu cầu

**Mục tiêu:** một ứng dụng chạy trên máy người dùng, giúp chạy các *workflow* AI (Claude làm, model khác review, **Jev ra quyết định rẽ nhánh có xác suất**, script kiểm tra, người duyệt) trên repo git — và **người dùng kiểm soát được toàn bộ**.

"Kiểm soát được hệ thống" được hiểu theo 5 nghĩa, và mỗi nghĩa có cơ chế riêng:

| Kiểm soát | Nghĩa là | Cơ chế chính |
|---|---|---|
| **Người dùng → agent** | Agent không vượt quyền, không tự đổi luật, không tự duyệt | Control plane agent không chạm tới được; cấu hình bất biến trong lúc chạy; hậu kiểm diff; sandbox OS |
| **Đội → code** | Mỗi dòng code truy được về spec; kernel nhỏ, có bất biến | SDD, ID truy vết, ngân sách kích thước, dependency rule |
| **Chi phí / thời gian** | Không có session chạy vô hạn hay đốt token ngoài ý muốn | Ngân sách cứng (token, lượt, thời gian) do kernel ép |
| **Chất lượng** | Không có "pass trên máy tôi" | CI trên Windows (máy sạch) bắt buộc xanh trước merge |
| **Quyết định tự động** | Mỗi lần hệ thống tự rẽ nhánh đều biết dựa trên gì, chắc bao nhiêu, ai quyết | **Jev**: chọn trong tập phương án khai báo, xác suất ≥ ngưỡng mới tự quyết, không chắc → lên người; mọi quyết định có audit; ngưỡng đổi bằng số liệu eval (F14) |

**Giao diện:** đơn giản, dễ thao tác. Sidebar session dạng cây giống ảnh tham khảo: `Chats` → session lẻ → thư mục project → session → session con.

**Lấy gì từ ảnh tham khảo:** chỉ lấy *bố cục sidebar*: thư mục project, session, session con lồng dưới session cha. Trong ảnh, tên session có dạng `/lệnh tham-số` chỉ vì các session đó tình cờ gọi slash command. Đó **không** phải mô hình của v2: workflow không phải là lệnh, và người dùng không gõ lệnh để chạy workflow.

⇒ Ba khái niệm lõi của v2:
1. **Session = yêu cầu + workflow.**
   - Khi tạo session mới, dev nhập **yêu cầu** (mô tả việc cần làm, văn bản tự do).
   - Dev **chọn một workflow có sẵn** trong danh sách (built-in, của mình, hoặc của project), điền thêm tham số nếu workflow có khai báo, rồi bấm Bắt đầu.
   - Workflow **chạy tự động** từ đầu tới cuối, chỉ dừng ở các điểm cần người duyệt hoặc trả lời.
2. **Workflow = định nghĩa các bước (YAML)**: tiêu đề, mô tả, đầu vào cần có, danh sách bước. Form tham số tự sinh từ khai báo.
3. **Điều phối = bước `fanout`**: sinh session con (mỗi phần tử một session), session cha chờ và tổng hợp.

Thêm workflow mới = thêm một file YAML. Thêm loại bước mới = thêm một component (step type) theo contract. Không sửa kernel.

## 2. Bài học từ PoC

### Giữ lại (kiến thức, fixture — không phải code kiến trúc)
| Hạng mục | Mang sang dưới dạng |
|---|---|
| Cách gọi Claude Agent SDK không người trông: `permissionMode`, `tools`/`allowedTools`, hook `PreToolUse`, `settingSources`, abort + `close()` | Ghi chú trong spec adapter (F06) + test contract |
| Usage theo lượt: trong lượt phát theo `message.id` (khử trùng); cuối lượt lấy tổng cộng dồn của phiên (`modelUsage`) rồi kernel trừ mốc khi resume (ADR-009) | Quy tắc trong contract agent (02 §5) |
| Phân loại lỗi `quota:` / `auth:` / `model:` + che secret trong message | Error taxonomy (02 §13) |
| Codex: sandbox read-only 2 lớp, `outputSchema`, event `error` cấp stream không kết thúc lượt | Ghi chú adapter Codex (F07) |
| Contract gate: exit 0/1/2, JSON stdout, output ra file tạm | Contract check (02 §6) |
| Lexer shell của G0 | Chỉ dùng làm **cảnh báo sớm** (advisory), không còn là lớp bảo mật |
| Transcript SDK thật từ `smoke:real` | Fixture record/replay cho test adapter |
| Decider (Jev) của PoC: Jev là tầng thứ ba cho câu hỏi nhỏ có kiểu; ngưỡng 0.8; timeout 15 s; xáo phương án; lỗi → fallback; ghi audit mọi câu trả lời; các câu hỏi chọn skill/flow, finding đã xử lý, finding trùng | Thiết kế F14, nhưng **viết lại theo schema API thật** (`state` + `questions` kiểu `noul`/`choice`/`score`, xác suất theo phương án) thay cho adapter giả định của PoC; thêm `other`, memo, ngân sách, bật theo project, eval để chọn ngưỡng |

### Bỏ (nguyên nhân gốc của các lỗi trong bản review)
| Vấn đề ở PoC | Thay bằng |
|---|---|
| API HTTP local không xác thực → agent `curl` tắt được bước duyệt PR | Desktop app, control plane qua IPC; không mở cổng TCP (01 §4) |
| Bảo vệ đường dẫn chỉ bằng denylist trước khi chạy tool | Hậu kiểm diff đã commit (authoritative) + sandbox OS; denylist chỉ advisory |
| Audit log vừa là log vừa là nguồn trạng thái, đọc full-scan mỗi request | Bảng trạng thái là nguồn sự thật; event ghi cùng transaction; transcript tách file theo lượt |
| State machine "mọi state → mọi state" | Session có 7 state, bảng chuyển cố định; trạng thái bước tách riêng |
| Orchestrator 1.8k + runner 2.5k dòng, quy tắc nằm trong comment `B-xxx` | Kernel nhỏ + step type độc lập; giới hạn kích thước file/package bằng lint |
| Web chép lại logic core (`flow.ts`, parity test) | Một package `contracts` dùng chung (schema + hàm thuần) |
| 188 quyết định cộng dồn, 117 backlog item trong 8 ngày | ADR có `supersedes`; mỗi phase có phạm vi đóng băng (03 §6) |
| Không có CI; test đỏ trên Windows | CI Windows từ commit đầu tiên |
| E2E = ảnh chụp tay | Playwright điều khiển Electron, chạy trong CI |

## 3. Nguyên tắc thiết kế

| # | Nguyên tắc | Hệ quả cụ thể |
|---|---|---|
| P1 | **Kernel nhỏ, bất biến rõ** | Kernel chỉ: session, scheduler, chạy workflow, store, policy, budget, decider (Jev). Mọi bất biến có ID (`INV-xx`) và test riêng |
| P2 | **Component hóa qua contract** | Step type, agent provider, decision provider, check, policy rule là plugin nội bộ có interface + test contract |
| P3 | **Workflow là dữ liệu** | YAML + JSON Schema; validate ở editor, lúc lưu, lúc chạy; snapshot bất biến khi session bắt đầu |
| P4 | **Agent là không tin cậy** | Agent không có kênh tới control plane; không đổi được cấu hình đang chạy; không tự duyệt |
| P5 | **Hậu kiểm thắng chặn trước** | Quyết định cuối dựa trên commit/diff thật, không dựa trên việc đoán lệnh shell |
| P6 | **Một nguồn sự thật** | Schema, type, hàm resolve (agent, workflow) nằm ở `contracts`/`kernel` và package dịch vụ của engine (`service-agents`, `service-workflow-catalog`, ADR-013), UI chỉ gọi |
| P7 | **Mọi thứ có ngân sách** | Token, lượt, thời gian, số event mỗi lần đọc, kích thước file code, số kết nối |
| P8 | **Windows trước, không khoá cửa nền tảng khác** | v1 hỗ trợ Windows 10/11 x64, rồi thêm Ubuntu 24.04 và 26.04 x64 (ADR-049); trạm tin của F17 chạy trên Windows x64 và Linux x64. Mọi thứ đặc thù OS nằm sau một giao diện chung, mỗi hệ một bản cài (`adapters/process`, `adapters/isolation`, luật đường dẫn của `guard`, bảng nền tảng của `apps/desktop`); `kernel`/`contracts` không gọi API riêng của hệ nào |
| P9 | **Đơn giản trước, mở rộng sau** | v1: 6 màn hình (Sessions, Workflows, Projects, Memory, Audit, Settings) + hàng Cần bạn (F16), Phase 3 thêm màn Bảng việc (F17), 9 step type, 2 agent provider + 1 decision provider. Thêm bất cứ gì cần spec + lý do |
| P10 | **Chọn thì hỏi Jev, làm thì giao agent** | Câu hỏi rẽ nhánh (phân loại, so khớp, đã xử lý chưa) không nhờ agent trả lời bằng text rồi dò chuỗi; đi qua Jev với ngưỡng + dự phòng + audit (F14). Jev không bao giờ là quyền (INV-15) |

## 4. Phạm vi v1

**Trong phạm vi**
- Desktop app (Electron) chạy **Windows 10/11 x64** và **Ubuntu 24.04, 26.04 x64** (ADR-049, làm sau khi `int/p3-board` vào `main`). macOS để sau Ubuntu, không làm hỏng khả năng thêm sau.
- Project = thư mục repo git đã đăng ký. Chat không cần project.
- Sidebar session dạng cây (F01), tạo session bằng cách nhập yêu cầu + chọn workflow có sẵn (F02), màn hình session (F03), chat tự do (F04).
- Thư viện + editor workflow YAML (F05).
- Step type: `agent`, `review`, `check`, `approval`, `input`, `git.commit`, `git.pr`, `fanout`, `decide` (F06–F11, F14).
- Agent theo kiến trúc **provider**: Claude (Agent SDK) và Codex (Codex SDK) ở v1; thêm provider khác bằng một package adapter (01 §3.3).
- **Jev** (TypeSafe) là **decision provider** (01 §3.4, F14):
  - step `decide` cho tác giả workflow;
  - gợi ý "vượt phạm vi" trên thẻ duyệt;
  - kiểm tra finding đã xử lý / trùng trong `review`;
  - gợi ý workflow phù hợp với yêu cầu vừa nhập.

  Jev tắt mặc định và bật theo project, vì code được gửi ra dịch vụ ngoài.
- **Memory dự án** (F15, ADR-011): tầng lõi / episodic / semantic / procedural; kho `.aidev/memory/` trong repo có trang mục lục và liên kết (xem được bằng Obsidian), nguồn trích dẫn bắt buộc; chiến lược truy xuất và ghi vào thay được, chạy `shadow` để so sánh, chọn mặc định bằng eval; chèn theo tầng trong trần % context; chi phí memory đo riêng; session tạo ghi nhớ tạm, nhóm chọn bài học khi đóng sprint, bài học vào repo bằng PR riêng (ADR-043); memory cá nhân trên máy; vault project-wiki là nguồn chỉ đọc tuỳ chọn.
- Giao diện tiếng Việt + tiếng Nhật.
- Workspace: git worktree riêng mỗi session (hoặc `none` cho workflow chỉ đọc).
- Policy hậu kiểm, ngân sách, audit có chuỗi hash (F12, F13).
- Engine chạy headless được (CLI) để test và dùng trong CI.
- **Nhiều dev trên cùng một repo**, mỗi người một bản app (01 §6.5):
  - branch theo namespace của dev (`aidev/<user>/…`), commit mang danh tính dev + trailer `AI-Agent`, PR có label và mục nguồn gốc;
  - session bắt đầu từ `origin/<base>` sau khi fetch; cấu hình `.aidev/` đọc từ commit đó, ràng buộc của nhóm không gỡ được bằng cách sửa file trên branch (02 §3.9);
  - `.aidev/project.yaml` cho nhóm siết thêm (cấm Jev, giới hạn provider, phạm vi đọc tối thiểu, phiên bản app tối thiểu);
  - lệnh trong `.aidev/` đổi (do bất kỳ ai commit) → dev phải tin cậy lại trước khi chạy (INV-21);
  - `aidev-cli verify` cho CI của nhóm chạy lại policy trên PR;
  - repo lớn: sparse-checkout, cache dùng chung giữa worktree, Git LFS, submodule, fetch hẹp.

- **Bảng việc nhóm** (F17, ADR-019, Phase 3), không bắt buộc: nhóm 2–5 người tự chạy một **trạm tin** trên một máy luôn bật trong mạng của nhóm.
  - Trạm chỉ giữ bảng việc và cho đúng một máy làm mỗi thẻ; không chạy AI, không có mã nguồn, hội thoại hay thông tin đăng nhập.
  - Mỗi người vẫn dùng app, code và tài khoản trên máy mình; máy chỉ chạy việc người đó đã nhận.
  - Không nối trạm thì app dùng một mình như cũ.

**Ngoài phạm vi v1** (ghi lại để không trôi phạm vi)
- Server trung tâm chạy agent hoặc giữ session của nhiều người, đồng bộ cloud, phân quyền theo vai trò. Hệ quả cho nhóm nhiều dev:
  - chỉ việc nằm trên bảng (F17) mới thấy ai đang làm và có khoá "đang có người làm"; session tạo ngoài bảng thì không;
  - không có audit, chi phí, thống kê memory gộp cả nhóm (mỗi máy chỉ thấy của mình);
  - nhóm theo dõi qua thứ đã dùng chung: branch `aidev/<user>/…`, PR có label `aidev` và mục nguồn gốc, CI chạy `aidev-cli verify`.

  Cần nhiều hơn bảng việc thì làm thành sản phẩm riêng có server, qua ADR.
- Jev cho câu hỏi ảnh (`box`), Jev quyết định bất cứ gì thuộc control plane / bảo mật (INV-15), agent tự gọi Jev, tự chỉnh ngưỡng tự động.
- Copilot, "coordinator" agent tự đề xuất, board nhiều panel, cross-session overlap/handoff, base-sync/rebase tự động.
- Workflow song song phức tạp ngoài `fanout` (không có DAG tùy ý, không có `join` nhiều nhánh khác workflow).
- Memory: tìm theo nghĩa bằng embedding, tool `memory_search` qua MCP, memory dùng chung nhiều repo, aidev ghi vào `CLAUDE.md` / `AGENTS.md`.
- Plugin của bên thứ ba nạp động (step type chỉ là component nội bộ trong v1).
- Auto-update, ký code (phase 5).

## 5. Lộ trình

Mỗi phase kết thúc bằng: demo trên Windows, CI Windows xanh, review spec của phase sau. Từ 2026-12-09 spec nằm trong repo code `aidev-loom` (`docs/v2`, cùng `docs/adr`), để trace-check (03 §2) đọc được trong CI. Không bắt đầu phase sau khi phase trước chưa đạt tiêu chí thoát. Ngoại lệ: phần app trên Ubuntu (ADR-049) không chờ Phase 3 và Phase 4 đạt tiêu chí thoát.

| Phase | Nội dung | Feature | Tiêu chí thoát | Trạng thái |
|---|---|---|---|---|
| **0. Chuẩn bị** | Owner duyệt spec; spike S1–S10 (01 §9; S10 = Jev: contract thật, độ trễ, độ chính xác trên state VI/JA, dataset eval đầu tiên); ghi chú SDK từ PoC; dựng repo, CI Windows, lint, dependency rule, `risk-level` + Approver chạy shadow (03 §11) | — | Mỗi spike có kết luận + ADR; repo trống có CI xanh trên Windows | **Đạt 2026-12-09**: 10/10 ADR accepted; CI `ci` + `e2e` xanh trên `windows-latest` (aidev-loom `9001b32`) |
| **1. Walking skeleton** | Electron shell, engine process, store, event bus, **provider registry** + provider Claude, sidebar, chat trong 1 project, giao diện VI/JA | F16, F01, F02 (tối thiểu), F03 (tối thiểu), F04, F12 (project + provider + ngôn ngữ) | Tạo project → mở chat → Claude trả lời, stop được; khởi động lại app thấy lịch sử; đổi VI ↔ JA; Playwright E2E chạy trong CI | Đang làm (spec F16, F01–F04, F12 approved) |
| **2. Vòng lõi** | **Trước khi code:** PR tách `kernel` theo ADR-013 (accepted 2026-12-15: lõi `@aidev/kernel` + 6 package `packages/services/*` — `settings`, `project`, `agents`, `workflow-catalog`, `diagnostics`, `views`; sau này `service-memory`) đã merge; PR này (luồng N-a) là task đầu tiên của Phase 2. Workflow engine, worktree, `agent`, `check`, `approval`, `input`, `git.commit`, `git.pr`, policy hậu kiểm, ngân sách; **provider Codex** (vai trò chỉ đọc); **Jev: decision provider + Decider + step `decide` + gợi ý "vượt phạm vi" trên thẻ duyệt**; **memory: lấy ra** (contract, tầng, index, chiến lược `active` + `shadow`, chèn theo tầng, đo sử dụng và chi phí, lint, eval) | F05 (màn Workflows chỉ đọc), F06, F08, F09, F10, F13, F12 (policy, budget, Jev), F14 (nền tảng), F15 (lấy ra); nhiều dev: base `origin/<base>`, namespace branch, danh tính + trailer, LFS/submodule, tin cậy lại, ràng buộc nhóm, phiên bản schema | **Workflow built-in `implement`** chạy tới PR; chat/agent chọn được Claude hoặc Codex; mọi INV có test; fake agent + fake decision chạy được mọi nhánh; một workflow có `decide` rẽ nhánh đúng với Jev thật, và đi đúng nhánh dự phòng khi tắt Jev / thiếu khoá | — |
| **3. Review + tùy biến** | **Làm trước: bảng việc nhóm** (trạm tin, nhận việc mức 0 và 1, ADR-019); `review` (Codex + Claude) dùng Jev cho finding đã xử lý / trùng; thư viện + editor workflow; workflow theo project; gợi ý workflow bằng Jev; **memory: ghi nhớ tạm → chọn bài học khi đóng sprint → PR bài học**, nguồn wiki, 5 điểm Jev cho memory (một phần ở `shadow`) | F17; F05 (editor, nhân bản, dry-run), F07, F14 (điểm review, định tuyến, memory), F15 (ghi vào); `aidev-cli verify` cho CI của nhóm; sparse-checkout + cache dùng chung | Người dùng tạo workflow mới chỉ bằng YAML trong editor, không sửa code | — |
| **4. Điều phối** | `fanout`, session con, tổng hợp | F11 | Workflow `implement-each` với 3 đối tượng A, B, C sinh 3 session con, giới hạn song song, cha tổng hợp kết quả | — |
| **5. Cứng hóa** | **Làm trước, ngay sau khi `int/p3-board` vào `main`: app trên Ubuntu** (ADR-049, bảng việc ở [F16](features/F16-app-shell/tasks.md#phase-5-làm-trước--app-trên-ubuntu-adr-049)); đánh giá mức cô lập B/C (mục 9), bản cài đặt Windows (NSIS), ký code, auto-update | F06, F08, F10, F12, F13, F16 (phần Ubuntu) | Bản cài đặt ký số; checklist bảo mật (01 §6) đạt; cài, chạy một session thật và gỡ được trên Ubuntu 24.04 và 26.04 | — |

## 6. Phương án làm việc

### 6.1 So sánh cách tiếp cận

| | A. Sửa dần PoC (strangler) | **B. Làm lại sạch theo SDD (đề xuất)** | C. Lớp mỏng quanh Claude Code |
|---|---|---|---|
| Ý tưởng | Tách dần orchestrator, thêm token cho API, vá từng lỗi | Repo mới, spec trước, kernel nhỏ, mang sang kiến thức + fixture | Chỉ làm dashboard; mỗi bước là `claude -p "/lệnh..."` + hook của Claude Code |
| Ưu | Có ngay tính năng | Bất biến đúng từ gốc; kiểm soát được; dễ thêm workflow | Rẻ nhất; tận dụng slash command có sẵn |
| Nhược | Lỗi gốc nằm ở kiến trúc (control plane HTTP, audit làm state) — sửa tốn hơn làm lại | Mất 1–2 phase trước khi có tính năng tương đương | Ít kiểm soát: review chéo, check, ngân sách, hậu kiểm phải tự ghép; khó test |
| Khi nào hợp | Cần dùng ngay trong vài tuần | Muốn công cụ dùng lâu dài, nhiều người dùng trong công ty | Chỉ cần chạy lệnh có sẵn theo lô, không cần vòng review/gate |

**Đề xuất B, nhưng lấy điểm mạnh của C:** step `agent` của v2 chạy được **slash command / skill của repo** qua Agent SDK (plugin snapshot lấy từ commit cấu hình + option `skills`; không nạp `.claude/settings.json` của repo — ADR-004) — bộ lệnh có sẵn của nhóm (nếu có) dùng lại được làm một bước trong workflow (spike S4). Đây là khả năng tuỳ chọn, không phải phụ thuộc.

### 6.2 Mô hình làm việc (SDD có AI)

Chi tiết ở [03-sdd-process.md](03-sdd-process.md). Tóm tắt:

1. **Người (Owner)** chốt vision, phạm vi phase, duyệt spec và ADR. Không ai khác duyệt thay.
2. **AI soạn** feature spec theo template → Owner duyệt → AI soạn plan + task list → Owner duyệt.
3. **AI implement theo từng task**, mỗi task một PR nhỏ (≤ ~400 dòng thay đổi), test ghi ID `AC-xx-yy`.
4. **Review chéo**: model khác review PR; **người** review bắt buộc với PR chạm `kernel`, package dịch vụ mức 2 (`packages/services/*` trừ `views`, ADR-013), `contracts`, `policy`, adapter agent.
5. **CI là cổng cứng**: typecheck, lint (kích thước, dependency rule), unit, contract, E2E Electron trên Windows (thêm Ubuntu theo 03 §5.1), kiểm tra truy vết AC.
6. **Đóng băng phạm vi mỗi phase**: ý tưởng mới vào `ideas.md`, chỉ được kéo vào phase sau ở buổi review phase. Mỗi phase có ngân sách thay đổi spec (ví dụ ≤ 3 change request).

### 6.3 Đề xuất thêm
- **Dogfooding có kiểm soát:** từ cuối phase 2, dùng chính v2 để làm task của v2 — nhưng chỉ cho task ngoài `kernel`/`policy`, và luôn bật duyệt PR.
- **Nhịp review phase:** mỗi phase một buổi review 60 phút: demo trên Windows, xem số liệu (LOC lõi `kernel` và từng package dịch vụ, số ADR, test, thời gian CI), quyết định phase sau.
- **Chỉ số sức khỏe hiển thị trong CI:** LOC lõi `kernel` và từng package dịch vụ, file lớn nhất, số ADR mới, tỉ lệ AC có test, thời gian E2E. Tăng đột biến = dừng lại xem xét.
- **Workflow mẫu làm tiêu chí thoát phase:** `implement` (phase 2), `implement-each` (phase 4) — mục 10.

## 7. Rủi ro chính

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Sandbox của SDK không phải ranh giới tin cậy trên Windows | Agent có quyền như tài khoản người dùng | Mức A (mục 9) + cảnh báo rõ trên UI + quy tắc sử dụng; interface `IsolationProvider` để thêm mức B/C sau |
| Jev quyết sai mà vẫn "chắc" (xác suất cao), hoặc bị text trong diff lái | Rẽ nhánh sai, bỏ sót finding | Chỉ chọn trong tập khai báo; điểm built-in khi không chắc chọn hướng an toàn; cổng cuối (check, policy, người duyệt) không phụ thuộc Jev; ngưỡng từ dữ liệu eval; chế độ shadow giai đoạn đầu (F14 §8) |
| Jev chưa rõ hỗ trợ tiếng Việt / tiếng Nhật; API mới, có thể đổi | Độ chính xác thấp với state VI/JA; adapter vỡ | Câu hỏi viết tiếng Anh; S10 đo trên state VI/JA; ghim model; fixture HTTP + `decision-testkit` |
| SDK thay đổi API nhanh | Adapter vỡ | Ghim phiên bản; test contract bằng fixture record/replay; adapter là lớp duy nhất import SDK |
| Electron + SDK đóng gói (binary Claude Code, native module) | Bản cài chạy sai | Spike S1, S5 (đã chạy được, ADR-001, ADR-005); E2E chạy trên bản đóng gói trong CI từ phase 1 (ADR-008) |
| Bản cài lớn: hai CLI native (`claude.exe` 363 MB, Codex 439 MB chưa nén; bản cài đủ cả hai 312 MiB) | Tải, cài chậm; lần chạy đầu Defender quét ~17 s | Phase 1 chỉ kèm `claude.exe`, Codex từ Phase 2; cân nhắc tải CLI khi bật provider (ADR riêng) — ADR-001 |
| Trôi phạm vi như PoC | Kiến trúc mục nát lại | Đóng băng phạm vi; ngân sách kích thước; chỉ số sức khỏe |
| Người duyệt thành nút thắt | Chậm | Duyệt bắt buộc chỉ cho kernel / package dịch vụ mức 2 / contracts / policy; phần còn lại review chéo AI + CI |

## 8. Quyết định

| # | Câu hỏi | Trạng thái | Quyết định |
|---|---|---|---|
| Q0 | Nền tảng | ✅ Chốt; mở rộng 2027-01-02 | **Windows 10/11 x64**, thêm **Ubuntu 24.04 và 26.04 x64** (ADR-049). macOS làm sau |
| Q1 | Desktop hay web localhost | ✅ Chốt | **Desktop (Electron)** (01 §8) |
| Q2 | Repo mới hay repo này | ✅ Chốt | **Repo mới `aidev-loom`** (tên chốt 2026-12-09; sản phẩm và package `@aidev/*` vẫn tên aidev); repo này giữ làm PoC tham khảo, chuyển `docs/v2/` sang |
| Q3 | Agent | ✅ Chốt | **Claude và Codex**, theo kiến trúc **provider** (registry): thêm provider mới = thêm một package adapter, không sửa kernel (01 §3.3) |
| Q4 | Mức cô lập agent | ✅ Chốt | **Mức A** + setting **phạm vi đọc** (mặc định chỉ worktree) + **guard hook** bằng script qua hook `PreToolUse` của Claude (mục 9, 02 §7.3) |
| Q5 | Ngôn ngữ giao diện | ✅ Chốt | **Tiếng Việt + tiếng Nhật** (i18n từ phase 1) |
| Q6 | Workflow mẫu | ✅ Chốt | Workflow **built-in chung**: `implement` (phase 2), `implement-each` (phase 4) — không phụ thuộc kit nào (mục 10) |
| Q7 | Owner | ✅ Chốt | **Lê Bá Mùi** — duyệt spec, ADR, phạm vi phase, PR chạm kernel/contracts/policy |
| Q8 | Jev | ✅ Chốt đưa vào (2026-12-08) | **Jev là thành phần lõi**: decision provider từ phase 2 (F14). Chi tiết chờ Owner duyệt: endpoint mặc định (đề xuất TypeSafe trực tiếp), ngưỡng ban đầu (sau S10), có dùng chế độ shadow giai đoạn đầu không |

## 9. Giải thích Q4 — mức cô lập agent trên Windows

**Vấn đề.** Agent (Claude Code, Codex CLI) là một chương trình chạy dưới **chính tài khoản Windows của bạn**: mặc định nó đọc/ghi được mọi file bạn đọc/ghi được và truy cập mạng được. Các lớp "chặn lệnh nguy hiểm" chỉ giảm sai sót vô ý. Nếu agent bị **lừa** (prompt injection — chỉ thị độc hại giấu trong tài liệu, issue, code, trang web mà agent đọc), nó có thể làm những việc bạn không yêu cầu. "Mức cô lập" là trả lời cho câu hỏi: *khi agent bị lừa, thiệt hại tối đa là gì?*

**Thông tin từ SDK.** Agent SDK có tuỳ chọn `sandbox` (giới hạn file + mạng cho lệnh shell) dùng cơ chế của macOS/Linux. Type definitions của bản SDK đã cài ghi rằng sandbox không giữ được lệnh shell trong phạm vi thư mục trên Windows. ⇒ Trên Windows thuần, **không thể dựa vào sandbox của SDK** (spike S2 xác nhận lại).

**Trên Ubuntu** (ADR-049): v1 cũng dùng Mức A, với các lớp kiểm soát như trên Windows. Dùng sandbox của SDK trên Linux là việc sau, cần ADR riêng.

| Mức | Cách làm | Ngăn được | Không ngăn được | Chi phí |
|---|---|---|---|---|
| **A — Hậu kiểm** (đề xuất v1) | Agent chạy dưới user của bạn. App: không mở cổng điều khiển; tool theo vai trò; check chạy trên cây sạch của commit; policy soát diff trước PR; tự push đúng commit đã kiểm, không chạy hook | Tự duyệt / tắt bước duyệt; lén đưa file nguy hiểm (`.github/workflows`, shim `npm.cmd`, sửa cấu hình test) vào PR; làm giả kết quả test; cài hook vào lệnh push | Đọc file bí mật trên máy (khoá SSH, token GitHub, repo khác) rồi gửi ra mạng; sửa file ngoài worktree (chỉ phát hiện một phần) | Thấp, có ngay |
| **B — Tài khoản Windows riêng** | App chạy agent dưới user cục bộ `aidev-agent`; quyền NTFS chỉ cho ghi worktree | Thêm: không đọc/ghi được profile của bạn (SSH, token, tài liệu) | Mạng vẫn mở. User agent phải đăng nhập Claude/Codex riêng (gói subscription gắn với user); cài đặt cần quyền admin | Trung bình |
| **C — WSL2 / container** | Agent + worktree chạy trong Linux; sandbox của SDK hoạt động (giới hạn file, mạng theo allowlist, che credentials) | Thêm: chặn gửi dữ liệu ra ngoài | Công cụ build chỉ chạy trên Windows (.NET Framework, MSBuild, Excel/COM…) không chạy được bên trong; phải cài WSL2/Docker | Cao |

**Quyết định (2026-12-08):** v1 dùng **mức A**, bổ sung hai cơ chế chặn *đọc* (chi tiết 02 §7.3):
1. **Phạm vi đọc** (`readScope`, setting theo app / project): mặc định **chỉ worktree** (+ danh sách `readAllow` nếu cần đọc tài liệu dùng chung). Luôn kèm danh sách file nhạy cảm built-in (khoá SSH, token gh, credentials của Claude/Codex, `.env`, `*.pem`, dữ liệu app…).
2. **Guard hook bằng script**: người dùng viết script (Node/PowerShell…) để quyết định allow/deny cho từng lần gọi tool. Engine gọi script từ hook `PreToolUse` của Claude Agent SDK; script lỗi/timeout → deny.

Thêm vào đó:
- UI luôn hiển thị nhãn "Mức A" ở màn hình tạo session và Settings, kèm phạm vi đọc đang áp dụng.
- Kiến trúc có interface `IsolationProvider` để thêm mức B/C sau, không sửa kernel. Đánh giá lại ở phase 5.

**Giới hạn cần biết (ghi rõ trên UI):**

| Trường hợp | Mức chặn |
|---|---|
| Tool đọc/ghi file của Claude (Read, Glob, Grep, Write, Edit) | **Chắc chắn** — đường dẫn được chuẩn hoá (symlink, junction, tên 8.3) rồi mới so |
| Lệnh Bash / PowerShell | **Best-effort** — app + guard script đọc được *chuỗi lệnh*, chặn các dạng rõ ràng (`cat ~/.ssh/id_rsa`, `node -e` đọc file…) nhưng agent vẫn có thể lách (viết script rồi chạy). Hậu kiểm diff không phát hiện được việc *đọc* |
| Codex | Không có hook theo từng tool → **không ép được phạm vi đọc**. Project để `readScope: worktree` thì Codex bị tắt, trừ khi bật `allowUnscopedProviders` (session hiện nhãn cảnh báo) |

## 10. Giải thích Q6 — workflow mẫu

**Workflow mẫu là gì.** Là workflow cụ thể dùng làm **tiêu chí thoát phase**: phase chỉ xong khi workflow đó chạy được từ đầu tới cuối trên app thật. Mục đích là buộc engine được kiểm bằng một luồng hoàn chỉnh, thay vì chỉ có các bước lẻ chạy được.

**Hệ thống không phụ thuộc kit.** Bản trước gắn Q6 với kit vì ảnh tham khảo có các lệnh `/kit-*` — đó là suy diễn từ ảnh, không phải yêu cầu. v2 xây từ đầu, nên workflow mẫu là **workflow built-in chung**, đi kèm app:

| Phase | Workflow mẫu | Cách chạy | Bước | Kiểm chứng điều gì |
|---|---|---|---|---|
| 2 | `implement` | Yêu cầu: "Thêm validate email cho form đăng ký", chọn workflow *Thực hiện một thay đổi* | plan → (duyệt plan) → code → commit → check (lặp tối đa 3) → duyệt → policy → PR | Toàn bộ vòng lõi: agent, check trên cây sạch, lặp theo findings, approval, policy, push an toàn |
| 3 | `implement` + bước `review` (Codex) | Như trên | … → check → review → … | Review chéo, structured output, provider thứ hai |
| 4 | `implement-each` | Yêu cầu: "Viết unit test", tham số *Đối tượng*: `auth, billing, report` | `fanout` → mỗi đối tượng một session con chạy `implement` → tổng hợp | Session con, giới hạn song song, cây cha–con trên sidebar |

**Quan hệ với kit hay bộ lệnh có sẵn khác:** chỉ là *khả năng* chứ không phải phụ thuộc — step `agent` chạy được slash command / skill có trong repo (spike S4). Ai có bộ lệnh riêng thì tự viết workflow YAML bọc lại (F05), không cần sửa app.
