# 02 — Spec khung hệ thống (framework spec)

> Trạng thái: **APPROVED** — Owner duyệt ngày 2026-12-09; bổ sung §14.2 (cách tính token cache) Owner duyệt cùng ngày khi duyệt F12; sửa §6.3, §6.4, §7.1, §7.3, §10.1, §10.2, INV-13 theo kết quả spike Phase 0 (A1–A9, D1–D3, F4–F5; ADR-002, 004, 006, 007, 010) Owner duyệt cùng ngày; đợt 2 sửa §4, §5, §5b, §6.2, §7.1, §10.1, §13, §14.2, §17 (B1–B12, E5, F2, G1, H3; ADR-001, 005, 008, 009) Owner duyệt cùng ngày; sửa §3.8, §5, §13 theo ADR-003 (C3) Owner duyệt cùng ngày khi duyệt F07; §5 thêm `costUsd` (trừ mốc khi resume) Owner duyệt cùng ngày; §11 thêm 4 lệnh, §14.2 giá trị budget mặc định theo kế hoạch Phase 1, Owner duyệt cùng ngày; §3.5 (render giá trị không phải chuỗi), §14.2 + INV-09 (budget cây của `fanout`) Owner duyệt cùng ngày khi duyệt F11; §11 nhóm lệnh audit Owner duyệt cùng ngày khi duyệt F13; §5b (thử lại trong provider, làm tròn ngưỡng) và §13 (`trust_required`) Owner duyệt cùng ngày khi duyệt F14; §1, §3.10, §4, §8, §10.1, §14.2, §17 theo F15 mới (ADR-011) Owner duyệt cùng ngày khi duyệt F15; §13 thêm mã lỗi `audit_unavailable` Owner duyệt 2026-12-10; §5 thêm mã `session_not_found`, §10.1 thêm 2 cột `agent_turns`, §11 thêm `projects.list / health`, `project.trustInfo`, `diagnostics.export`, `project.trust` kiểm hash, `settings.get` kèm `agentDefaults` + `agentRoleSources`, Owner duyệt cùng ngày; §10.1 thêm cột `sessions.workspace_json` (F10 §6) và `sessions.pause_reason` (F03 R1, F16 R18), index `events(type, id)`, `events(ts)`, `agent_turns(started_at)` (F13 §5), sửa index `memory_usage` dùng `unit_id` thay `entry_id` (F06 Q8-F06-8); §2.2 thêm `queued → paused` khi thoát app bằng "Dừng ở ranh giới bước rồi thoát" (F16 R18, Owner chốt Q2-F03-2 ngày 2026-12-15); §3.7, §5b, §10.3 ghi vị trí Decider và vòng đời finding theo ADR-014; Owner duyệt khi merge PR #152; §4 thêm `humanFeedback` và nơi khai type gateway (`contracts/step.ts`, Q2-F06-2), §6.1 thêm `cache_dirs`, `continue_on_fail`, `retry_on_flaky`, hash lockfile (Q-F08-1), §11 hai dạng của `input.submit` (Q-F09-2), Owner chốt 2026-12-16; §13 thêm ba `reason` của cổng tạo session (F02 R5, R7, theo T-02-05), §14.2 thêm trần cứng của trần session (10 000 000 token, 240 phút; F12 R9, Owner chốt 2026-12-16), Owner duyệt khi merge PR; §3.9 và §12.1 thêm bản nhóm dự phòng (`origin/<base đã fetch>`, `origin/HEAD`) khi `origin/<baseBranch>` vắng và base chưa fetch được (AC-12-26, review #216/#252), Owner duyệt khi merge PR #252 (2026-12-17). §3.9 thêm quy tắc đọc bản nhóm và commit cấu hình bằng ref đầy đủ (review #252) và kiểm tên branch base (review #261), Owner duyệt khi merge PR #261; §3.9 thêm đọc ref nhóm đúng tên, bỏ `refs/replace` và chặn agent ghi ref nhóm (follow-up #261), Owner duyệt khi merge PR #264; §4, §10.3 thêm `StepResult.coveredSources` cho bước chạy một phần nguồn (F08 R2, điều kiện review #213), Owner duyệt khi merge PR #251; §11 `session.findings` nhận `sessionId` và lọc nhiều trạng thái `states?` (F09 R12, F03 R13, T-09-14), Owner duyệt khi merge PR #240; §5, §11 `queueReason` điền cả khi session `running` đang chờ lượt agent (`provider`, `rate_limited`; T-12-24, không đổi schema), Owner chốt 2026-12-18; §3.7, §10.3, INV-18: người mở lại finding `dismissed` về `reopened` (F09 R12), `dismissed` không còn là trạng thái cuối, Owner chốt 2026-12-18 (review #240), Owner duyệt khi merge PR #269; §10.1 thêm cột `sessions.workspace_pin_json` (base chốt lúc tạo session, F10 R1), `workspace_json` chỉ ghi khi worktree đã tạo; §13 thêm bốn `reason` của cổng tạo session (`base_unavailable`, `namespace_missing`, `lfs_missing` đứng trước `trust_required`; `constraints_invalid`, review #219) (T-10-08), Owner chốt 2026-12-18, duyệt khi merge PR #275; §10.3 `finding.dismiss` chỉ nhận `open` / `reopened` / `marked_resolved` (review #277), Owner chốt 2026-12-18; §6.3, §7.3, §13 thêm lỗi lúc chạy `untrusted_command` (lệnh `.aidev/` chưa tin cậy so với tập trong snapshot → không chạy, bước `failed: config_error` kèm diff ở `step_runs.output_json.untrustedCommand`; INV-21, F08 R1c, T-08-12), Owner chốt 2026-12-18, duyệt khi merge PR #282. §10.1, §13 thêm bước dừng khi agent đổi cấu hình git dùng chung (`failed: workspace_error`, kết quả so ở `step_runs.output_json.gitConfig`, F10 R2b; T-10-08), Owner chốt 2026-12-18 (review #245); §4, §6.1 thêm `ctx.checks.prepare` (`CheckGateway`: bước `check` lấy định nghĩa check ở commit cấu hình qua engine, lỗi → `failed: config_error`; T-08-05), Owner chốt 2026-12-18, duyệt khi merge PR #287; §10.1 `output_json.gitConfigError` có schema contracts (`GitConfigFailureOutputSchema`), Owner chốt 2026-12-18, duyệt khi merge PR #290; §10.1 thêm bốn cột `error_status`, `error_request_id`, `error_message`, `cause` vào `decisions` (migration 006, Q1-F14-5), Owner chốt 2026-12-21; §5b (`decisions.shadow` vẫn hỏi, ngân sách chỉ kiểm ngay trước khi gọi provider), §7.3 (vòng đời guard `persistent`, guard chỉ có ở bản nhóm, provider không ép được từng tool), Owner chốt 2026-12-21 (review #353, #361); §11 thêm query `memory.config`, §12 ghi đè memory ở `projects.settings_json` (F12 R3b, T-12-33), Owner đồng ý mở PR contracts 2026-12-24, duyệt khi merge PR; §4, §8.2 thêm `CheckGateway.policy` (`PolicyPort`: cổng dữ liệu của bước `policy` vào contracts, không đổi hành vi; T-08-18), duyệt khi merge PR #611; §7.2 thêm `diversity` khi dự phòng lúc chạy, giữ cho cả implementer lẫn reviewer (F06 R5b, review #608), Owner chốt 2026-12-25, duyệt khi merge PR #616; §10.3 ghi giới hạn của lý do bỏ qua quá dài khi mở lại finding (review #607), duyệt khi merge PR; §11 thêm query `decisions.get` (F14 §6, F03 R11, T-03-17), Owner chốt 2026-12-26, duyệt khi merge PR #640; §11 thêm query `project.diskUsage` (F12 R3d, T-12-32), duyệt khi merge PR #639; §5 (`onPartialText`, quy tắc chữ dở), §11 (event `text_partial`, `text_partial_end` của `session:<id>`), INV-03 (ngoại lệ chữ dở chỉ để hiển thị) cho câu trả lời hiện dần (F03 R4c, T-04-34), chờ Owner duyệt khi merge PR; §5, §11 engine giữ trong bộ nhớ bản đã đẩy của khối đang viết, `text_partial.seq`, `session.transcript` trang mới nhất kèm `live` (khối đang viết, tin chat chưa chạy) để mở lại session (F03 R4d, T-04-36), chờ Owner duyệt khi merge PR; §11 mất kết nối engine, §13 `reason` `engine_unavailable` của `internal` (F16 R29, T-04-35), chờ Owner duyệt khi merge PR; §5, §11 event nào đóng khối chữ dở, khối đã đóng không mở lại (T-04-37), chờ Owner duyệt khi merge PR; §3.9, §10.1, §11, §12, §13, §15 (INV-22, INV-23, INV-24), §16 (NFR-07) theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, chờ Owner duyệt câu chữ khi merge PR; §3.9, §3.10, §6.3, §11, §12.1, §13, INV-21 thêm khối `pr` của `project.yaml` và lệnh tạo PR `pr.create` (F10 R6b–R6e, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; §6.3, §11, INV-21 thêm chạy thử bản nháp `checks.yaml` theo ADR-020 và các lệnh API của phần đề xuất (F08 §4.3, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; §10.1, §11, §13 thêm góp ý trên PR theo ADR-030 (F10 R8b, R11–R16, Phase 3), Owner chốt hướng 2026-12-30, chờ Owner duyệt câu chữ khi merge PR; §11 thêm query `session.reviews` (F07 §5, §6, T-07-12), chờ Owner duyệt khi merge PR; §5 thêm phần đọc danh sách model của provider (F12 R6, T-16-62), chờ Owner duyệt khi merge PR; §3.1 thêm workflow có sẵn `implement-review` (F07, Q-F07-2), Owner chọn hướng 2026-12-30, duyệt khi merge #992 ngày 2026-12-31; §3 ("Mềm dẻo trước"), §3.3, §3.6b, §3.8, §10.3 thêm `fail_when` và phần code vừa đổi cho bước `agent` (F06 R18, R19, Phase 3), Owner chốt hướng 2026-12-31, chờ Owner duyệt khi merge PR; §3.1 workflow có sẵn `review-pr`, §3.9 commit cấu hình khi bắt đầu từ PR, INV-10, INV-20, INV-22 (F10 R17–R24, ADR-036), chờ Owner duyệt khi gộp PR; §3.9 file cấu hình nhận cả đuôi `.yml` (T-05-67), Owner duyệt 2027-01-01; §14.2, INV-09 nhiều reviewer chạy cùng lúc (F07 R5, T-07-21), Owner chấp nhận 2026-12-31, duyệt câu chữ khi merge PR; §5, §6.1, §6.3, §7.1, §7.3, §11, §13 (`git_too_old`), §16 (NFR-07, NFR-08), §17 thêm app trên Ubuntu, lệnh check theo hệ điều hành và bản git thấp nhất (ADR-049, F08 R17, F10 R25), Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR. Đây là spec của **kernel + contract**. Spec chức năng (F01–F17) phải tuân theo tài liệu này; mâu thuẫn → sửa tài liệu này trước (qua ADR), không "vá" trong feature.
> Từ khoá: **PHẢI** / **KHÔNG ĐƯỢC** = bắt buộc, có test; **NÊN** = khuyến nghị.

## 1. Thuật ngữ

| Thuật ngữ | Định nghĩa |
|---|---|
| **Project** | Một thư mục gốc của repo git đã đăng ký |
| **Session** | Một lần chạy một workflow (kể cả chat) với một yêu cầu. Có thể thuộc project hoặc không; có thể có session cha |
| **Yêu cầu (request)** | Văn bản tự do người dùng nhập khi tạo session — đầu vào chính, workflow đọc qua `{{session.request}}` |
| **Chat** | Session của workflow built-in `chat` (một bước agent tương tác) |
| **Workflow** | Định nghĩa YAML: tiêu đề, mô tả, đầu vào (yêu cầu, tham số), danh sách bước. Người dùng **chọn** workflow khi tạo session (F02); workflow không phải là lệnh gõ |
| **Step** | Một mục trong workflow, có `id` duy nhất, dùng một step type |
| **Step type** | Component thực thi một loại bước (`agent`, `check`, …) |
| **Step run** | Một lần thực thi một step (bước được thử lại → nhiều step run) |
| **Agent provider** | Adapter tới một SDK agent (Claude, Codex, Fake) |
| **Role** | Vai trò agent trong workflow. 4 **vai trò gốc** cố định (`implementer`, `reviewer`, `planner`, `assistant`) quyết định quyền và năng lực; **vai trò tuỳ chỉnh** (`tester`, `security-reviewer`, …) khai báo thêm, kế thừa một vai trò gốc qua `base` và chỉ khác chuỗi agent + nhãn (01 §3.3) |
| **Tool profile** | Tập tool + mức quyền agent được dùng trong một bước |
| **Check** | Script kiểm tra theo contract exit code + JSON |
| **Finding** | Một vấn đề do check / review / policy báo ra; có định danh ổn định qua các vòng (`fingerprint`) và vòng đời riêng (§10.3) |
| **Vòng (iteration)** | Một lượt "làm → kiểm tra" của session; tăng mỗi lần workflow nhảy lùi để sửa (§2.3) |
| **Policy** | Tập quy tắc hậu kiểm trên diff đã commit |
| **Approval** | Điểm chờ người quyết định (duyệt / từ chối / trả lời) |
| **Workspace** | Thư mục làm việc của session: git worktree hoặc không có |
| **Snapshot** | Bản đóng băng của workflow + policy + cấu hình agent lúc session bắt đầu |
| **Budget** | Giới hạn token / lượt / thời gian của session |
| **Decision provider** | Adapter tới một model *quyết định* (v1: Jev của TypeSafe, Fake): chọn trong tập phương án đã khai báo, trả xác suất |
| **Decision point** | Chỗ engine hoặc workflow hỏi decision provider: điểm built-in (danh sách đóng, F14 §4.4) hoặc step `decide` |
| **Memory** | Tri thức của dự án (quy ước, quyết định, bẫy, cách làm): kho nhóm `.aidev/memory/` trong repo + memory cá nhân trên máy. Chia tầng (lõi, episodic, semantic, procedural); chiến lược truy xuất / ghi vào thay được, so sánh bằng `shadow` và eval; mỗi bước agent nhận phần liên quan theo tầng trong trần % context (F15, ADR-011) |
| **Decision** | Một lần quyết định: câu hỏi, xác suất, ngưỡng, nhãn kết quả, nguồn (`jev` \| `human` \| `default` \| `memo`) |

## 2. Mô hình session

### 2.1 Trường chính
`id` (ULID), `seq` (số thứ tự hiển thị, duy nhất toàn app), `title`, `projectId?`, `parentId?`, `workflowRef` (id + hash snapshot), `request?` (yêu cầu, ≤ 20 000 ký tự), `params` (JSON đã validate), `state`, `stateReason?`, `resumable`, `currentStepId?`, `iteration` (vòng hiện tại, bắt đầu 1), `budget`, `usage`, `pinned`, `archived`, `createdAt`, `updatedAt`, `endedAt?`.

### 2.2 Trạng thái session (cố định, 7 state)

```
 create ──▶ queued ──(slot + lease)──▶ running ──▶ succeeded
              ▲                          │  │  │
              │                          │  │  └──▶ failed ──(resume, nếu resumable)──┐
              │                          │  └─────▶ paused ──(resume)────────────────┤
              │                          └────────▶ waiting ──(đã trả lời / con xong)─┤
              └──────────────────────────────────────────────────────────────────────┘
 cancel: queued | running | waiting | paused ──▶ cancelled
 thoát app (F16 R18, "Dừng ở ranh giới bước rồi thoát"): queued ──▶ paused ngay (pause_reason = app_quit)
```

| Từ \ Tới | queued | running | waiting | paused | succeeded | failed | cancelled |
|---|---|---|---|---|---|---|---|
| (mới) | ✔ create | | | | | | |
| queued | | ✔ scheduler | | ✔ thoát app (F16 R18) | | ✔ lỗi chuẩn bị | ✔ |
| running | | | ✔ | ✔ | ✔ | ✔ | ✔ |
| waiting | ✔ đã trả lời / con xong | | | | | ✔ hết hạn / từ chối | ✔ |
| paused | ✔ resume | | | | | | ✔ |
| failed | ✔ resume (nếu `resumable`) | | | | | | |
| succeeded, cancelled | | | | | | | |

- Bảng trên là **toàn bộ** chuyển trạng thái hợp lệ (`INV-01`). Kernel kiểm tra bằng một hàm duy nhất `assertTransition`.
- `waiting` có `waitingFor`: `approval` | `input` | `children`. Hết chờ → session về `queued` và đi qua scheduler như mọi session (không có đường tắt giữ chỗ — tránh deadlock của PoC).
- `failed` có `stateReason` thuộc danh sách đóng (§13).

### 2.3 Trạng thái step run
`pending → running → passed | failed | skipped | cancelled`. Step run không quay lại; thử lại = step run mới (`attempt + 1`).

Mỗi step run ghi **vì sao nó chạy** (`cause`):
- `start`: lần đầu theo thứ tự;
- `goto`: do `on_fail.goto` từ một bước trượt;
- `request_changes`: người bấm "Yêu cầu sửa";
- `resume`;
- `retry_transient`: lỗi tạm thời; gồm bước `review`, hoặc bước có `fail_when`, chạy lại vì lần trước không cho ra kết quả (§3.7).

Kèm `cause_step_run_id` = step run gây ra lần chạy này. **Vòng** (`iteration`) của session bắt đầu từ 1 và tăng mỗi lần có `goto` lùi hoặc `request_changes`. Mọi step run chạy sau đó mang số vòng mới. UI nhóm lịch sử theo vòng (F03 R12).

### 2.4 Quan hệ cha – con
- Session con được tạo **chỉ** bởi step `fanout` (F11) hoặc thao tác "Fork" của người dùng (F03).
- Cha ở `waiting(children)` **không** giữ slot thực thi (`INV-05`).
- Huỷ cha → huỷ mọi con chưa kết thúc do `fanout` tạo (hỏi xác nhận ở UI, F11 R8). Session tạo bằng Fork là việc độc lập: không bị huỷ theo nguồn (nguồn đã ở trạng thái cuối khi fork, F10 R8).

### 2.5 Resume
- Chỉ session `failed` có `resumable = true` hoặc `paused`.
- Input: `fromStepId?` (mặc định = bước đang dở; chỉ được chọn bước đó hoặc một bước **đứng trước** nó), `note?` (đưa vào prompt của bước agent kế tiếp), `budget?` (chỉ tăng).
- Worktree giữ nguyên; HEAD phải trùng commit cuối engine đã ghi nhận, nếu không → `conflict` (người dùng chọn "chạy lại từ đầu" = session mới).
- Resume = session về `queued` (đi qua scheduler như mọi session); không có đường chạy tắt.

## 3. Workflow DSL

**Mềm dẻo trước** (Owner chốt 2026-12-31): người dùng tự ghép được quy trình của mình bằng yml, từ các luật chung. Thêm khả năng mới thì thêm vào luật chung của bước hay của workflow; chỉ thêm loại bước khi luật chung không diễn đạt được. Mỗi PR chạm workflow trả lời ba câu:
1. Một workflow do người dùng tự viết dùng được khả năng này mà không sửa code app không?
2. Code có chỗ nào xét `id` của workflow hay của bước, hoặc chỉ chạy với một workflow có sẵn không? Có thì phải sửa. Ngoại lệ duy nhất là `id: chat` (§3.9).
3. Có test chạy khả năng này bằng một file yml viết riêng cho test, không phải workflow có sẵn không?

Mềm dẻo không nới cổng an toàn: tin cậy (INV-21), `policy` tự chèn (INV-08), phạm vi đọc, ngân sách và quyền của người giữ nguyên với mọi yml.

### 3.1 Ví dụ
```yaml
# workflows/implement.yaml   (workflow built-in — workflow mẫu của phase 2)
schema: aidev/workflow@1
id: implement
title: Thực hiện một thay đổi
description: Lập plan, sửa code, kiểm tra, chờ duyệt, tạo PR
input:
  request: required               # người dùng nhập yêu cầu, ví dụ "Thêm validate email cho form đăng ký"
params:
  approvePlan:
    type: boolean
    default: false
    label: Duyệt plan trước khi code
  ghiNho:
    type: boolean
    default: true
    label: Ghi nhớ tạm sau khi xong
workspace: worktree               # none | worktree
budget: { tokens: 2_000_000, minutes: 60 }
steps:
  - id: plan
    uses: agent
    with: { role: planner, profile: read-only, prompt_file: prompts/plan.md }
  - id: approve-plan
    uses: approval
    when: params.approvePlan
    with: { title: "Duyệt plan", show: [plan], on_changes: plan }
  - id: code
    uses: agent
    with:
      role: implementer
      profile: workspace-write
      prompt_file: prompts/implement.md   # dùng {{session.request}}, {{steps.plan.output.finalText}}
  - id: commit
    uses: git.commit
    with: { message: "{{session.title}}" }
  - id: test
    uses: check
    with: { checks: [unit] }
    on_fail: { goto: code, max_attempts: 3, feedback: findings }
  - id: approve
    uses: approval
    with: { title: "Duyệt thay đổi", show: [diff, checks], on_changes: code }   # "Yêu cầu sửa" → chạy lại code kèm nhận xét, tối đa 3 lần
  - id: pr
    uses: git.pr
  - id: ghi-nho
    uses: agent
    when: params.ghiNho           # F15 R34: bật sẵn, tắt được lúc tạo session
    timeout: 5
    with:
      role: assistant
      profile: none
      memory: off
      summary: session
      prompt_file: prompts/ghi-nho.md
      notes: true
    on_fail: ignore               # hỏng thì session vẫn xong, PR đã tạo
```

**`implement-review`** (built-in, Phase 3, F07): như `implement`, thêm bước `review` giữa `test` và `approve`. `implement` giữ nguyên và vẫn là workflow cho máy chỉ có một model.
```yaml
# workflows/implement-review.yaml: chỉ ghi chỗ khác implement.yaml
id: implement-review
title: Thực hiện một thay đổi, có review chéo
description: Như "Thực hiện một thay đổi", thêm một model khác đọc lại thay đổi trước khi chờ duyệt
budget: { tokens: 2_000_000, minutes: 90 }
steps:
  # plan, approve-plan, code, commit, test: như implement
  - id: review
    uses: review
    with:
      context:
        - text: "{{steps.plan.output.finalText}}"
      criteria_file: prompts/review-criteria.md
    on_fail: { goto: code, max_attempts: 3, feedback: findings }
  # approve, pr: như implement
```
- Một reviewer, theo chuỗi của vai trò `reviewer` (project ghi đè Settings, mặc định `codex` → `claude/opus` → `claude/sonnet`; §7.2).
- Reviewer phải khác họ model với bên viết code (`diversity: model`). Máy chỉ có Claude, với chuỗi mặc định:
  - bên viết code dùng `opus` → reviewer là `sonnet`; bên viết code dùng `sonnet` → reviewer là `opus`;
  - không mục nào trong chuỗi dùng được → không tạo được session, và lỗi gợi ý dùng `implement`. Ví dụ với chuỗi mặc định và tài khoản chỉ có `opus`: lỗi gắn với khoá `review#1` và ghi lý do của từng mục: `codex` chưa đăng nhập, `claude/opus` trùng họ model với bên viết code, `claude/sonnet` không có trong tài khoản. App không tự bỏ bước `review`.
- Còn finding mức `critical` hoặc `major` thì quay lại `code`, tối đa 3 lần; hết lượt mà vẫn còn thì session dừng ở `failed`, không tạo PR. Người dùng đi tiếp như F07 R6: chạy tiếp với ghi chú cho agent sửa, bỏ qua finding, hoặc chạy lại từ đầu bằng session mới. Hai vòng liền còn đúng các finding cũ thì dừng sớm (F07 R6). Mỗi lần quay lại chạy lại cả `commit` và `test`.
- Trên bảng việc nhóm (F17), session hết lượt tính là một việc lỗi trong luật "2 việc lỗi liên tiếp". Mỗi vòng thêm lượt của cả bên viết code và reviewer, nên thẻ cỡ vừa dễ chạm trần token của session hơn khi dùng `implement`.

Workflow có sẵn `review-pr` (F10 R17–R20, Phase 3). Điểm bắt đầu do người dùng chọn lúc tạo session, không khai báo trong file. Ngưỡng để cao vì PR có lỗi vẫn là một lần review chạy xong:

```yaml
schema: aidev/workflow@1
id: review-pr
title: Review một PR
description: AI đọc phần thay đổi của một PR và nêu nhận xét. Không sửa, không đăng gì.
input: { request: required }
workspace: worktree
budget: { tokens: 500000 }
steps:
  - id: review
    uses: review
    with:
      criteria_file: prompts/review-pr.md   # đối chiếu yêu cầu, điều kiện xong; không lặp lại góp ý đã có
      project_instructions: true            # kèm quy tắc của nhóm, app đọc ở branch base
      threshold: { max_critical: 1000, max_major: 1000 }
```
- Một reviewer theo chuỗi của vai trò `reviewer` (project ghi đè Settings), như `implement-review`; bản đầu bỏ qua Codex trong chuỗi (F10 R20). Không có bên viết code nên `diversity` không loại mục nào.

### 3.2 Trường cấp workflow

| Trường | Bắt buộc | Mô tả |
|---|---|---|
| `schema` | ✔ | `aidev/workflow@1` |
| `id` | ✔ | `[a-z0-9-]{2,40}`, duy nhất trong phạm vi nạp |
| `title`, `description` | `title` ✔ | Hiển thị |
| `input.request` | — | `required` \| `optional` (mặc định) \| `none` — có cần yêu cầu tự do không; `label`, `help` tuỳ chọn cho ô nhập |
| `params` | — | Map tên → khai báo tham số bổ sung (§3.4) |
| `workspace` | — | `worktree` (mặc định nếu có bước ghi) / `none` |
| `budget` | — | Ghi đè ngân sách mặc định, không vượt trần của app (§14) |
| `policy` | — | Tên policy bổ sung (chỉ được **thêm** quy tắc, không bớt) |
| `steps` | ✔ | 1–30 bước |

### 3.3 Trường cấp bước

| Trường | Mô tả |
|---|---|
| `id` | Duy nhất trong workflow |
| `uses` | Tên step type đã đăng ký |
| `with` | Cấu hình, validate theo `configSchema` của step type |
| `when` | Điều kiện chạy (§3.6). Sai → bước `skipped` |
| `fail_when` | Chỉ bước `agent`: điều kiện trên output của chính bước; đúng → bước `failed` dù lượt chạy xong (§3.6b). Vắng → như hiện nay |
| `on_fail` | `stop` (mặc định) \| `continue` \| `ignore` (§3.7) \| `{ goto: <id trước đó>, max_attempts: n, feedback: findings\|none }` |
| `timeout` | Phút; mặc định theo step type |

### 3.4 Tham số
Kiểu: `string`, `integer`, `boolean`, `enum` (`values`), `list` (`items: string`, nhập tách bằng dấu phẩy hoặc xuống dòng). Thuộc tính: `required`, `default`, `pattern`, `label`, `help`. Form ở F02 sinh tự động từ khai báo này. Tham số dành cho dữ liệu có cấu trúc (mã ticket, danh sách đối tượng, cờ); mô tả việc cần làm luôn nằm ở yêu cầu (`session.request`).

### 3.5 Template
- Cú pháp **duy nhất**: `{{ đường.dẫn }}` — chỉ tra cứu, không biểu thức, không gọi hàm.
- Gốc được phép: `params.*`, `steps.<id>.output.*`, `steps.<id>.status`, `session.request|title|seq|id|iteration`, `project.name`, `app.locale` (`vi` | `ja`), `item` / `index` (trong `fanout`).
- Tra cứu không tồn tại → lỗi validate lúc lưu (nếu tĩnh) hoặc step `failed` với `template_error` (nếu động).
- Giá trị không phải chuỗi (số, boolean, mảng, object) render thành JSON (thụt lề 2 dấu cách); `null` render thành chuỗi rỗng. Giá trị do agent viết (output của bước agent, `summary` của con fanout) khi đưa vào prompt nằm trong khung dữ liệu.

### 3.6 Điều kiện `when`
Ngữ pháp tối thiểu: `<đường.dẫn>` (truthy) | `not <đường.dẫn>` | `<đường.dẫn> == <literal>` | `<đường.dẫn> != <literal>`. Không có `and/or` ở v1 (dùng tham số boolean thay thế).

### 3.6b Bước `agent` tự báo chưa đạt: `fail_when`
```yaml
- id: soat
  uses: agent
  with:
    role: reviewer
    profile: read-only
    changes: session                 # đưa phần code vừa đổi vào prompt (F06 R19)
    prompt_file: prompts/soat.md
    output_schema: { ... }           # có khoá `verdict` và `findings`
  fail_when: output.structured.verdict == fail
  on_fail: { goto: code, max_attempts: 3, feedback: findings }
```
- Ngữ pháp như `when` (§3.6), nhưng đường dẫn chỉ bắt đầu bằng `output.structured.`: output có khuôn của chính lần chạy này. Không so được `finalText`, vì chữ tự do không phải căn cứ chắc chắn.
- Xét sau khi output đã qua `output_schema`. Đúng → bước `failed`, reason `step_failed`, output vẫn lưu; đi tiếp theo `on_fail` như mọi bước (§3.7), không có luật nhảy riêng. Lượt lỗi hay output sai khuôn giữ reason cũ, không xét `fail_when`.
- `fail_when` chỉ làm bước **chặt hơn**. Bước `agent` có `fail_when` không thay `check` hay `review` trong §3.8 quy tắc 6, và không ghi `checked_sha`.
- Finding đi kèm, cách bỏ qua và luật kẹt: F06 R18.

### 3.7 Luồng điều khiển
- Chạy tuần tự theo thứ tự khai báo.
- `on_fail.goto` chỉ được nhảy **lùi** tới bước trước đó (không tạo vòng tiến).
- `max_attempts` là số lần goto tối đa của cặp (bước fail, đích), **không tính lần chạy đầu**: `max_attempts: 3` → bước đích chạy lại tối đa 3 lần (tổng 4 lần); lần trượt thứ 4 hết lượt.
- Bộ đếm `max_attempts` theo cặp (bước fail, đích), lưu ở bảng `loop_counters` và tăng **cùng transaction** với quyết định goto. Resume, crash hay restart không bao giờ reset bộ đếm (INV-18). Hết lượt → xử lý như `stop`.
- **Bước soát không cho ra kết quả** (hết giờ, mất mạng, tiến trình AI chết; bước `review`, hoặc bước `agent` có `fail_when`): bước báo `cutOff`, `on_fail.goto` không nhảy lùi mà chạy lại chính bước đó, vẫn cùng vòng. Mỗi lần chạy lại tính một lượt vào bộ đếm của cặp (bước fail, đích). Tiến trình AI chết thì `continue` xử lý như `stop`. Chi tiết: F07 R3b.
- **`on_fail: ignore`** (bước phụ, chỉ bước `agent`): bước không cho ra kết quả vì **bất cứ lý do nào**, kể cả hết hạn mức, mất đăng nhập, model không có, tiến trình AI chết, hết giờ hay chạm budget → bước `failed` kèm lý do, session đi tiếp; là bước cuối thì session vẫn xong. `continue` không đỡ được các trường hợp đó. Bước agent phía sau vẫn chịu đủ luật budget và đăng nhập của nó.
  - Người dùng huỷ hay tạm dừng vẫn theo luật chung.
  - App bị tắt giữa bước phụ: còn bước chính phía sau thì vẫn theo luật chung (`interrupted`, chạy tiếp được). Mọi bước chính đã xong thì lúc mở lại app, session thành `succeeded`, không gọi AI lại. Bước đang chạy là `failed: interrupted`, bước phụ phía sau không có lần chạy nào; `session.steps` đánh dấu các bước này bằng `cutShort` và tab Hội thoại nói rõ. Cấu hình git của lượt dở vẫn được so trước; có thay đổi thì session `failed: workspace_error` (INV-21).
  - Lúc tạo session mà vai trò của bước chưa có agent thì session vẫn tạo được, tới bước đó thì bỏ qua (§7.2).
  - Guard `.aidev/` chưa được tin cậy (INV-21) hay cấu hình git bị đổi trong lúc chạy vẫn dừng session, vì cần người xem.
  - Bước ghi file, bước có `fail_when`, hoặc bước mà bước sau lấy output → không dùng được `ignore` (lỗi validate).
- `feedback: findings` → các finding đang `open`/`reopened` mà bước fail báo ra được đưa vào prompt của bước đích (step `agent` đọc `ctx.feedback`).
  - Danh sách finding đã đưa ghi vào `step_run_feedback`.
  - Finding đang `dismissed` (người bỏ qua) không được đưa vào feedback. Chỉ khi người mở lại (`finding.reopen`, F09 R12) nó mới về `reopened` và được đưa như finding đang mở (§10.3).
- Vòng đời finding (§10.3): `service-review` tính chuyển trạng thái, lõi `kernel` ghi trong transaction kết quả bước (ADR-014 §2). Step type `check`/`review`/`policy` chỉ **báo** finding; không step type nào tự đổi trạng thái finding.
- Không có `parallel`/`join` tổng quát ở v1; song song chỉ qua `fanout`.

### 3.8 Validate (PHẢI chạy ở cả editor, lúc lưu, lúc tạo session)
1. Đúng JSON Schema (sinh từ zod trong `contracts`).
2. `uses` tồn tại; `with` đúng `configSchema` của step type.
3. `goto` trỏ tới bước đứng trước.
4. Template tĩnh tham chiếu tham số/bước tồn tại; `steps.<id>` chỉ tham chiếu bước đứng trước.
5. Có bước ghi file (`profile: workspace-write`) ⇒ `workspace: worktree`.
6. Có `git.pr` ⇒ trước nó có ít nhất một `check` hoặc `review`, và kernel **tự chèn** bước `policy` ngay trước `git.pr` (không tắt được — `INV-08`).
7. Giới hạn: ≤ 30 bước, ≤ 20 tham số, file ≤ 64 KB. Workflow được gọi trong `fanout.workflow` không chứa bước `fanout` (độ sâu 1, §14.1).
8. `role` của mỗi bước phải là vai trò gốc hoặc vai trò tuỳ chỉnh đã khai báo (app hoặc `.aidev/roles.yaml` ở commit cấu hình, §3.9); vai trò gốc (`base`) phải hợp với bước: `profile: workspace-write` cần base `implementer`, `review` cần base `reviewer`, `chat` cần base `assistant`. Vai trò chưa khai báo → lỗi, không âm thầm dùng vai trò gốc.
9. `output_schema` của step `agent` và schema output của `review` thuộc **tập con strict**: mọi khoá bắt buộc, khoá tuỳ chọn viết thành nullable, `additionalProperties: false` (ADR-003). Mục tĩnh trong `context.files` của `review` không khớp danh sách nhạy cảm (§7.3), xét ở mọi độ sâu, kể cả thư mục.
10. `fail_when` chỉ ở bước `agent` không có `loop: input` và có `output_schema`; đường dẫn phải có trong `output_schema`; literal phải đúng kiểu, và nằm trong `enum` nếu khoá đó khai `enum`. Khoá trên đường dẫn mà khuôn cho phép `null` thì chỉ được so với `null` (`== null`, `!= null`); so với giá trị khác hoặc viết trần → lỗi, để agent trả `null` không thành đạt ngoài ý muốn. Sai → lỗi, để gõ nhầm `fial` không thành bước luôn đạt.
11. `with.changes` chỉ ở bước `agent` không có `loop: input`, trong workflow `workspace: worktree`. `with.summary` (F06 R21) cũng không dùng với `loop: input`, nhưng không cần worktree.
12. `on_fail: ignore` (§3.7) chỉ ở bước `agent` không có `loop: input`, không ghi file (`profile` khác `workspace-write`), không có `fail_when`. Bước sau không được lấy `steps.<id>.output` của nó ở `when` hay `with`, vì có thể không có; `steps.<id>.status` thì được. Màn soạn và lúc lưu xét cả chữ trong `prompt_file`, `criteria_file`; lúc nạp file chỉ xét YAML, nên file của repo mà prompt lấy output đó thì bước sau trượt `template_error`.
13. `with.notes: true` (F15 R34) chỉ ở bước `agent` không có `loop: input`. `output_schema` đã có khoá `notes` khác khuôn F15 R36 thì không dùng kèm được (lỗi `notes_shape`), vì app không thêm được khoá cùng tên.

Nơi chạy: quy tắc 1–4, 6, 7, 10, 11, 12, 13 lúc nạp file, cho **mọi** nguồn kể cả built-in; sai → bỏ file kèm lý do (`skipped`, F05 R1). Quy tắc cần project (vai trò, check) kiểm lại lúc tạo session, ở cùng commit với workflow (§3.9). Trường `policy:` cấp workflow (§3.2) chưa có chỗ áp: file khai trường này bị bỏ qua kèm lý do, không âm thầm bỏ trường.

Cảnh báo không chặn (vẫn tạo được session) trả trong `WorkflowPreview.notices` của `workflow.preview` (§11, F02 R7), mỗi mục có mã và chi tiết:
- `max_turns_unsupported {stepId, provider}`: bước khai `max_turns` mà provider được chọn không áp được (F06 R12, AC-06-34);
- `plugin_files_sanitized {files, total}`: file `.claude/` bị làm sạch hoặc bỏ khi dựng plugin snapshot (F06 R2b); `files` tối đa 20 đường dẫn, `total` là số thật;
- `unknown_decide_label {stepId, decideStepId, label}`: `when` so với nhãn mà bước `decide` không khai (F14 R17);
- `findings_not_used {stepId}`: bước có `fail_when` và `output_schema` có khoá `findings` nhưng không đúng khuôn của F06 R18, nên app không tách được từng vấn đề;
- `notes_not_used {stepId}`: `output_schema` có khoá `notes` khác khuôn F15 R36 và bước không khai `notes: true`, nên app không lưu thành ghi nhớ tạm; có thể là khoá riêng của người viết;
- `step_without_agent {stepId, role}`: bước `on_fail: ignore` mà vai trò chưa có agent, nên session sẽ bỏ qua bước này (§7.2);
- `changes_not_committed {stepId, after}`: bước có `changes` đứng sau bước `agent` ghi file (`after`) mà giữa hai bước không có `git.commit`, nên phần vừa sửa có thể không nằm trong diff (F06 R19);
- `pr_without_approval {stepId}`: bước `git.pr` mà không chắc có bước `approval` chạy trước (F12 R2d). Chỉ lưu ý, không chặn.

Trần (`PREVIEW_NOTICE_LIMITS`): 100 mục, 20 file mỗi mục, đường dẫn ≤ 1 000 ký tự. Đường dẫn và nhãn là chữ của repo: UI hiện như dữ liệu, không như markup. `notices` vắng = engine chưa điền (khác mảng rỗng = không có lưu ý). `warnings` (chỉ có mã, ví dụ `aidev_uncommitted`) giữ nguyên.

### 3.9 Nguồn nạp, commit cấu hình và thứ tự ưu tiên
Một repo có thể có nhiều dev cùng làm, mỗi người một bản aidev trên máy mình. Phần dùng chung của nhóm chỉ là remote git và thư mục `.aidev/` được commit; nhóm có trạm tin (F17) thì thêm bảng việc. Bảng việc không chứa cấu hình: workflow, check và ràng buộc vẫn đọc theo mục này.

- **Commit cấu hình** của session = commit base của session (F10 R1): mặc định `origin/<baseBranch>` ngay sau khi fetch; HEAD của branch base local khi dev chọn base local hoặc repo không có remote; commit nguồn khi fork; `origin/<branch base của project>` khi session bắt đầu từ một PR, không phải commit của PR (F10 R18). **Mọi** cấu hình `.aidev/` (workflows, `checks.yaml`, `policy.yaml`, `guards.yaml`, `roles.yaml`, `project.yaml`, kho memory) đọc từ commit này, không bao giờ đọc working tree. Ngoài session (danh sách workflow, Settings) dùng commit cấu hình của branch base mặc định ở lần fetch gần nhất. Trong mọi tài liệu, "đọc từ HEAD" đối với `.aidev/` nghĩa là commit cấu hình.
- **Đuôi của file cấu hình** (T-05-67): sáu file `project`, `checks`, `guards`, `policy`, `roles`, `memory` trong `.aidev/` nhận cả `.yaml` lẫn `.yml` (chữ thường). Tài liệu viết `<tên>.yaml` là nói về file đang dùng, dù đuôi nào.
  - Ở một commit, có `<tên>.yaml` thì dùng file đó, không có mới dùng `<tên>.yml`. Chọn riêng cho từng commit: bản nhóm đặt `.yaml`, commit cấu hình đặt `.yml` thì mỗi bên đọc file của mình rồi hợp như dưới đây.
  - Có cả hai → dùng `.yaml`, bỏ `.yml`, màn hình nêu tên hai file và nói đang dùng file nào. `.yaml` hỏng, quá lớn hay là thư mục → báo lỗi của chính nó, không chuyển sang `.yml`.
  - Giới hạn cỡ, luật loại ràng buộc / chức năng, phiên bản schema (§3.9b) và tin cậy (INV-21) áp như nhau cho hai đuôi. Tập đã tin cậy ghi tên file thật, như file workflow: đổi đuôi thì phải tin cậy lại một lần, dù lệnh y nguyên. Có cả hai đuôi thì chỉ lệnh trong file đang dùng được đưa ra tin cậy và được chạy.
  - App ghi file cấu hình thì ghi vào file đang dùng, không tạo file cùng tên khác đuôi.
  - Repo đang có sẵn file `.yml` mà app bản cũ bỏ qua: từ bản này luật trong đó có hiệu lực, và lệnh trong đó phải được tin cậy trước khi chạy. Máy còn dùng bản cũ vẫn bỏ qua file đó; nhóm khai `requires` trong `project.yaml` (không phải `.yml`) để chặn bản cũ.
- **Cấu hình nhóm** = bản `.aidev/` ở `origin/<baseBranch>`. Khi commit cấu hình khác bản nhóm (base local, fork, branch tính năng):
  - Loại **ràng buộc** (`policy.yaml`, `guards.yaml`, `project.yaml`) áp **hợp** của bản nhóm và bản ở commit cấu hình: bản local chỉ **thêm** được, không bớt được quy tắc của nhóm. Mục tiêu là dev không vô tình (hay cố ý, trên máy mình) tắt quy tắc nhóm chỉ bằng cách sửa file trên branch của mình.
  - Loại **chức năng** (workflows, checks, roles, memory, khối `pr` của `project.yaml`, §12.1) theo commit cấu hình; UI hiện nhãn "cấu hình khác bản nhóm".
  - Không có remote → không có cấu hình nhóm; chỉ dùng commit cấu hình.
  - `origin/<baseBranch>` vắng mà base chưa fetch được (đổi base sang branch chỉ có ở local, tên sai, hay chưa fetch lần nào) → bản nhóm loại ràng buộc lấy ở `origin/<base của lần fetch được gần nhất>`, vắng nữa thì `origin/HEAD` (branch mặc định của remote). Khi đó `teamConfigSha` là sha của bản dự phòng này, không phải của base hiện tại. Repo không có `origin/HEAD` (dựng bằng `git init` + `git remote add` + `git fetch`) mà chưa fetch được lần nào thì không còn bản dự phòng: không có bản nhóm, không khoá (giới hạn đã biết). Đã fetch được base mà `origin/<baseBranch>` mất → `team_ref_missing`, không nới được cài đặt bị ràng buộc (§12.1).
  - Mọi chỗ đọc bản nhóm và commit cấu hình dùng ref đầy đủ: `refs/remotes/origin/<b>` (cả `refs/remotes/origin/HEAD`) và `refs/heads/<b>` cho base local, không dùng tên ngắn `origin/<b>`: branch hay tag local tên `origin/main` / `origin/HEAD` che tên ngắn và trỏ được tới commit không có ràng buộc (review #252). Nhãn "cấu hình khác bản nhóm" so `.aidev/` của commit cấu hình với đúng commit bản nhóm đã áp, kể cả bản dự phòng.
  - Tên branch base phải là tên branch hợp lệ (quy tắc `git check-ref-format --branch`, thêm cấm `@` đứng một mình và `@{-1}`): `project.update` từ chối tên như `main~1`, `main^`, `main@{1}`, `a..b`, tên bắt đầu bằng `-` với `invalid_input` reason `invalid_branch_name` (lỗi tại trường `baseBranch`), không đọc git, không ghi gì; các hàm ghép ref cũng từ chối (đọc ràng buộc lỗi → không cho nới). Lúc đăng ký, branch mặc định của remote hay branch hiện tại không hợp lệ coi như không có (không fetch, cảnh báo `no_remote_default_branch`). Lý do: tên như `main~1` là biểu thức git, `refs/remotes/origin/main~1` đọc ra commit cha có thể chưa có ràng buộc nhóm (review #261).
  - Ref nhóm đọc **đúng tên**: ref đầy đủ không có thì coi như vắng, không để git tìm tiếp `refs/heads/refs/remotes/origin/<b>` hay tag cùng tên; `refs/remotes/origin/HEAD` là symref phải trỏ trong `refs/remotes/origin/`; engine luôn bỏ `refs/replace/` khi đọc (`git replace` không đổi được nội dung commit bản nhóm). Lệnh git của agent ghi vào `refs/remotes/` hay `refs/replace/` (`update-ref`, `symbolic-ref`, `remote set-head`, `send-pack`, `fetch-pack`, `branch -r -d`, refspec `fetch` / `pull` có đích `refs/remotes/` kể cả dạng viết tắt `remotes/…` hay đọc từ `--stdin`, URL `ext::` (kể cả sau `=`, `GIT_ALLOW_PROTOCOL` / `protocol.*` bật nó), `grep -O`, dạng `git-<lệnh con>`, `--work-tree` / `--git-dir` / `GIT_WORK_TREE` / `GIT_DIR` / `core.worktree` (đổi thư mục git ghi file ra, kể cả vào `.git/refs/`), `push` có đích ngoài `refs/heads|tags/` khi repo nhận có thể là chính repo, `remote add` tên có `/`, `replace`…) bị chặn như lệnh không phân tích được (§3.8); cờ dài so theo tiền tố như git. Ghi thẳng file trong `.git/` do bảng đích ghi xét: chỉ cho ghi trong worktree, nên với worktree riêng (`git worktree`, `.git` chung nằm ngoài) ghi vào `refs/` bị chặn; session chạy thẳng trên checkout chính thì `.git/` nằm trong worktree và chưa bị chặn (§3.8 quy tắc 5) (follow-up #261, PR #264). Giới hạn đã biết: lớp này chỉ thấy lệnh git agent gõ trực tiếp; git gọi từ chương trình khác (`bash run.sh`, `node -e`, `python -c`) và lệnh lồng qua biến môi trường hay khoá config chạy lệnh (`GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `core.editor`, `core.sshCommand`…) vẫn ghi được ref nhóm, nên mục này không có nghĩa là agent không ghi được ref nhóm; khoá / biến chạy lệnh để task riêng.
  - `teamConfigSha` được ghi vào snapshot (§3.10).
- Thứ tự nạp workflow: `built-in` < `user` (`<AIDEV_HOME>/workflows/`) < `project` (`.aidev/workflows/`). Trùng `id` → nguồn sau ghi đè, UI hiển thị nhãn nguồn và cảnh báo ghi đè. `id: chat` dành riêng cho built-in: file user hay project khai `id` này bị bỏ qua kèm lý do.
- **Session chạy workflow nào:** tra ở commit base đã chốt, bất kể nguồn. Workflow, `prompt_file`, vai trò, ràng buộc và checks của một session đọc ở cùng commit đó. Workflow không dùng worktree thì không fetch, dùng commit cấu hình mặc định. Đọc git lỗi → báo lỗi, không âm thầm chạy bản built-in. Bản tìm được khác bản người dùng đã xem trước (`expectedWorkflow`) → `conflict` / `workflow_changed` (§13).
- **Tin cậy workflow của project** (INV-21, F12 R2d): file workflow, mọi `prompt_file` nó dùng và mọi file lệnh trong `.claude/commands` mà prompt gọi trực tiếp phải khớp nội dung dev đã tin cậy trên máy này, ở mọi loại base và khi fork. `prompt_file` chỉ đọc từ object git: file thường dưới `.aidev/workflows/`, ≤ 64 KB, cả workflow ≤ 256 KB (tính chung file lệnh). File lệnh băm theo bản đã làm sạch của plugin snapshot (F06 R2b); tên lệnh phải viết sẵn, không có template.
- **File hướng dẫn của vai trò** (F12 R6d, Phase 3): vai trò trong `.aidev/roles.yaml` khai `instructions` thì file đó đọc và tin cậy như `prompt_file`: chỉ từ object git ở commit cấu hình, file thường dưới `.aidev/roles/`, cùng trần 64 KB mỗi file và 256 KB cả workflow. Áp cho session dùng vai trò đó, bất kể workflow từ nguồn nào.
- **Xác nhận workflow của người dùng** (F05 R2b, Phase 3): bản lưu từ editor của app chạy được ngay; bản trên đĩa (file workflow hay prompt của nó) khác lần app lưu gần nhất thì phải xem và xác nhận một lần trước khi tạo session.
- Kiểm soát trên máy dev bảo vệ **chính dev đó**; nhóm không dựa vào nó để tin một PR. Cổng của nhóm là CI + branch protection, có `aidev-cli verify` chạy lại policy trên PR (01 §6.5).

### 3.9b Phiên bản schema
- Mọi file `.aidev/*` có `schema: aidev/<loại>@<major>`. App khai báo danh sách major hỗ trợ cho từng loại.
- Major app không hỗ trợ:
  - loại chức năng (workflow, checks, roles, memory) → file đó bị bỏ qua, UI hiện "cần aidev hỗ trợ `<loại>@<major>`";
  - loại ràng buộc (`policy`, `guards`, `project`) → **không tạo được session** cho project đó (không bao giờ âm thầm bỏ một ràng buộc mình không hiểu).
- Trường lạ trong major đã biết → lỗi validate (schema `.strict()`), không đoán nghĩa.
- `.aidev/project.yaml` có `requires` (dải semver, ví dụ `">=2.1"`); app không thoả → không tạo session cho project, hiện thông báo cập nhật app.

### 3.10 Snapshot
Khi tạo session: nội dung workflow đã resolve + prompt file tham chiếu + policy + định nghĩa các vai trò tuỳ chỉnh được dùng (kèm nội dung file hướng dẫn, F12 R6d) + kết quả resolve agent (§7.2) + phiên bản các nguồn memory (tree hash `.aidev/memory` ở base, mốc episode, sha vault wiki), cấu hình và chiến lược memory (F15 R54) + `teamConfigSha` và bộ ràng buộc nhóm đã áp (§3.9, §12.1), khối `pr` của `project.yaml` (§12.1) được băm SHA-256 và lưu vào `workflow_snapshots`. Session chạy **chỉ** theo snapshot; sửa file workflow không ảnh hưởng session đang chạy (`INV-04`).

## 4. Contract step type

```ts
interface StepType<Config, Output> {
  id: string;                               // 'agent', 'check', ...
  configSchema: ZodType<Config>;
  outputSchema: ZodType<Output>;
  defaults: { timeoutMin: number; resumable: boolean; writes: boolean };
  run(ctx: StepContext<Config>): Promise<StepResult<Output>>;
}

interface StepContext<C> {
  config: C;                                // đã render template
  session: SessionView; stepRunId: string; attempt: number; iteration: number;
  cause: StepRunCause;                      // start | goto | request_changes | resume | retry_transient (§2.3)
  feedback?: Finding[];                     // finding open/reopened từ on_fail.feedback (có id, §10.3); không gồm dismissed
  humanFeedback?: { approvalId: string; comment: string };  // comment "Yêu cầu sửa" của approval khi chạy lại bước on_changes (§9, F09)
  attachments?: { block: string; images: AgentImage[]; prompt?: string };  // F18 R12: chỉ bước đọc yêu cầu; `prompt` = bản có `block` ngay sau yêu cầu
  workspace?: WorkspaceHandle;
  agents: AgentGateway;                     // gọi agent theo role, đã áp budget + tool profile
  checks: CheckRunner; git: GitGateway;     // bước check dùng dạng CheckGateway: run + prepare(names) đọc checks.yaml ở commit cấu hình (§6.1); bước policy dùng CheckGateway.policy (PolicyPort, §8.2)
  human: HumanGateway;                      // requestApproval / requestInput → treo bước, nhả slot
  decide: DecisionGateway;                  // hỏi decision provider qua Decider (§5b): ngưỡng, dự phòng, memo, audit
  sessions: SessionGateway;                 // chỉ fanout dùng
  memory: MemoryGateway;                    // select(step) → khối memory + unit đã chọn + lý do; ghi nhớ tạm không đi qua đây (F15 R34). Step type không tự đọc kho memory
  review: ReviewGateway;                    // chỉ bước review dùng: diff và file ở đúng commit được review, gộp finding (F07)
  artifacts: ArtifactStore;
  emit(e: StepEvent): void;                 // tiến độ cho UI (không phải event miền)
  signal: AbortSignalLike;
}

type StepResult<O> =
  | { status: 'passed'; output: O; findings?: Finding[]; coveredSources?: FindingSource[] }
  | { status: 'failed'; reason: string; findings: Finding[]; output?: Partial<O>; coveredSources?: FindingSource[]; cutOff?: 'timeout' | 'network' | 'died' }  // cutOff: không có kết quả vì lý do bên ngoài (§3.7)
  | { status: 'waiting'; waitFor: 'approval' | 'input' | 'children'; token: string };
```

Type gateway của `StepContext` (`AgentGateway`, `CheckRunner`, `GitGateway`, `HumanGateway`, `DecisionGateway`, `MemoryGateway`…) khai ở `contracts/step.ts` (chỉ type); kernel re-export, không khai lại.

Quy tắc:
- Step type **KHÔNG ĐƯỢC** ghi DB trực tiếp; mọi thay đổi trạng thái qua kernel.
- Step type **PHẢI** dừng trong ≤ 5 s sau khi `signal` abort.
- Bước `resumable: true` **PHẢI** idempotent khi chạy lại từ đầu.
- Mỗi step type có bộ **test contract** dùng chung (abort, timeout, output đúng schema, không ghi ngoài workspace).

Step type built-in v1: `agent` (F06), `review` (F07), `check` (F08), `policy` (F08, tự chèn), `approval` + `input` (F09), `git.commit` + `git.pr` (F10), `fanout` (F11), `decide` (F14).

## 5. Contract agent provider

```ts
interface AgentProvider {
  manifest: ProviderManifest;                       // id, roles, capabilities, auth — 01 §3.3
  listModels(): Promise<ModelInfo[]>;              // model dùng được với tài khoản hiện tại + năng lực từng model (01 §3.3); không tốn token, có cache
  readModels?(): Promise<ModelInfo[]>;             // đọc thẳng, không qua bản đã nhớ; không đọc được → ném lỗi
  fallbackModels?: ModelInfo[];                     // danh sách dự phòng khi chưa đọc được lần nào
  accountMark?(): string | null;                   // mã băm để biết đã đổi tài khoản, null = chưa đăng nhập; không chứa khoá, token, email
  accountMarkCanDrift?: boolean;                    // dấu có thể đổi dù vẫn tài khoản cũ: giữ bản cũ để hiện trong lúc đọc lại (F12 R6)
  authStatus(): Promise<AuthStatus>;               // không tốn token
  run(input: AgentRunInput): AsyncIterable<AgentEvent>;
}

interface AgentRunInput {
  cwd: string; prompt: string; systemAppend?: string;
  model: string; effort?: 'low' | 'medium' | 'high'; // model luôn có — đã resolve và snapshot (§7.2), provider không tự chọn
  profile: ToolProfile;                             // §7.1: 'read-only' | 'workspace-write' | 'none' — engine đổi 'chat' thành 'read-only' hoặc 'none' trước khi gọi
  outputSchema?: JSONSchema;                        // structured output
  attachments?: { kind: 'image'; path: string; mediaType: string }[]; // ảnh đính kèm (F18 R15); file chữ đã nằm trong prompt
  resumeSessionId?: string;
  persistSession?: boolean;                         // false → không giữ lịch sử phiên trên đĩa nếu provider làm được (F06 R17)
  toolGuard?: ToolGuard;                            // chuỗi kiểm tra §7.3 của engine; provider readScope 'none' bỏ qua
  limits: { maxTurns: number; timeoutMin: number }; // maxTurns chỉ áp khi manifest.capabilities.maxTurns (01 §3.3)
  signal: AbortSignalLike;
  onPartialText?: (p: { type: 'delta'; text: string } | { type: 'discard' }) => void; // chữ dở, chỉ để hiển thị — xem "Chữ dở" dưới đây
}

type ToolGuard = (call: { tool: string; input: unknown }) =>
  Promise<{ decision: 'pass' } | { decision: 'deny'; rule: string; reason: string }>;

type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; summary: string }
  | { type: 'tool_blocked'; id: string; name: string; rule: string; reason: string }
  | { type: 'usage'; scope: 'call' | 'session_total'; input: number; output: number; cacheRead: number; cacheWrite: number; costUsd?: number }
  | { type: 'compacted'; trigger: 'auto' | 'manual'; preTokens: number; postTokens?: number; durationMs?: number }
  | { type: 'plugins_loaded'; plugins: { name: string; path?: string }[]; skills: string[]; truncated?: true } // F06 R2b, chỉ ghi transcript
  | { type: 'provider_session'; sdkSessionId: string } // F06 R17: phát khi hãng báo đã mở phiên, chỉ ghi transcript
  | { type: 'done'; sdkSessionId: string; finalText: string; structured?: unknown }
  | { type: 'error'; code: AgentErrorCode; message: string; retryable: boolean; retryAfterMs?: number; died?: true };  // died: tiến trình AI thoát khi lượt đã bắt đầu mà chưa có kết quả (F07 R3b)
```
`AbortSignalLike` là kiểu cấu trúc (`aborted`, `reason`, đăng ký listener) định nghĩa trong `contracts`, vì `contracts` không kéo type của DOM hay Node; provider cụ thể vẫn nhận `AbortSignal` thật *(ADR-009)*.

Provider được nạp qua **registry** (01 §3.3): v1 có `claude`, `codex`, `fake`. `id` là chuỗi tự do (không phải union cố định), kernel và UI không có nhánh `if (id === 'claude')`. Mọi khác biệt giữa provider nằm trong `manifest.capabilities` và trong package provider.

Quy tắc (mang từ PoC):
- **Usage** *(ADR-009, spike S9)*:
  - `input` **gồm** cả `cacheRead` và `cacheWrite` (Codex báo sẵn như vậy; adapter Claude cộng vào vì Anthropic báo riêng).
  - Trong lượt: provider phát `usage {scope: 'call'}` cho từng lần gọi model (Claude: mỗi `message.id` một lần, giữ bản mới nhất), để kernel ép budget ngay giữa lượt (INV-09).
  - Cuối lượt: provider phát đúng một `usage {scope: 'session_total'}` = tổng **cộng dồn của phiên SDK** (Claude: `result.modelUsage`, gồm cả lời gọi phụ như nén; Codex: `turn.completed.usage`).
  - Kernel tính tổng của lượt = `session_total` − mốc của phiên (mốc = `session_total` của lượt trước cùng `sdkSessionId`; phiên mới = 0), thay cho tổng tạm của các `call`, rồi lưu mốc mới. Provider không giữ trạng thái giữa các lượt. Tổng âm → lỗi `internal`, không làm tròn về 0.
  - `costUsd` (tuỳ chọn): chi phí do vendor báo. Ở `session_total` cũng là số cộng dồn của phiên (Claude: `modelUsage[model].costUSD`, đo thật 2026-12-09) và được trừ mốc giống token. Provider không báo được (Codex) thì bỏ trống. Chi phí chỉ để hiển thị; budget tính theo token (§14.2).
  - Lượt lỗi không có `session_total` → kernel giữ tổng các `call`. Provider nào cũng phải phát ít nhất một `usage` mỗi lượt. Test contract kiểm việc cộng dồn khi resume bằng fixture của từng provider.
- `error.code` ∈ `auth | quota | rate_limited | model_unavailable | transient | aborted | timeout | max_turns | schema | session_not_found | internal` (`max_turns`: vượt `limits.maxTurns`, không thử lại → step `failed: max_turns`). `transient` → kernel tự thử lại tối đa 2 lần có backoff (bước `review`: 1 lần, F07 R3b); các mã khác (trừ `rate_limited`, `session_not_found`) → bước `failed`.
- `session_not_found` (`retryable: false`): `resumeSessionId` không còn ở phía provider.
  - Provider **chỉ** trả mã này khi SDK / CLI báo rõ phiên không tồn tại. Lỗi không rõ nguyên nhân vẫn là `internal`: map nhầm sẽ làm kernel lặng lẽ mở phiên mới và mất ngữ cảnh. `provider-testkit` có case cho cả hai chiều.
  - Kernel không fail bước: chat → phiên mới kèm trích đoạn, event `chat_context_reset` (F04 R3); bước workflow `continue_session` → phiên mới kèm gói bàn giao, event `agent_handoff` reason `session_not_found` (F06 R15).
  - Mỗi lượt chỉ mở phiên mới một lần; phiên mới cũng trả `session_not_found` → xử lý như `internal`.
- **Structured output** *(ADR-003)*: `outputSchema` thuộc tập con strict (§3.8).
  - `schema` = output không khớp schema **sau khi** provider đã tự thử lại (Claude: `error_max_structured_output_retries`; adapter Claude đặt `MAX_STRUCTURED_OUTPUT_RETRIES=2` trong env của process agent).
  - Vendor từ chối schema (ví dụ Codex 400 `invalid_json_schema`) → `internal`, không thử lại; step `failed: config_error`.
  - Lượt kết thúc mà không có `structured` dù có `outputSchema` → engine coi là không hợp lệ, thử lại 1 lần bằng resume kèm lỗi validate (F06 R7, F07 R3).
- `rate_limited` (HTTP 429 hoặc tương đương; event có thể kèm `retryAfterMs`): bước **không** fail.
  - Kernel chờ theo `retryAfterMs`, không có thì backoff 30 s → 60 s → 120 s…, tổng tối đa 10 phút, rồi chạy lại lượt đó.
  - Bước hiện "Đang chờ giới hạn tốc độ của <provider>" kèm thời gian còn lại; ghi event `agent_rate_limited {provider, model, waitMs}`.
  - Thời gian chờ không tính vào `budget.minutes` và `limits.timeoutMin`.
  - Hết 10 phút → xử lý như `quota` (dự phòng theo `onUnavailable`, §7.2).
  - Provider biết thời điểm reset xa hơn trần chờ 10 phút (ví dụ cửa sổ 5 giờ / 7 ngày của gói thuê bao) → báo thẳng `quota`, không báo `rate_limited`.
- **Giới hạn lượt đồng thời theo provider**: `providers.<id>.maxConcurrent` (Settings, mặc định 2, 1–8). Lượt agent thứ `maxConcurrent + 1` của cùng provider (mọi session cộng lại) chờ trong hàng FIFO; bước hiện "Chờ lượt <provider>" (qua `queueReason` `provider` của session `running`, §11). Áp cho cả lượt agent lẫn reviewer, không áp cho Jev (Jev có giới hạn riêng, §5b).
- Message lỗi và mọi text ghi ra transcript **PHẢI** qua bộ che secret.
- **Chữ dở** (câu trả lời hiện dần, F03 R4c):
  - Provider hiện dần được gọi `onPartialText` theo đúng thứ tự stream, chỉ với khối chữ của câu trả lời: **không** phần suy nghĩ (spec không hiện suy nghĩ), **không** agent con. Chữ thô, chưa che. Claude: `includePartialMessages`, đọc `text_delta` của `stream_event`. Codex (`@openai/codex-sdk` đang khoá) không gửi chữ dở: không gọi, giữ như cũ.
  - `delta` nối vào khối đang mở; `discard` bỏ khối đang mở (SDK viết lại từ đầu, ví dụ thử lại lời gọi model). Khối đang mở đóng khi provider phát `text` (bản đầy đủ của khối đó, không phải chữ của agent con) hoặc event kết thúc lượt (`done`, `error`). Event khác (`tool_*`, `usage`, `compacted`…) tới giữa lúc viết **KHÔNG ĐƯỢC** ngắt khối: `delta` sau đó nối tiếp vào khối đó. Provider **KHÔNG ĐƯỢC** gửi chữ của khối sau trước khi đã phát `text` của khối trước.
  - Chữ dở **không** phải `AgentEvent`: **KHÔNG ĐƯỢC** ghi vào transcript, `events`, DB hay log, không vào chuỗi hash. Engine chỉ giữ trong bộ nhớ phần **đã đẩy** của khối đang mở (đã che, đã ổn định; chữ thô không rời lượt agent) để client mở lại session ghép tiếp (§11); khối đóng thì bỏ.
  - Engine chỉ đẩy lên UI phần **đã ổn định** của chữ đã che: `redactSecrets(raw.slice(0, stableRedactCut(raw)))` (`contracts`), tức phần mà thêm bao nhiêu chữ phía sau cũng không đổi kết quả che. Cắt ở đầu khoảng trắng cuối cùng, không cắt trong khối khoá riêng (khối chưa có dòng END → giữ từ dòng BEGIN). Khoá bị cắt giữa hai mẩu chữ vì vậy không bao giờ hiện ra, kể cả khi lượt dừng giữa chừng: phần đuôi chưa ổn định bị bỏ.
  - Engine gom chữ dở của mỗi lượt, đẩy tối đa một lần mỗi `PARTIAL_TEXT_LIMITS.flushMs` (100 ms) qua topic `session:<id>` (§11); khối dài hơn `maxChars` (100 000) thì ngừng đẩy thêm, chờ bản đầy đủ.
- Adapter là nơi **duy nhất** biết option SDK; kernel không truyền option vendor.
- Env của process agent: danh sách **cho phép** (allowlist) thay vì loại trừ — chỉ `PATH`, `HOME/USERPROFILE`, `LANG`, `TEMP/TMP`, biến hệ thống Windows không chứa secret (`SystemRoot`, `SystemDrive`, `windir`, `ComSpec`, `PATHEXT`, `APPDATA`, `LOCALAPPDATA`, `ProgramData`, `ProgramFiles*`, `CommonProgramFiles*`, `HOMEDRIVE`/`HOMEPATH`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`, `OS`), biến xác thực của chính provider đó và biến khai báo trong project settings. Engine luôn ép `NoDefaultCurrentDirectoryInExePath=1`, `GIT_TERMINAL_PROMPT=0` và `GIT_CONFIG_*` (tắt gc, maintenance) *(spike S6: thiếu `LOCALAPPDATA` thì npm lặng lẽ đổi chỗ cache)*. Khoá của decision provider (`TYPESAFE_API_KEY`…) **không bao giờ** nằm trong env của agent.
  - Linux *(ADR-049)*: thay nhóm biến Windows bằng biến hệ thống Linux không chứa secret (`USER`, `LOGNAME`, `SHELL`, `LC_*`, `TMPDIR`, `TZ`, `XDG_*_HOME`). Biến dùng để tới kho khoá của hệ điều hành chỉ cấp cho lệnh git và `gh` do engine gọi, không cấp cho agent, check, guard.
  - `PATH` khi mở app bằng icon trên Linux: main đọc `PATH` một lần từ shell đăng nhập của người dùng, mở ở chế độ tương tác (tối đa 5 giây, lỗi thì dùng `PATH` có sẵn và ghi log; chữ khác mà shell in ra thì bỏ), để thấy lệnh cài bằng `nvm`, `asdf`. `PATH` này qua cùng bộ lọc ở §6.3.

## 5b. Contract decision provider và Decider (Jev — F14)

Agent *làm việc*; decision provider *chọn* trong tập phương án khai báo trước và trả xác suất. Hai loại provider có registry riêng, contract riêng; kernel không trộn lẫn.

```ts
interface DecisionProvider {
  manifest: DecisionManifest;      // id, displayName, questionTypes: ('noul'|'choice'|'score')[],
                                   // limits {maxOptions: 255, maxLevels: 10, maxStateChars}, auth {envKeys}, endpoints
  status(): Promise<AuthStatus>;   // không tốn token (Jev: GET /v1/models)
  ask(req: DecisionRequest, signal: AbortSignalLike): Promise<DecisionResponse>;
}

type Question =
  | { type: 'noul';   instructions: string; criteria?: { true: string; false: string } }
  | { type: 'choice'; instructions: string; criteria: Record<string, string | null> }  // 1–255 phương án
  | { type: 'score';  instructions: string; criteria: string[] };                      // 2–10 mức, vị trí = giá trị

interface DecisionRequest  { model: string; state: string | object; questions: Record<string, Question> }

type Answer =
  | { type: 'noul';   p: number }                                                   // P(đúng); không có confidence
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: 'score';  score: number; probabilities: Record<string, number>; confidence: number };

interface DecisionResponse {
  model: string;                   // bản thực tế (có thể khác alias)
  answers: Record<string, Answer>;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
}
// so ngưỡng trong resolveDecision: làm tròn xác suất / confidence / ngưỡng tới 0,01 (F14 R4)
// lỗi: DecisionError { code: 'auth'|'invalid'|'too_large'|'rate_limited'|'overloaded'|'timeout'|'transient'|'internal' }
```

**Decider** (lõi `kernel` giữ registry, cổng `DecisionGateway` và phần ghi trong transaction; điều phối, dựng state và điểm built-in ở `service-decisions`, ADR-014 §2) là đường **duy nhất** để hỏi decision provider (step type dùng `ctx.decide`, điểm built-in dùng Decider trực tiếp):

1. Kiểm tra project bật Jev (`decisions: on`). Nếu không → đi thẳng `on_uncertain`. Project đặt `decisions.shadow` và điểm built-in đang ở chế độ `shadow` (F14 R22) vẫn gọi và ghi lại, nhưng kết quả luôn đi theo `on_uncertain`. Ngân sách quyết định (§14.2, gồm ngân sách con của nhóm điểm) **không** kiểm ở đây mà ngay trước khi gọi provider, sau khi memo trượt (bước 3): session hết ngân sách vẫn dùng lại được quyết định cũ (F14 R18); hết ngân sách → `on_uncertain`.
2. Dựng state từ dữ liệu engine đã có, che secret (INV-12), cắt theo giới hạn, đánh dấu `truncated`.
3. Tra **memo** theo `(sessionId, stepId, hash câu hỏi, hash state, model)`. Có → trả lại, `source: memo`.
4. Xáo thứ tự phương án (seed ghi lại), thêm `other` cho `choice` (trừ khi `other: false`).
5. Gọi provider. Timeout 15 s và thử lại `rate_limited` / `overloaded` / `transient` (tối đa 2 lần trong timeout) nằm **trong provider** (F14 R8); Decider không thử lại thêm.
6. `resolveDecision(answer, rule)` — hàm thuần trong `contracts`:
   - `choice`: chấp nhận khi `probabilities[choice] ≥ threshold` và `choice ≠ other`.
   - `noul`: `yes` khi `p ≥ threshold`, `no` khi `p ≤ 1 − threshold`, còn lại không chắc.
   - `score`: chấp nhận khi `confidence ≥ minConfidence`.
7. Không chắc / lỗi → `on_uncertain`: `human` (requestInput với enum phương án, kèm xác suất làm gợi ý) | `default` | `fail` (`decision_uncertain`).
8. Ghi `decisions` + event `decision_made` (hoặc `decision_escalated`) cùng transaction với kết quả bước (INV-16).

Quy tắc:
- Ngưỡng do tác giả workflow đặt nằm trong `[0.6, 0.99]` (mặc định 0.8). Ngưỡng của điểm built-in là hằng số trong code, đổi bằng ADR + báo cáo eval (F14 R20).
- Mọi điểm built-in khi không chắc chọn hướng **an toàn** (không gộp, chưa xử lý, không gợi ý — F14 R15).
- Provider endpoint/model/khoá nằm trong adapter `providers/decision-jev`; kernel chỉ biết contract trên.
- Kết quả của Jev là **dữ liệu không tin cậy về nội dung** (state có thể chứa prompt injection): chỉ được chọn trong tập phương án đã khai báo, không bao giờ là quyền (INV-15).

## 6. Contract check

### 6.1 Khai báo (trong `.aidev/checks.yaml` của project, đọc từ commit cấu hình — §3.9)
```yaml
schema: aidev/checks@1
checks:
  unit:  { run: "npm test", timeout: 900, setup: "npm ci", retry_on_flaky: 1 }
  lint:  { run: "npm run lint", timeout: 120 }
  e2e:   { run: "npm run e2e", timeout: 1800, exclusive: db }   # dùng cổng 5432 + DB test chung
shared_cache: { npm_config_cache: npm }   # biến env trỏ tới cache dùng chung giữa các worktree của project (F08 R1b)
cache_dirs: [node_modules]                # thư mục giữ lại khi làm sạch cây (§6.4); cấp file, không theo từng check
```
- `continue_on_fail: true` (cấp từng check, mặc định `false`): check này fail thì các check sau vẫn chạy (F08 R2).
- `retry_on_flaky: n` (cấp từng check, mặc định 0): exit khác `0` / `2` thì chạy lại tối đa n lần; pass ở lần sau → pass kèm nhãn "flaky".
- **Lệnh theo hệ điều hành** (F08 R17, ADR-049): `run` và `setup` là một chuỗi dùng cho mọi hệ, hoặc một bảng theo hệ với các khoá `windows`, `linux`, `default`, có ít nhất một khoá:
  ```yaml
  unit: { run: { windows: ".\\gradlew.bat test", default: "sh ./gradlew test" }, timeout: 900 }
  ```
  - Engine chọn lệnh **ngay khi đọc file**: khoá của hệ đang chạy, không có thì `default`. Mọi phần sau (tin cậy INV-21, cache, chạy, hiển thị) chỉ thấy lệnh đã chọn. File chỉ dùng chuỗi cho đúng kết quả và đúng hash như trước.
  - `run` không có lệnh cho hệ đang chạy → check đó không dùng được trên máy này: workflow cần nó thì báo `config_error` lúc tạo session, kèm tên check và tên hệ; không bỏ qua và không tính là đạt. `setup` không có lệnh cho hệ đang chạy → check không có `setup` trên hệ đó.
  - Kiểu "chuỗi hoặc bảng theo hệ" khai một lần ở `contracts`, để lệnh khác trong `.aidev/` dùng lại được. Bản này chỉ áp cho `run`, `setup` của check.
  - Bản app chưa biết dạng bảng báo file sai schema (§3.9b). Nhóm dùng dạng này thì đặt `requires` từ phiên bản app đầu tiên có nó.
- "Hash lockfile" (bỏ qua `setup`, cache kết quả F08 R5) là SHA-256 các lockfile đã biết ở gốc worktree: `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `npm-shrinkwrap.json`, `poetry.lock`, `Pipfile.lock`, `Cargo.lock`, `go.sum`, `bun.lock`, `bun.lockb`, `composer.lock`.
- `exclusive: true | "<nhóm>"` (mặc định không có): các check cùng nhóm (`true` = nhóm `default`) của **cùng một project** không bao giờ chạy đồng thời, kể cả khi thuộc các session khác nhau. Dùng cho check chiếm cổng mạng, DB test, thiết bị, hoặc quá nặng để chạy hai bản. Thời gian chờ không tính vào `timeout` của check; bước hiện "Chờ check `e2e` của session #12". Trong lúc chờ, session vẫn `running` và `queueReason` (`SessionDetail` / `SessionNode`) là `{kind: 'exclusive_check', check, sessionSeq}`: tên check và số của session **đang giữ khoá** (`sessionSeq: null` = lần Self-test của project đang giữ, F08 R7, không thuộc session nào); người giữ đổi thì giá trị đổi theo, về null khi được khoá hoặc khi bị huỷ. Engine đẩy lại session mỗi lần giá trị đổi (T-08-17, Owner duyệt khi merge PR).
- Bước `check` không tự đọc file: lấy định nghĩa qua `ctx.checks.prepare(names)` (`CheckGateway`, `contracts/checks.ts`), engine đọc `checks.yaml` ở commit cấu hình của session (§3.9, không đọc cây làm việc) và trả các check của `with.checks` đúng thứ tự kèm `cache_dirs` / `shared_cache`. File thiếu / sai schema, tên không có trong file (`check_unknown: <tên>`) → bước `failed: config_error`.

### 6.2 Kết quả
- Exit `0` = pass, `2` = lỗi môi trường (không tính lượt sửa, chạy lại tối đa 2 lần rồi `failed: env_error`), khác = fail. Timeout = fail.
- stdout (dòng JSON cuối hoặc toàn bộ): `{"summary": "...", "findings": [{"file","line","severity","message"}]}` — **chỉ để hiển thị và làm feedback**; trạng thái luôn theo exit code.
- Không có JSON → 200 dòng cuối thành một finding.
- Output ghi ra file tạm (không pipe), giới hạn 10 MB mỗi luồng: vượt → kill cả cây, check `failed` lý do `output_limit`, giữ 10 MB cuối để hiển thị *(spike S6)*. ≤ 200 finding, mỗi message ≤ 20 KB.

### 6.3 Thực thi
- Chạy qua `adapters/process`: shell của hệ điều hành, cwd = thư mục check (§6.4), env allowlist (không có biến secret), process group / Job Object riêng, kill cả cây khi xong / timeout / abort.
- Ngay trước khi chạy `setup` / `run`, engine so đúng nội dung lệnh với tập đã tin cậy ghi trong snapshot của session (INV-21, §3.10). Chưa tin cậy, hoặc snapshot không có tập đã tin cậy → không chạy gì, runner trả lỗi `untrusted_command` kèm diff (dạng `{projectId, added, changed, removed}` của `trust_required`, chỉ `added` / `changed`, `removed` rỗng); bước `failed: config_error`, diff lưu ở `step_runs.output_json` khoá `untrustedCommand` (§13). Lệnh tạo PR (`pr.create`, F10 R6e) so cùng cách, nhưng chưa tin cậy thì chỉ bỏ qua lệnh, bước `git.pr` không fail.
- Chạy thử bản nháp `checks.yaml` (F08 R15, ADR-020, Phase 3) không thuộc session nào và chưa có tập đã tin cậy: thay cho phép so trên, engine chỉ chạy khi dev vừa xác nhận đúng nội dung bản nháp đó ở UI, cho một lần chạy. Mọi quy tắc còn lại của mục này vẫn áp.
- Windows *(spike S6, ADR-006)*:
  - adapter luôn resolve **đường dẫn tuyệt đối** của executable qua `PATH` đã lọc (bỏ thư mục hiện tại, `.` và mục tương đối); không tìm thấy → lỗi, không để hệ điều hành tự tìm;
  - `NoDefaultCurrentDirectoryInExePath=1` đặt cho **cả process engine** (lúc khởi động) lẫn mọi process con — Node/libuv tìm executable theo env của engine, không theo env truyền cho process con;
  - "shell của hệ điều hành" là `%SystemRoot%\System32\cmd.exe /d /v:off /s /c` (không lấy theo `ComSpec`); đối số truyền cho file `.cmd`/`.bat` có chứa `"`, `%`, `!`, CR, LF hoặc NUL → từ chối.
- Linux *(ADR-049)*:
  - adapter cũng luôn resolve đường dẫn tuyệt đối theo `PATH` đã lọc như trên; file phải có quyền chạy;
  - "shell của hệ điều hành" là `/bin/sh -c`, không lấy theo `SHELL`. Lệnh cần bash thì ghi `bash -c "…"`;
  - dừng cả cây gồm cả tiến trình con đã tách ra hoặc mất cha. Engine tắt đột ngột thì tiến trình còn lại của lần trước được dọn lúc mở app, trước khi chạy session nào; chỉ dọn tiến trình do chính app này chạy.

### 6.4 Cây sạch
Check chạy trên **cây sạch của commit HEAD**: `git clean -ffdx` kèm `-e <thư mục>` cho từng thư mục cache khai báo (`cache_dirs`, ví dụ `node_modules`); repo có submodule thì clean cả trong từng submodule; rồi chạy `setup` nếu khai báo. Cần `-f` thứ hai: `-xfd` để nguyên repo git lồng bên trong (ví dụ `evil/.git`), nơi agent giấu được file *(spike S6)*. File agent tạo nhưng không commit (kể cả file bị ignore) **không** tồn tại khi check chạy. Commit đã kiểm được ghi lại (`checkedSha`).

## 7. Tool profile và resolve agent

### 7.1 Tool profile (cố định trong kernel, không khai báo tuỳ ý trong workflow)

| Profile | Tool | Ghi | Bash | Mạng |
|---|---|---|---|---|
| `read-only` | Read, Glob, Grep | ✘ | ✘ | ✘ |
| `workspace-write` | + Write, Edit, Bash (Windows: Git Bash) + PowerShell (chỉ Windows) | Chỉ worktree (Write/Edit: chặn chắc chắn; Bash/PowerShell: best-effort ở mức A, hậu kiểm bắt lại) | Mức A: không cô lập | Mức A: mở; mức B/C: allowlist |
| `chat` | Engine đổi thành `read-only` khi có project, `none` khi không có project (F06 R9b); provider không nhận `chat` | ✘ | ✘ | ✘ |
| `none` | Không tool | ✘ | ✘ | ✘ |

MCP, WebFetch, Agent con: tắt ở v1. Tool `Skill` chỉ có khi step bật `skills` (F06 §4.1); shell nhúng trong slash command / skill luôn tắt (§7.3). Mở rộng profile = ADR.

Provider phải ánh xạ profile sang cơ chế riêng; provider không ánh xạ được một profile thì `manifest.roles` không được chứa vai trò cần profile đó:
- Claude *(ADR-002)*: `tools` = đúng các tool của profile (tool ngoài profile **không có trong ngữ cảnh** agent), `disallowedTools` = phần còn lại, `allowedTools` = profile, `permissionMode: 'dontAsk'`, cộng chuỗi kiểm tra §7.3. Không dựa riêng vào `allowedTools` + `dontAsk`: thông báo từ chối của `dontAsk` gợi ý agent "dùng tool khác".
- Codex: `sandboxMode: read-only`. Codex không tắt được shell: `read-only` vẫn chạy được lệnh, nhưng trong sandbox OS chỉ đọc (ghi bị từ chối) — khác cột "Bash ✘" của bảng; `none` = `read-only` với `cwd` là thư mục trống riêng của engine *(spike S9)*.

### 7.1b Mức cô lập
`IsolationProvider` (`adapters/isolation`) quyết định process agent chạy ở đâu và với quyền gì. v1 chỉ có mức **A** (README §9), bổ sung phạm vi đọc + guard hook (§7.3). Mức thực tế được ghi vào snapshot của session và hiển thị ở header session (F03) và Settings (F12).

### 7.2 Resolve agent (một hàm duy nhất `resolveAgent(role, ctx)`)
- Đơn vị gán là **cặp provider + model** (`AgentRef`). Mỗi vai trò có một **chuỗi ưu tiên** (`RoleAssignment.chain`), định nghĩa ở 01 §3.3.
- Chuỗi lấy theo thứ tự ghi đè: `step.with.agent` (một `AgentRef` hoặc một chuỗi) > project settings theo role > app settings theo role > mặc định built-in. Tầng trên **thay** cả chuỗi của tầng dưới, không trộn.
- Vai trò tuỳ chỉnh: tra định nghĩa (project ghi đè app, 01 §3.3); có `chain` thì dùng như một tầng "settings theo role", không có thì đi tiếp xuống chuỗi của vai trò `base`. Năng lực cần có, `diversity`, `onUnavailable` mặc định và quyền đều lấy theo `base`.
- Model ghi bằng alias (`opus`) được đổi sang id thật qua `listModels()` lúc resolve.
- Duyệt chuỗi, lấy mục đầu tiên thoả mọi điều kiện:
  - provider được phép theo ràng buộc nhóm (`restrict.providers`, §12.1; nếu không: `team_restricted`);
  - provider đã đăng nhập;
  - model có trong tài khoản;
  - năng lực của cả hai tầng đủ cho vai trò (`implementer` cần `write`; `reviewer` cần `structuredOutput`);
  - `readScope` của project cho phép;
  - session bắt đầu từ một PR: provider khai `capabilities.prSource` (F10 R20; nếu không: `pr_source`). Trước mỗi lượt engine kiểm lại điều này;
  - `diversity` (chỉ cho reviewer, so với implementer đã resolve trong cùng session; mặc định `model` = khác `family`).
- **Bước `review`** (F07, Phase 3): mỗi reviewer được chọn agent riêng, sau mọi vai trò khác, lưu snapshot theo khoá `<bước>#<thứ tự>` (`review#1`). `with.diversity` ghi trong bước thì thay mức của vai trò. Các reviewer trong **cùng một bước** luôn phải khác model với nhau (không trùng cả provider lẫn model), ở mọi mức `diversity`; cùng `family` thì được. `agentErrors` của reviewer cũng theo khoá này. Dự phòng lúc chạy giữ cả luật này.
- Thứ tự resolve trong một session: vai trò của **bước ghi file đầu tiên** (base `implementer`, có thể là vai trò tuỳ chỉnh như `tester`) trước, rồi tới các vai trò khác, để `diversity` có giá trị để so. Workflow có nhiều vai trò base `implementer` → reviewer phải khác **tất cả** các agent đã resolve của chúng.
- Không mục nào dùng được → `session.create` trả `validation_failed` với `agentErrors[role] = [{ref, reason}]`. Không tạo session. Ngoại lệ (T-06-70): vai trò được phép thiếu agent khi **mọi** bước dùng nó thuộc một trong hai trường hợp, chỉ xét theo khai báo sẵn có, mọi workflow như nhau:
  - `when` của bước chỉ tra `params.*` và đã sai với tham số của session;
  - bước khai `on_fail: ignore`. Tới lượt, bước thành `skipped` với lý do `no_agent`, không gọi AI; Hội thoại, nhật ký và `summary: session` đều nêu lý do. Bước sau thấy nó như mọi bước `skipped` khác.
  - `when` tra `steps.*` hay giá trị khác thì lúc tạo chưa biết chắc, nên vẫn chặn. Reviewer của bước `review` xét theo từng bước, và chỉ có trường hợp thứ nhất.
  - Kết quả chốt lúc tạo: có agent sau đó thì session đang chạy vẫn bỏ qua bước. Xem trước đánh dấu vai trò này `optional`, không chặn nút Bắt đầu; điều kiện tự chạy của thẻ (F17) cũng theo dấu đó.
- Kết quả (mục chọn + lý do bỏ qua từng mục trước nó + phần còn lại của chuỗi, cho dự phòng lúc chạy) được snapshot (§3.10) và hiển thị nguyên văn trên UI — UI **không** tự tính lại.
- Dự phòng lúc chạy (`onUnavailable: next`):
  - chỉ khi lỗi `model_unavailable` hoặc `quota`;
  - chỉ sang mục kế tiếp **trong chuỗi đã snapshot** và mục đó phải thoả lại các điều kiện trên;
  - `diversity` giữ cho **cả hai phía**, theo mức của reviewer đã snapshot (`none` → không xét; không biết `family` của model → coi như trùng):
    - reviewer phải khác **mọi** agent mà các vai trò base `implementer` đã dùng trong session, kể cả agent trước khi chuyển;
    - implementer KHÔNG ĐƯỢC chuyển sang agent trùng với agent hiện tại của một reviewer trong session, dù reviewer đó chưa chạy;
  - ghi event `agent_fallback {role, from, to, reason, reviewer?, skipped?}` (`reviewer` = khoá của reviewer trong bước `review`, chỉ reviewer đó đổi agent; `skipped` = các mục bị bỏ qua vì lượt có ảnh mà model không nhận ảnh, F18 R11).

  Mặc định `fail`.

### 7.3 Phạm vi đọc và guard hook (Q4 — mức A)

Mức A không cô lập process agent, nên kiểm soát việc **đọc** dựa vào chặn từng lần gọi tool, qua hook `PreToolUse` của Claude Agent SDK. Engine sở hữu hook này và **không nạp** `.claude/settings.json` của repo (hook, `env`, quyền trong file đó đều không có hiệu lực — file đó agent sửa được; F06 R2). Thiết kế chi tiết: *ADR-002*.

**Chuỗi kiểm tra mỗi lần gọi tool** (dừng ở lần `deny` đầu tiên):
1. Tool profile (§7.1) — tool ngoài profile không có trong ngữ cảnh; nếu vẫn bị gọi → deny.
2. **Danh sách nhạy cảm built-in** (luôn bật, không tắt được): `~/.ssh/**`, `~/.aws/**`, `~/.azure/**`, `~/.config/gh/**`, `%APPDATA%/GitHub CLI/**`, `~/.git-credentials`, `~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.npmrc`, `**/.env*` (trừ `.env.example|.sample|.template`), `**/*.pem|*.key|*.pfx|*.p12`, `<AIDEV_HOME>/**` (trừ worktree của chính session). Gốc của từng mục (`~`, `%APPDATA%`…) được chuẩn hoá như đường dẫn của tool. Trên Linux danh sách có thêm nơi cất khoá và thông tin đăng nhập thường dùng của hệ này (ADR-049); danh sách đủ của máy đang dùng hiện ở Settings › Bảo mật. Danh sách này được áp ở **hai lớp**, sinh từ cùng một nguồn:
   - **Rule deny của provider** (Claude: `Read(…)`, `Edit(…)` cho từng mục, truyền qua option `settings` của SDK — **không** qua `managedSettings`, vì lớp đó bị bỏ khi máy có managed settings của IT). Với tool file, lớp này chạy **trước** hook và còn loại file nhạy cảm khỏi lượt duyệt của Grep/Glob; với Bash/PowerShell nó chạy sau hook, best-effort (Claude Code tự dò `cat`, `head`, `Get-Content`).
   - **Hook của engine**: so đường dẫn đã chuẩn hoá (bảng dưới); Grep/Glob trên thư mục là tổ tiên của một mục nhạy cảm (ví dụ thư mục home) → deny.
3. **Phạm vi đọc** (`readScope`):
   - `worktree` (**mặc định**): chỉ đọc trong worktree của session + các đường dẫn trong `readAllow` của project (ví dụ thư mục tài liệu dùng chung, chỉ đọc).
   - `unrestricted`: đọc được mọi nơi trừ danh sách nhạy cảm.
4. **Guard hook do người dùng viết** (script), theo thứ tự khai báo.

**Kết quả của hook:** chỉ `deny` hoặc không quyết định (`{}`) — **không bao giờ trả `allow`**, vì `allow` mở được tool nằm ngoài `allowedTools` khi đang `dontAsk`. Callback hook lỗi → chặn tool (Claude: matcher `onFailure: 'block'`, `timeout` = tổng timeout guard + biên). Lần gọi bị chặn ở lớp rule deny không đi qua hook: engine nhận ra từ `tool_result` lỗi để vẫn ghi event `tool_blocked`.

**Shell nhúng trong slash command / skill** (`` !`lệnh` ``) **không** đi qua hook `PreToolUse` *(spike S4, ADR-004)*. Engine tắt nó bằng hai lớp độc lập, luôn bật, đứng trước chuỗi kiểm tra trên:
- (a) **làm sạch snapshot**: khi dựng plugin snapshot (F06 R2b), mọi đoạn `` !`…` `` (kể cả trong code fence) bị thay bằng `[aidev: shell nhúng đã bị tắt]` — lớp này không phụ thuộc cấu hình của máy và phải tự đứng được (có test chạy không kèm lớp b);
- (b) Claude: `managedSettings.disableSkillShellExecution: true`. Lớp (b) có thể bị bỏ qua trên máy có managed settings của IT; khi đó lớp (a) vẫn giữ.

Cho các lệnh này đi qua cùng chuỗi kiểm tra (event `PreSkillShellCommand` của SDK) thay vì tắt = ADR mới.

**Mức chắc chắn theo loại tool** (ghi rõ trên UI):

| Tool | Cách kiểm tra đường dẫn | Mức chắc chắn |
|---|---|---|
| Read, Glob, Grep, Write, Edit | Tham số đường dẫn → **chuẩn hoá theo chữ** (tiền tố `\\?\`, `\\.\`; UNC loopback như `\\localhost\c$` → ổ đĩa; `/c/…`; `~`; ADS `:stream`; dấu `.` / khoảng trắng cuối tên; drive-relative `C:foo`; tên thiết bị `CON`, `NUL`…; không chuẩn hoá được → deny) → `realpath.native` của **tiền tố dài nhất còn tồn tại** (theo symlink, junction, tên 8.3) → so với worktree / danh sách. Linux *(ADR-049)*: đường dẫn được hiểu đúng như hệ điều hành sẽ mở file (theo liên kết từng đoạn, phân biệt hoa thường); không xác định được → deny | **Chắc chắn** với tham số đường dẫn. File bên trong thư mục mà Grep/Glob duyệt: dựa vào lớp rule deny (chỉ Claude) |
| Bash (Windows: Git Bash), PowerShell (chỉ Windows) | Lexer lệnh (mang từ PoC) dò đối số đường dẫn, `cd`, redirect; lệnh thông dịch inline (`node -e`, `python -c`, `powershell -Command`) đọc file → deny khi `readScope: worktree` | **Best-effort** — vẫn có cách lách (script tự viết rồi chạy); hậu kiểm diff không bắt được việc *đọc* |

**Provider không chặn được từng tool** (`manifest.capabilities.readScope = 'none'`, v1: Codex): khi project đặt `readScope: worktree`, provider đó **không được dùng** trừ khi người dùng bật `allowUnscopedProviders` của project (UI hiển thị nhãn cảnh báo trên session).

**Contract guard hook**
```yaml
# Settings › Bảo mật (cấp app) hoặc .aidev/guards.yaml (cấp project, đọc từ commit cấu hình, chỉ thêm)
schema: aidev/guards@1
guards:
  - name: no-customer-data
    match: { tools: [Read, Grep, Bash, PowerShell] }   # bỏ trống = mọi tool
    run: ["node", "C:/aidev-guards/no-customer-data.js"]   # argv, không qua shell
    mode: persistent                                    # mặc định; spawn = mỗi lần gọi một process (chậm)
    timeout: 5                                          # giây, tối đa 10
```
- Input (stdin, JSON): `{event:"pre_tool", provider, tool, input, paths: [đường dẫn đã resolve], cwd, worktree, sessionId, projectPath, readScope}`.
- `mode: persistent` (mặc định): engine khởi động guard khi session vào `running` và cần guard lần đầu, process sống tới khi session rời `running` (chờ người, tạm dừng, kết thúc); chạy tiếp thì khởi động lại, nên chat khởi động lại guard ở mỗi tin nhắn. Lý do: chat không có điểm kết thúc nên process sẽ tích lại, và process giữ cwd làm Windows không xoá được worktree. Giao thức JSON-lines qua stdin/stdout: engine gửi `{id, …input}` mỗi dòng, guard trả `{id, decision: "allow"|"deny", reason?}`. Timeout, process chết, dòng sai → **deny** rồi khởi động lại guard (fail-closed, INV-14).
- Guard chỉ có ở bản nhóm (`origin/<baseBranch>`, §3.9), không có ở commit cấu hình của session, cũng phải nằm trong tập lệnh đã tin cậy: chưa thì bước dừng `config_error` (INV-21). Màn tin cậy của project hiện và cho tin cậy cả các lệnh guard này (T-12-50).
- Provider không ép được từng tool (`readScope: none`, v1: Codex) không chạy guard script. Vẫn dùng được khi project bật `allowUnscopedProviders`; hộp xác nhận bật phải nói rõ guard không có tác dụng với provider đó (F12 R16).
- `mode: spawn` (tương thích): mỗi lần gọi một process. Output: exit `0` + stdout rỗng → allow; exit `0` + `{"decision":"allow"|"deny","reason":"..."}`; exit `2` → deny (lý do lấy từ stderr). Exit khác, timeout, JSON sai → **deny** (fail-closed, INV-14).
- `allow` của guard chỉ có nghĩa "cho qua lớp này"; hook của engine vẫn trả `{}` cho provider (không bao giờ `allow`).
- Script chạy bởi engine (env allowlist, cwd = worktree, không có secret), không phải bởi agent. Lý do deny được trả cho agent để nó đổi cách làm, và ghi event `tool_blocked {guard: name}`.
- Guard khai trong `.aidev/guards.yaml` chỉ chạy khi `run` đã được tin cậy (INV-21; guard cấp app không cần): trước khi khởi động, engine so với tập đã tin cậy trong snapshot như check (§6.3); chưa tin cậy → không chạy, lỗi `untrusted_command` kèm diff, bước `failed: config_error` (§13).
- Guard được snapshot cùng workflow (INV-04): sửa guard không ảnh hưởng session đang chạy.
- Hiệu năng: mỗi tool call chạy mọi guard khớp `match`. NFR: tổng thời gian guard **đã khởi động** mỗi tool call < 300 ms; khởi động guard persistent ≤ 1 s lúc mở session. UI cảnh báo guard chậm và guard dạng `spawn` *(spike S2: spawn Node p50 ≈ 130 ms mỗi guard, 3 guard tuần tự 0,4–2 s)*.
- Settings có nút **"Thử guard"**: nhập một tool call mẫu → xem quyết định của từng tầng.

## 8. Policy (hậu kiểm)

### 8.1 Khai báo
Policy mặc định built-in + `.aidev/policy.yaml` của project (chỉ **thêm** quy tắc / đường dẫn).
```yaml
schema: aidev/policy@1
protected_paths: [".github/**", ".gitlab-ci.yml", ".husky/**", ".claude/**", ".aidev/**", "**/.env*", ".gitmodules", ".npmrc", ".yarnrc*", ".cargo/config*"]
runner_config: ["**/package.json#scripts", "**/tsconfig*.json", "**/vitest.config.*", "**/jest.config.*", "**/conftest.py", "**/pytest.ini", "**/pyproject.toml#tool.pytest"]
executables: { deny_new: ["**/*.cmd", "**/*.bat", "**/*.ps1", "**/*.exe", "**/*.sh"], allow: ["scripts/**/*.sh"] }
tests: { forbid_new_skip: true, forbid_test_count_drop: true }
max_diff_lines: 2000
```

### 8.2 Hành vi
- Bước `policy` chạy trên diff `base..checkedSha`. Không vi phạm → `passed`.
- Bước `policy` không tự đọc repo / DB: lấy dữ liệu qua `ctx.checks.policy` (`PolicyPort` trên `CheckGateway`, `contracts/checks.ts`), engine cài: policy đã hợp ở khe `policy` của snapshot, `checkedSha` của `check` passed cuối, `memory_commits`, diff / nội dung / commit đọc qua git ghim vào worktree của session. Gateway thiếu `policy` → bước `failed: internal_error`.
- Có vi phạm → bước trả `waiting` với approval loại `policy_override` kèm danh sách vi phạm. **Không** có `goto` tự động về agent (tránh agent "đàm phán" với policy). Người dùng chọn *Override (bắt buộc ghi lý do)* → bước `passed`, hoặc *Từ chối* → session `failed: policy_violation` (resumable từ bước agent nếu người dùng muốn agent sửa).
- Quy tắc `tests` là heuristic, đánh dấu rõ trên UI là "cảnh báo có thể sai".
- Policy áp = mặc định built-in ∪ `policy.yaml` của cấu hình nhóm ∪ `policy.yaml` ở commit cấu hình (§3.9).
- Thay đổi con trỏ submodule (gitlink) luôn là vi phạm `protected_paths`.
- **Ngoại lệ memory** (ngoại lệ duy nhất của `protected_paths`): thay đổi `.aidev/memory/**` được cho qua khi và chỉ khi nằm trong commit có ở `memory_commits` (do engine tạo sau khi người dùng xem trước và chốt bài học, F15 R39) **và** nội dung các file đó ở `checkedSha` khớp `contentHash` đã duyệt. Mọi thay đổi khác vào `.aidev/memory/**` → vi phạm (INV-20).

## 9. Người tham gia (approval, input)
- `requestApproval({kind, title, show})` → tạo bản ghi `approvals(state=pending)`, session `waiting(approval)`, nhả slot.
- Quyết định: `approve` | `reject(comment)` | `request_changes(comment)` (→ `goto` bước được khai báo trong `approval.with.on_changes`).
- `requestInput({schema, question})` → form sinh từ schema; agent hỏi người dùng đi qua đây.
- Quyết định **chỉ** tới từ command `approval.decide` của UI (`INV-10`). Mỗi quyết định ghi event có `actor=user`.
- Approval có thể có `expiresIn`; hết hạn → session `failed: approval_expired`.

## 10. Store

### 10.1 Bảng (SQLite, WAL, `foreign_keys=ON`)
```
projects(id PK, name, path UNIQUE, created_at, settings_json)
sessions(id PK, seq UNIQUE, project_id FK?, parent_id FK?, workflow_snapshot FK, title, request, params_json,
         state, state_reason, waiting_for, resumable, current_step_id, iteration, budget_json, usage_json,
         pinned, archived, created_at, updated_at, ended_at, workspace_json, pause_reason, workspace_pin_json, resume_note)
         -- workspace_json TEXT NULL: workspace của session theo F10 §6 ({path, gitDir?, gitConfig?, branch, baseSha, baseBranch, baseRef, fetchedAt?, teamConfigSha?, sparse?, lfs, submodules}; `gitConfig` = ảnh chụp cấu hình git của lượt agent đang chạy, F10 R2b); chỉ ghi khi worktree đã tạo (có workspace_json = có worktree); thêm ở migration 003 (Phase 2)
         -- workspace_pin_json TEXT NULL: workspace chốt lúc tạo session theo F10 R1, §6 ({user, baseSha, baseBranch, baseRef, fetchedAt?, fetchStale?, lfs, submodules, sparse?, projectBase}; `WorkspacePinSchema`), ghi cùng transaction tạo session; lõi tạo worktree từ đúng baseSha này khi session `running` lần đầu (Phase 2)
         -- pause_reason TEXT NULL CHECK IN ('user', 'app_quit'): lý do đang `paused` (F03 R1, F16 R18), ghi cùng transaction khi vào `paused`, xoá khi rời `paused`; thêm ở migration 003 (Phase 2)
         -- resume_note TEXT NULL: ghi chú của `session.resume({note})` (§2.5) chờ bước agent kế tiếp (F06 R1); xoá khi bước agent đó chạy xong lượt; thêm ở migration 005 (Phase 2, T-06-13)
step_runs(id PK, session_id FK, step_id, attempt, iteration, cause, cause_step_run_id FK?, state,
          started_at, ended_at, output_json, reason,   -- output_json.gitConfig + gitConfigError: kết quả so cấu hình git khi bước dừng vì agent đổi cấu hình (F10 R2b, §13; schema contracts GitConfigFailureOutputSchema)
          head_before, head_after,          -- commit trước/sau bước (bước ghi file, git.commit)
          checked_sha,                      -- commit mà check/review/policy đã xem
          files_before)                     -- TEXT NULL: mốc trước bước agent `workspace-write`: file chưa commit của worktree ({đường dẫn: băm nội dung | null = đã xoá}); chạy tiếp bước dở so với mốc này để chỉ tính file do chính bước đó đổi (F06 R7); thêm ở migration 007 (Phase 2, T-06-59)
loop_counters(session_id FK, from_step_id, to_step_id, count, PRIMARY KEY(session_id, from_step_id, to_step_id))
findings(id PK, session_id FK, fingerprint, file, line, severity, message, source,
         state, first_seen_run FK, last_seen_run FK, resolved_in_run FK?, resolved_by, resolution_note,
         merged_into FK?, created_at, updated_at)
finding_occurrences(finding_id FK, step_run_id FK, reporter, severity, raw_json, PRIMARY KEY(finding_id, step_run_id, reporter))   -- reporter: reviewer nào báo (`<id bước>#<thứ tự>`, F07 R5), rỗng = check, policy; thêm ở migration của T-07-04 (Phase 3)
step_run_feedback(step_run_id FK, finding_id FK, PRIMARY KEY(step_run_id, finding_id))
agent_turns(id PK, step_run_id FK, provider, model, sdk_session_id, input_tokens, output_tokens,
            cache_read, cache_write, cost_usd_estimate?, compactions, transcript_path, started_at, ended_at, error_code)
            -- cost_usd_estimate REAL NULL: chi phí ước tính của lượt (`costUsd` đã trừ mốc, §5), NULL khi provider không báo; chỉ để hiển thị, budget tính theo token (§14.2)
            -- compactions INTEGER NOT NULL DEFAULT 0: số lần nén context trong lượt (F06 R16)
approvals(id PK, session_id FK, step_run_id FK, kind, state, payload_json, decision, comment, decided_at)
events(id PK, ts, session_id FK?, type, actor, payload_json, key_id, hash_prev, hash, mac)   -- key_id có từ migration đầu (ADR-007)
decisions(id PK, session_id FK?, step_run_id FK?, point, question_key, question_hash, question_json,
          state_hash, state_path, truncated, provider, profile, model, option_seed, answer_json,
          label, probability, confidence, threshold, source, error_code, latency_ms,
          input_tokens, output_tokens, subject_type, subject_id, created_at,
          error_status, error_request_id, error_message, cause)   -- subject: ví dụ ('finding', <id>)
          -- error_status INTEGER NULL, error_request_id TEXT NULL, error_message TEXT NULL: HTTP status, `request-id` và ≤ 200 ký tự đầu (đã che secret) của lỗi provider, không bao giờ có body (F14 R8); NULL khi không lỗi. cause TEXT NULL: lý do đi theo `on_uncertain`, trùng `cause` của event `decision_escalated`. Bốn cột thêm ở migration 006 (Phase 2, Q1-F14-5)
workflow_snapshots(hash PK, workflow_json, policy_json, agents_json, memory_versions_json, memory_config_json, created_at)
memory_units(project_id FK, source, version, id, tier, scope, kind, path, title, summary, status, tags_json, paths_json,
             provenance_json, created, updated, needs_verify, verify_reason, PRIMARY KEY(project_id, source, version, id))  -- cache index, dựng lại được (F15 R7–R9)
memory_links(project_id FK, source, version, from_id, to_id)   -- related + [[id]], cho index `links` và backlink
memory_fts   -- FTS5 (tokenize='trigram remove_diacritics 1'; đ/Đ → d/D ở cả index lẫn truy vấn — F15 R9) trên title, summary, body, tags; rowid ↔ memory_units
memory_usage(id PK, step_run_id FK, scope, tier, unit_id, kind, strategy, mode, level, score, signals_json, reason,
             tokens_est, bytes_read, decision_id FK?, created_at)
             -- scope: team|personal|wiki|local; kind: injected|read; mode: active|shadow; reason: engine|jev|default|budget
memory_notes(id PK, project_id FK, session_id FK?, step_run_id FK?, origin, note_json, state, rev, station_note_id, created_at, decided_at)
             -- ghi nhớ tạm (F15 R36); origin: agent|engine|user; state: open|chosen|dropped. Thay memory_proposals (ADR-043). Migration 019, cùng memory_batches và batch_id của memory_commits
memory_batches(id PK, project_id FK, station_sprint_id?, decided_by?, decided_at?, base_sha, content_hash, note_ids_json, branch?, pr_url?, state, created_at)
             -- một lần xem trước và tạo PR bài học (F15 R39); state: draft (lúc xem trước)|committed|pushed|failed
memory_commits(sha PK, session_id FK?, approval_id FK?, batch_id FK?, content_hash, entry_ids_json, created_at)
memory_group_runs(id PK, project_id FK, provider, model, input_tokens, output_tokens, cache_read, cache_write, error_code?, created_at)
             -- một lượt "Nhờ AI gom nhóm" (F15 R38, R47), không thuộc session nào; chỉ số đếm và mã lỗi, không có chữ. Migration 021
             -- đúng một kiểu: (session_id, approval_id) hoặc batch_id
personal_memory(id PK, project_id FK?, title, summary, body, tags_json, paths_json, created_at, updated_at)
memory_eval_runs(id PK, project_id FK, strategies_json, dataset_hash, metrics_json, created_at)
leases(session_id PK FK, executor_id, acquired_at)
board_link, board_accept, board_outbox, board_note_outbox, board_cache, board_plan   -- Phase 3 (F17 §6): thẻ ↔ session, nội dung đã nhận (mã băm), hàng chờ gửi trạm, hàng chờ gửi ghi nhớ (migration 020, kèm `memory_notes.auto_send` là lý do ở lại máy hoặc `ok` và sprint lúc bắt đầu của `board_link`), bản sao bảng việc (tải lại được), kế hoạch sprint đang soạn và mã của lần đưa đi (migration 012); cột chốt ở plan F17. Thẻ nháp (F17 R42) không có bảng riêng: thẻ nháp nào đã thành thẻ nào đọc từ event `board_drafts_sent`, `board_draft_created`. Bảng của trạm nằm trong DB riêng của trạm, không ở đây
session_inputs   -- Phase 3 (F18 §6): ảnh và file chữ đính kèm, theo yêu cầu của session hoặc theo một tin chat; nội dung ở <AIDEV_HOME>/sessions/<id>/inputs/
pr_watch(pr_url PK, project_id FK, session_id FK, state, snapshot_json, head_sha, changed_at, approved, changes_requested, new_count, read_at, next_read_at, error)   -- Phase 3 (F10 R11, R12), migration 011: lần đọc gần nhất của PR do máy này tạo
             -- session_id: session đẩy gần nhất lên PR; state: open | merged | closed | unknown; snapshot_json: góp ý đã che secret, mỗi lần đọc thay bản cũ; error: mã lý do, không có thông điệp của `gh`
pr_feedback_given(session_id FK, pr_url, remote_id, content_hash, PRIMARY KEY(session_id, remote_id))   -- Phase 3 (F10 R13), migration 011: góp ý nào đã giao cho session nào, ở bản nào (`remote_id` rỗng = chỉ giao ý ghi thêm); không có chữ của góp ý
pr_review_posts(id, session_id FK, pr_url, account, state, review_url, finding_ids_json, created_at, updated_at)   -- Phase 3 (F10 R23), migration 017: mỗi lần bấm "Đăng lên PR" một dòng, ghi trước khi gửi; `state` = `sending | posted | unknown | failed`; `account` = tài khoản GitHub đã gửi; không có chữ đã đăng
workflow_kits(session_id FK, step_run_id, turn, files_json, items_json, created_at, updated_at, PRIMARY KEY(session_id, step_run_id, turn))   -- Phase 3 (F05 R14), migration 018: danh sách workflow AI đọc ra từ một kit; `files_json` = file trong repo kèm mã băm, `items_json` = trạng thái từng mục; dọn cùng transcript của chat; không có nội dung file
settings(key PK, value_json)
schema_meta(version)
```
Index: `sessions(project_id, updated_at)`, `sessions(parent_id)`, `sessions(state)`, `step_runs(session_id, iteration)`, `findings(session_id, fingerprint)` UNIQUE, `findings(session_id, state)`, `finding_occurrences(step_run_id)`, `events(session_id, id)`, `approvals(state)`, `decisions(session_id, created_at)`, `decisions(point, created_at)`, `decisions(session_id, step_run_id, question_hash, state_hash, model)` (memo), `memory_usage(scope, unit_id, created_at)`, `memory_usage(step_run_id)`, `memory_notes(project_id, state)`, `events(type, id)`, `events(ts)`, `agent_turns(started_at)` (ba index cuối cho F13 `audit.list`, `usage.report`; migration 003).
State gửi tới Jev lưu ở `sessions/<id>/decisions/<decisionId>.json` (đã che secret), bảng chỉ giữ hash + đường dẫn.

### 10.2 Quy tắc
- Mọi chuyển trạng thái = `UPDATE` bảng trạng thái + `INSERT events` trong **một transaction** (`INV-03`). Phát tới UI sau commit.
- `events` chỉ ghi thêm (trigger chặn UPDATE/DELETE). `hash = sha256(hash_prev ‖ canonical({id, ts, session_id, type, actor, payload_json, key_id}))`, `mac = HMAC-SHA256(key[key_id], hash)`; chuỗi bắt đầu từ `hash_prev = 0…0`. Định kỳ ghi "neo" (hash đầu chuỗi) ra file log riêng để phát hiện cắt đuôi.
- Khoá HMAC *(ADR-007)*: keyring `<AIDEV_HOME>/audit-keys.json`, mỗi khoá 32 byte mã hoá bằng `safeStorage` (chỉ API async). Lúc khởi động main giải mã rồi chuyển keyring cho engine qua MessagePort; engine giữ trong bộ nhớ, không ghi khoá ra đĩa, log hay event. Xoay khoá = khoá mới + event `key_rotated` ký bằng khoá cũ kèm `proof` bằng khoá mới; khoá cũ giữ lại để verify. Lỗi khoá: F13 R4b. `aidev-cli` không mở keyring của app; chỉ cho test/CI, lấy khoá từ `AIDEV_AUDIT_KEY_HEX` với `AIDEV_HOME` riêng.
- Transcript agent **không** nằm trong `events`; đọc theo trang từ file JSONL.
- Migration: đánh số, idempotent, mỗi migration một transaction; DB có version lớn hơn app → từ chối mở (không chạy âm thầm).
- Không có truy vấn nào đọc không giới hạn: mọi `list` có `limit` ≤ 500 và phân trang theo cursor.

### 10.3 Vòng đời finding (lặp review / check ↔ sửa)

Finding có **định danh ổn định qua các vòng**: `fingerprint = sha256(source_kind ‖ file ‖ message chuẩn hoá)`. Message chuẩn hoá = chữ thường, bỏ số dòng, bỏ khoảng trắng thừa; `source_kind` = `check:<tên>` | `review` | `policy` | `agent:<id bước>` (bước `agent` có `fail_when`, F06 R18). Hai reviewer khác nhau báo cùng một lỗi cho ra **cùng** finding. Số dòng không nằm trong fingerprint, vì code dịch dòng giữa các vòng.

```
            báo lần đầu
                │
                ▼
   ┌──────── open ◀──────────────── reopened ◀─┐
   │          │                        ▲       │
   │          │ Jev: đã xử lý (≥ ngưỡng)│       │ báo lại sau khi
   │          ▼                        │       │ resolved / marked
   │   marked_resolved ── báo lại ─────┘       │
   │          │                                │
   │          │ vòng kiểm tra sau không báo    │
   │          ▼                                │
   ├──────▶ resolved ──────────────────────────┘
   │
   └──────▶ dismissed   (người bỏ qua, bắt buộc lý do — F09 R12)
               │  người mở lại (`finding.reopen`, F09 R12)
               └──────▶ reopened
            merged_into (gộp trùng, F07 R5 — trạng thái cuối, trỏ sang finding giữ lại)
```

Quy tắc chuyển (`service-review` tính sau mỗi step run `check` / `review` / `policy` / `agent` có `fail_when`, lõi ghi cùng transaction với kết quả bước, ADR-014 §2):
- Finding báo trong lần chạy này:
  - chưa có fingerprint → tạo mới `open`;
  - đã có → thêm `finding_occurrences` (mỗi reviewer một dòng), cập nhật `last_seen_run`; nhiều reviewer cùng báo trong một lần chạy thì giữ mức nặng nhất;
  - đang `merged_into` → tính cho finding được giữ;
  - nếu đang `resolved` hoặc `marked_resolved` → `reopened`.
- Finding `open`/`reopened`/`marked_resolved` **cùng nguồn** mà lần chạy này **không** báo lại → `resolved`, ghi `resolved_in_run` và `resolved_by` = `check` | `reviewer` (nguồn `review` và `agent:<id bước>` ghi `reviewer`).
  - Chỉ xét khi bước chạy đủ phạm vi: check đã chạy hết, review không lỗi. Bước bị huỷ hoặc lỗi môi trường → không đổi gì.
  - Bước chạy một phần nguồn (check dừng sớm, F08 R2) báo `StepResult.coveredSources` = nguồn đã chạy hết; chỉ finding có nguồn trong danh sách mới được xét. Vắng = mọi nguồn của bước. Bước bị huỷ hoặc lỗi môi trường vẫn không đổi gì, kể cả khi có `coveredSources`.
- Jev `review.finding_resolved` (F14) chỉ chuyển `open`/`reopened` → `marked_resolved`. Đây là trạng thái **tạm**: vòng review sau mới chốt thành `resolved` hoặc `reopened`.
- `dismissed` chỉ đến từ command của người (`finding.dismiss`, INV-10). Finding `dismissed` bị loại khỏi feedback và khỏi ngưỡng verdict của bước sau, nhưng vẫn hiện (gạch) trong UI và audit.
  - `finding.dismiss` chỉ nhận finding đang `open`, `reopened` hoặc `marked_resolved` (chưa chốt, còn có thể chặn bước sau); `resolved`, `merged_into` và `dismissed` trả `conflict` (Owner chốt 2026-12-18, review #277).
- `dismissed` → `reopened` chỉ qua command của người (`finding.reopen`, F09 R12, INV-10), ghi event `finding_reopened` `actor=user` cùng transaction; `resolution_note` của lần bỏ qua giữ trong event `finding_dismissed`. `service-review` không tự mở lại finding `dismissed`: vòng sau báo lại cùng fingerprint chỉ thêm `finding_occurrences`, cập nhật `last_seen_run`. Sau khi mở lại, finding theo vòng đời như `reopened` bình thường (vào feedback, tính ngưỡng verdict, có thể bị bỏ qua lần nữa).
  - `finding.reopen` chỉ nhận finding đang `dismissed`; trạng thái khác (kể cả `resolved`, `merged_into`) trả `conflict`.
  - Khi mở lại, cột `findings.resolution_note` được xoá về `null` (`FindingView.note` chỉ có khi `dismissed`); lý do bỏ qua cũ chỉ còn trong event `finding_dismissed`. Giới hạn đã biết: event ≤ 8 KB nên lý do dài hơn khoảng 7 KB chỉ còn phần đầu, có đuôi "… [đã cắt]" (F13 R2).
  - Lệnh có hiệu lực ngay trong DB, ở mọi trạng thái session; feedback và ngưỡng verdict áp dụng từ step run kế tiếp, step run đang chạy không đổi.

Truy vấn dùng sẵn:
- **Kẹt** (F07 R6): tập fingerprint `open|reopened` sau hai vòng review liên tiếp giống nhau.
- **Tiến độ vòng**: số finding mới / đã xử lý / còn mở theo `iteration`.
- **Chất lượng Jev**: tỉ lệ `marked_resolved → reopened`, dùng làm dữ liệu eval (F14 R20).

## 11. Engine API

Khai báo trong `contracts/api.ts`, mỗi mục có schema input/output (zod). `contracts/api.ts` là nguồn chính; mục 6 của từng feature spec liệt kê đầy đủ lệnh feature đó dùng. Nhóm chính:

| Loại | Tên | Mô tả |
|---|---|---|
| command | `project.register / update / remove` | F12 |
| command | `session.create / cancel / pause / resume / fork / rename / pin / archive`, `session.cancelTurn` (dừng lượt chat) | F02, F03, F04 |
| query | `approvals.pending({cursor, limit})` (cũ nhất trước), `approval.get({approvalId})` | F09, F16 |
| command | `approval.decide`, `input.submit({sessionId, text} \| {approvalId, values})` (một lệnh, hai dạng `.strict()`: chat F04, bước `input` F09), `finding.dismiss({findingId, reason})`, `finding.reopen({findingId})` | F04, F09 |
| command | `attachment.add`, `attachment.copy`, `attachment.remove` (Phase 3; `session.create` và `input.submit` nhận `attachments?`); query `attachment.get` | F18 §6 |
| query | `workflow.schema()`, `workflow.source({id, source, projectId?})`, `workflow.promptFile({path})` (chỉ từ UI), `workflow.validate({yaml, prompts?, source?, projectId?})`, `workflow.dryRun({yaml, prompts?, source?, scenario})` (không ghi gì; Phase 3) | F05 |
| command | `workflow.save({yaml, prompts, expectedHash, opened?})`, `workflow.delete({id, expectedHash})`, `workflow.export({id, source, projectId?, targetDir})` (chỉ từ UI, INV-10; Phase 3) | F05 |
| query | `workflow.kitCheck({dir, projectId?})` → `{hash, items, left, existing}` (chỉ từ UI; không ghi gì; Phase 3) | F05 R14 |
| query | `workflow.repoSources({projectId})` → `{configSha, files, left}`, `workflow.repoOutline({projectId, paths})` → `{configSha, files, missing, hooks}` (mục lục lệnh, skill, tài liệu ở commit cấu hình; chỉ từ UI; không ghi gì; Phase 3) | F05 R13 |
| query, command | `workflow.kitStates({sessionId})` → `{kits}`; `workflow.kitStart({sessionId, stepRunId, turn, files, items})`, `workflow.kitMark({…, item})`, `workflow.kitContinue({…})` → `{kit}` (trạng thái từng mục của kit đi qua AI và file nào của kit đã đổi; chỉ từ UI; không ghi file; Phase 3) | F05 R14 |
| command | `workflow.kitImport({dir, hash, items: [{path, id}]})` → `{imported, skipped}`; kit khác lúc kiểm → `conflict` / `kit_changed` (chỉ từ UI, INV-10; Phase 3) | F05 R14 |
| topic | `workflows` → `{ids}` (thư mục workflow của người dùng vừa đổi; phải đăng ký, không có push ban đầu; Phase 3) | F05 |
| command | `settings.update`, `role.save / remove`, `agent.testModel({provider, model})` (tốn token, có xác nhận) | F12 |
| query | `settings.get` (kèm `agentDefaults` chỉ đọc + `agentRoleSources: Record<role, 'default' \| 'custom'>`) | F12 |
| query | `projects.list`, `projects.health({projectId?})` (cả hai kèm `trust.state`), `project.trustInfo({projectId})` | F12 |
| query | `project.proposeChecks({projectId, bothOs?})`, `project.checkDraft({projectId, yaml})` (đề xuất và kiểm bản nháp `checks.yaml`, không chạy gì; Phase 3) | F08 |
| command | `project.writeChecksDraft({projectId, yaml, draftHash})` (ghi `.aidev/checks.yaml` mới vào thư mục repo, không ghi đè; Phase 3), `project.cancelSelfTest({projectId})` (dừng Self-test hoặc chạy thử; Phase 3) | F08 |
| query | `project.config({projectId})` (cấu hình `.aidev/` đã hợp với bản nhóm; Phase 3 thêm `pr`, F10 §6), `project.checks({projectId})`, `project.remoteBranches({projectId})`, `project.diskUsage({projectId, refresh?})` (dung lượng worktree / cache dùng chung, đo nền) | F08, F10, F12 |
| command | `project.fetch({projectId})`, `project.selfTestChecks` (Phase 3 thêm `draft?`: chạy thử bản nháp, F08 R15), `project.cleanupWorktrees`, `project.deleteRemoteBranches`, `guard.test` (chạy lệnh guard, không ghi event) | F08, F10, F12 |
| query | `providers.status()`, `isolation.status()` | F12, F16 |
| command | `diagnostics.export({targetDir, includeTranscripts?})` → `{path, bytes}` | F12 |
| command | `chat.setAgent({sessionId, provider, model})` | F04 |
| query | `chat.list({query, cursor})`, `project.files({projectId, prefix, limit})` (gợi ý `@`, chỉ trong `readScope`, bỏ file nhạy cảm §7.3) | F04 |
| query | `roles.list({projectId?})`, `agents.resolve({projectId})` | F12 |
| query | `session.tree({filter})` | F01 — cây sidebar, phân trang |
| query | `session.get(id)`, `session.steps(id)`, `session.iterations({sessionId, cursor})`, `session.findings({sessionId, states?, cursor})`, `session.transcript(id, stepRunId, cursor)` (trang mới nhất kèm `live`, xem dưới), `session.diff({id, from?, to?})`, `session.checks({sessionId, stepRunId?, cursor})`, `session.reviews({sessionId, stepRunId?, cursor})` (từng lần chạy bước `review`, F07 §6), `session.events({sessionId, cursor, order})`, `session.memoryUsage({sessionId, stepRunId?, cursor})`, `session.gitConfigFailure({sessionId, stepRunId?})`, `session.prContent({sessionId})` (tiêu đề và nội dung PR để sao chép, F10 R6d; Phase 3) | F03, F07, F10, F15 |
| query | `workflow.list / get / preview` (`list`, `preview` nhận `base?`) | F02, F05 |
| command | `workflow.suggest({projectId, workflowId, request, dialog?})` (Phase 3) | F02 R10 |
| query | `workflow.trustInfo({projectId, id, base? \| forkFrom?})` (nội dung sẽ được tin cậy ở một commit; chỉ gọi khi mở màn tin cậy) | F12 |
| command | `workflow.trust({projectId, id, base? \| forkFrom?, configSha, files})` (`files` = mọi file kèm SHA-256 đã hiện; lệch → `conflict` / `workflow_changed`; chỉ từ UI, INV-10) | F12 |
| query | `audit.list(filter, cursor)`, `usage.report({groupBy, range})` | F13 |
| command | `audit.verify()` (chạy nền, huỷ được), `audit.export({filter, path, includeTranscripts})`, `audit.cancel({jobId})`, `data.cleanup({planId})` (`audit.verify`, `audit.export`, `data.cleanup` chạy nền, trả `jobId`, tiến độ và kết quả qua topic `audit`; `audit.cancel` trả `{cancelled}`) | F12, F13 |
| query | `data.cleanupPreview()` → kế hoạch dọn (số mục, dung lượng theo loại, `planId`) | F12, F13 |
| query | `decisions.list({sessionId?, point?, cursor})`, `decisions.get({id})`, `decisions.status()` | F14 |
| command | `decision.test({state, question})` (tốn token, có xác nhận) | F14 |
| query | `memory.list / get / usage / notes / tryRetrieve / metrics / lint / config` | F15 |
| command | `memory.eval.run` | F15 |
| command | `memory.note.save / drop / restore / toStation`, `memory.lessons.preview / createPr / group`, `memory.personal.save / remove` | F15 |
| command | `project.trust({projectId, configSha, commandsHash})` (tin cậy / tin cậy lại; hai hash phải khớp bản người dùng đã xem trong `project.trustInfo`, lệch → `conflict`) | F12 |
| query | `board.get({projectId})`, `board.card({cardId})`, `board.status()`, `board.plan.get({projectId})`, `board.drafts.get({projectId, source})`, `board.notes({projectId, sprintId})`, `board.note.log({projectId, noteId})` (Phase 3) | F17 |
| command | `board.join / confirmCert / leave / linkProject`, `board.card.save / move / accept / start / release / review`, `board.sprint.open / close`, `board.plan.save / discard / send / resume`, `board.drafts.create`, `board.note.add / save / want`, `board.notes.decide`, `board.pause / resume / stopAll` (Phase 3; chỉ từ UI, INV-10; danh sách và schema chốt ở plan F17) | F17 |
| query | `pr.feedback({sessionId})` → PR, góp ý đã đọc, số người duyệt / yêu cầu sửa, giờ đọc cuối, lỗi, sửa tiếp được không và vì sao, commit cuối, các commit không do app đẩy và file chúng đổi; `pr.fixSummary({sessionId})` → câu trả lời cuối của lần sửa, đã bị cắt bớt chưa, và commit đã đẩy (F10 R16); `pr.pushBlocked({sessionId})` → vì sao không đẩy tiếp được vào PR cũ, hoặc `null` (F10 R8b); `pr.feedbackSummary({projectId})` → số góp ý mới và session đang sửa theo từng PR (Phase 3) | F10, F03, F17 |
| command | `pr.feedback.refresh({sessionId})`, `pr.feedback.start({sessionId, headSha, items: [{id, contentHash}], note?, frameId, newPr?})` → `{session}` (Phase 3; chỉ từ UI, INV-10). `session.resume` nhận thêm `newPr?: true` (F10 R8b) | F10, F03 |
| query | `ping()` → `{pong, apiVersion}` (kiểm kết nối và phiên bản API, 01 §4) | |
| subscribe | `sessions` (thay đổi trạng thái), `session:<id>` (tiến độ + transcript mới + chữ dở), `approvals`, `slots`, `audit` (tiến độ và kết quả job nền của F13), `board` (bảng việc và trạng thái nối trạm, F17, Phase 3), `pr` (`{prUrl, projectId, sessionId}`: PR vừa có bản đọc mới hoặc đổi session đang sửa, F10 R11, Phase 3) | |

Quy tắc: command trả lỗi có `code` thuộc §13; input lạ (key không khai báo) → lỗi `invalid_input` (schema `.strict()`).

`queueReason` của `SessionDetail` / `SessionNode` (topic `sessions`, `session:<id>`): session `queued` → lý do chờ slot / fanout (§14.1); session `running` mà bước đang chờ lượt agent → `provider` (hàng `maxConcurrent`, §5) hoặc `rate_limited` (đang chờ 429, §5), về null khi bước được lượt; session `running` mà bước check đang chờ khoá `exclusive` → `exclusive_check` (§6.1, T-08-17); trạng thái khác → null. Engine đẩy lại session khi lý do đổi (Owner chốt 2026-12-18, T-12-24).

Chữ dở trên `session:<id>` (§5 "Chữ dở", F03 R4c) — ngoại lệ duy nhất của "push là dữ liệu đã commit" (INV-03): không ghi ở đâu. Khối đang viết thì client mở lại session vẫn lấy được bản hiện tại (`live.partial` bên dưới); khối đã đóng, kể cả bị ngắt hay engine dừng giữa chừng, thì tải lại màn là mất.
- `text_partial {stepRunId, turn, block, seq, from, text}`: bản vá của phần đã che và đã ổn định của khối `block` (đánh số từ 0 trong lượt); `seq` đánh số bản vá trong khối, từ 1, liền nhau. UI giữ `[0, from)` của chữ đang hiện rồi nối `text` (`applyPartialTextPatch`) khi `seq` là bản kế tiếp; `seq` đã có → bỏ qua; thiếu bản giữa, hay `from` lớn hơn độ dài đang có → bỏ khối đó, chờ bản đầy đủ (`partialPatchOrder`).
- `text_partial_end {stepRunId, turn, block, reason}`, engine đẩy **trước** mục transcript đã đóng khối (cùng đợt push; mục của event khác tới giữa lúc viết không đóng khối, §5):
  - `final`: provider đã phát bản `text` đầy đủ của khối, hoặc lượt xong (`done`) → UI bỏ chữ dở, mục transcript thay thế; không hiện hai lần.
  - `discarded`: provider bỏ phần đang viết → UI bỏ, không báo.
  - `stopped` (Dừng lượt, huỷ, budget, timeout) / `failed` (lỗi giữa chừng) → engine đẩy nốt phần đã ổn định rồi đóng; UI giữ phần đã hiện, đánh dấu "bị ngắt, không được lưu".

Mở lại session đang chạy (F03 R4d): trang mới nhất của `session.transcript` (không `cursor`) có thêm `live {partial, queuedInput}`, đọc cùng lúc với `items` (cùng một lần xử lý, nên không trùng hay hở với mục đã có trong trang) và lọc theo `stepRunId` như `items`:
- `partial {stepRunId, turn, block, seq, text} | null`: khối đang viết, đúng phần engine đã đẩy (`seq` = số bản vá đã gộp). Không có chữ thô, không có khối đã đóng.
- `queuedInput {stepRunId, text} | null`: tin `input.submit` mà lượt của nó chưa mở (session `queued`, hay `running` nhưng còn chờ lượt provider / hạn mức), chữ đã che như mục `user`. Lượt mở và ghi mục `user` → không trả nữa.
- Đường truyền: engine trả `session.transcript` (cả `live`) đồng bộ, không chờ I/O giữa lúc đọc và lúc gửi. Câu trả lời và push đi chung một đường có thứ tự (một MessagePort engine ⇄ main, stdio NDJSON khi headless): push đã gửi trước lúc đọc tới trước câu trả lời, push đang gộp lúc đọc tới sau. Từ main tới renderer, câu trả lời (`invoke`) và push (kênh push) là hai loại IPC của Electron; client không dựa vào thứ tự giữa hai loại đó mà dùng `seq` như dưới.
- Thứ tự: client subscribe `session:<id>` **trước**, rồi gọi query. Bản vá đẩy trước lúc đọc có thể tới sau câu trả lời (push gộp theo nhịp, câu trả lời thì không): `seq` ≤ `partial.seq` → bỏ. Bản vá tới trước câu trả lời → `partial` thay chữ đang có khi `seq` của nó lớn hơn. Đóng khối (`text_partial_end`) của khối không có trên màn → bỏ qua.
- Khối đã đóng không mở lại: client nhớ khối xa nhất đã nhận `text_partial_end` (kể cả khối chưa có trên màn), `partial` hay bản vá của khối đó hoặc khối trước nó tới sau → bỏ. Engine mở lại (`generation` tăng) → quên, vì lượt chạy tiếp đánh số khối từ đầu.

Mất kết nối engine (01 §2 ý 2, F16 R29; app desktop): engine thoát hoặc lỗi giữa chừng thì:
- push sau đó không tới; lời gọi đang chờ và lời gọi mới bị từ chối `internal` + `reason: engine_unavailable` (§13), không phải lỗi của lệnh;
- client biết qua bridge `window.aidev.engine` (01 §4), không qua topic. Khối chữ dở đang mở → bị ngắt như `stopped` / `failed` (F03 R4c);
- engine mới (`generation` tăng): main đăng ký lại các topic client đang nghe trước khi báo `ready`, client giữ nguyên listener; rồi client đọc lại trang đầu / query như lúc mở màn. `recover()` của engine mới đã chuyển session `running` cũ thành `failed: interrupted`; `live` của trang mới nhất rỗng (engine mới không có khối đang viết hay lượt chưa mở). Session `queued` còn tin chưa chạy thì `queuedInput` vẫn có.

Trường tuỳ chọn của `SessionDetail` (`session.get`, topic `sessions`, `session:<id>`, kết quả các command session). Vắng = engine chưa biết, UI ẩn phần đó:
- `pausePending?: boolean`: `session.pause` đã nhận, session còn `running` và chờ hết bước đang chạy (F03 R1). Chỉ engine đang chạy session biết; session chạy ở executor khác → `false`. Session rời `running` (`paused`, huỷ, trạng thái cuối) → `false`. Lệnh pause chỉ đánh dấu thì engine tự đẩy `SessionDetail` mới lên topic, vì không có event đổi state nào.
- `pendingApprovalId?: Id | null`: approval `pending` mà session `waiting(approval | input)` đang chờ (F03 R3), đọc bằng `approval.get`. `null` khi session không chờ người, hoặc approval đã có quyết định mà session chưa chạy lại. Vắng khi engine không nối `ReviewPort` (F09). Có `approval_decided` → engine đẩy lại `SessionDetail`.

## 12. Cấu hình

| Tầng | Nơi | Ví dụ |
|---|---|---|
| App | bảng `settings` | agent mặc định theo role, vai trò tuỳ chỉnh, trần budget, maxParallel, `providers.<id>.maxConcurrent`, ngôn ngữ, decision provider (profile, model ghim, timeout), trạm tin (F17: địa chỉ, dấu nhận dạng chứng chỉ, mức nhận việc, giờ chạy, số việc cùng lúc, trần token trong ngày; khoá của máy không nằm ở đây) |
| Project | `projects.settings_json` (UI) + `.aidev/*.yaml` (repo, đọc từ commit cấu hình — §3.9) | checks, policy bổ sung, workflow của project, vai trò tuỳ chỉnh (`.aidev/roles.yaml`), env cho phép, `decisions: on\|off`, `decisions.shadow` (chỉ UI, không đọc từ repo), cấu hình memory `.aidev/memory.yaml` (repo), bật / tắt và ghi đè ở UI (khoá `memory` của `projects.settings_json`): mức `lean\|standard\|deep`, chiến lược `active` / `shadow`, consolidator, holdout (F15 R14, F12 R3b); kho memory `.aidev/memory/` (repo, F15); ràng buộc nhóm `.aidev/project.yaml` (§12.1); `sparse`, `shared_cache`; branch base mặc định; project tương ứng trên trạm tin (F17 R3, chỉ UI) |
| Workflow | YAML | params, budget, bước |
| Session | params lúc tạo | giá trị tham số |

### 12.1 Ràng buộc nhóm (`.aidev/project.yaml`)
```yaml
schema: aidev/project@1
requires: ">=2.1"                 # phiên bản aidev tối thiểu (§3.9b)
restrict:                         # chỉ SIẾT, không nới được gì
  decisions: deny                 # dev không bật được Jev cho project này
  providers: [claude]             # chỉ các provider này được resolve (§7.2)
  min_read_scope: worktree        # dev không đặt được readScope rộng hơn
  allow_unscoped_providers: false # khoá cờ allowUnscopedProviders
  memory_proposals: deny          # không tạo ghi nhớ tạm (F15 R36); vẫn đọc memory
pr:                               # Phase 3, F10 R6b–R6e: cách tạo PR, KHÔNG phải ràng buộc
  host: gitlab                    # auto (mặc định) | github | gitlab | bitbucket | other
  # new_url: "{web}/pulls/new?from={branch}&to={base}"   # chỉ với host: other
  create: ["glab", "mr", "create", "--source-branch={branch}", "--target-branch={base}", "--title={title}", "--description-file={body_file}", "--push=false", "--yes"]   # argv, không qua shell
  env: [GITLAB_TOKEN]             # tên biến môi trường truyền cho lệnh trên; không bao giờ ghi giá trị
```
- `requires` và `restrict` là loại ràng buộc: áp hợp của bản nhóm và bản ở commit cấu hình (§3.9); dev không gỡ được trên máy mình.
- Cài đặt app/project mâu thuẫn với ràng buộc → điều khiển tương ứng ở Settings bị khoá, nhãn "nhóm quy định" (F12 R2c). `resolveAgent` loại mục ngoài `providers` với lý do `team_restricted`.
- Bản nhóm đọc theo §3.9, kể cả bản dự phòng khi `origin/<baseBranch>` vắng (`origin/<base đã fetch>`, `origin/HEAD`): đổi base sang branch chỉ có ở local, dù trong cùng lệnh hay tách lệnh, không gỡ được ràng buộc (AC-12-26).
- Khối `pr` là loại chức năng (§3.9): lấy nguyên khối ở commit cấu hình của session, không hợp với bản nhóm. `pr.create` là lệnh chạy trên máy dev nên phải được tin cậy (INV-21); tên biến ở `pr.env` được tin cậy cùng lệnh (F10 R6e). Bản app chưa biết `pr.env` cũng báo file sai, nên nhóm dùng khoá này thì nâng `requires`. `new_url` mà `host` khác `other`, hoặc đối số của `create` sai định dạng chỗ thế (F10 R6e) → sai schema.
- Schema `aidev/project@1` là `.strict()`, nên bản app chưa biết khối `pr` báo file sai và không tạo được session (§3.9b). Nhóm thêm khối `pr` thì đặt `requires` từ phiên bản app đầu tiên có khối này.
- Không có file → không có ràng buộc thêm.

Thay đổi cấu hình **không** ảnh hưởng session đang chạy (snapshot). Cấu hình project trong repo chưa commit → cảnh báo khi tạo session.

## 13. Mã lỗi và lý do kết thúc

`stateReason` của session `failed`: `step_failed`, `policy_violation`, `budget_exceeded`, `approval_rejected`, `approval_expired`, `agent_auth`, `agent_quota`, `agent_model_unavailable`, `workspace_error`, `config_error`, `interrupted`, `internal_error`.
`reason` của step run (ngoài danh sách trên, ví dụ): `template_error`, `review_invalid`, `stuck`, `env_error`, `decision_uncertain`, `max_turns`, `output_limit`, `output_invalid`.
Mã lỗi API: `invalid_input`, `not_found`, `conflict` (trạng thái không cho phép; `reason: workflow_changed` — workflow ở base đã chốt khác bản người dùng đã xem trước hoặc không còn, kiểm ngay sau khi chốt base và trước `trust_required`; cũng dùng cho `workflow.trust` khi file đã đổi so với bản đã hiện), `validation_failed` (workflow; khi cổng tạo session chặn thì kèm `reason`: `git_too_old` — git trên máy cũ hơn bản thấp nhất, kiểm trước mọi lý do khác (F10 R25, Phase 5), `base_unavailable` — không chốt được commit base (project chưa có branch base, branch không có, chưa từng fetch được), `namespace_missing`, `namespace_taken` — không xác định được namespace `<user>`, `lfs_missing` — base dùng LFS mà máy thiếu `git lfs` (ba lý do tiền kiểm workspace, F10 R1), `requires_unmet` — thiếu yêu cầu của project hoặc file ràng buộc có major lạ 02 §3.9b, `constraints_invalid` — file ràng buộc nhóm (`project` / `policy` / `guards`) sai schema, kèm `problems` (major lạ là `requires_unmet`), `project_required` — workflow `workspace: worktree` mà không có project, `identity_missing` — thiếu danh tính git cho workflow có bước ghi file, F10 R4; thứ tự kiểm: `base_unavailable` → `namespace_missing` → `lfs_missing` → `trust_required` → `requires_unmet` → `constraints_invalid` → `project_required` → `identity_missing`, F02 R5, R7; `team_rules_unreadable` — có bước dùng `CLAUDE.md` hoặc skill của repo mà không đọc được ở branch base, F06 R2b, F07 R1d, kiểm sau cùng; ba lý do workspace đứng trước tin cậy vì chưa chốt được base thì chưa đọc được cấu hình ở commit cấu hình §3.9), `trust_required` (project cần tin cậy lại trước khi tạo session, kèm `{projectId, added, changed, removed}` — F12 R2b; hoặc workflow của project chưa tin cậy đúng nội dung, kèm thêm `workflow: {id, configSha, files: [{kind, path, reason: new | changed | unreadable}]}` — F12 R2d), `audit_unavailable` (engine không ghi được event audit nên từ chối lệnh ghi, kèm `{reason: 'no_safe_storage' | 'active_key_lost'}` — F13 R4b), `unsupported`, `internal` (`reason: engine_unavailable` — không có engine nhận lời gọi: engine đã thoát, đang chạy lại, hoặc kết nối đóng khi lời gọi còn chờ; §11 "Mất kết nối engine").

Lệnh `pr.feedback.*` (F10 R14, Phase 3) dùng lại các mã trên, kèm `reason`: `conflict` với `feedback_changed`, `stopped_all` (bấm "Dừng hết" trong lúc đang giao, F17 R17), `fix_running` (mã session đang sửa đọc từ `pr.feedback`), `pr_not_open`, `pr_not_own_branch`, `pr_history_rewritten`, `pr_config_changed` (commit của người khác chạm `.aidev/`), `pr_commit_missing`, `pr_unreadable`, `card_in_review` (phải dùng "Cần sửa" trên thẻ). Bước `git.pr` đẩy tiếp vào PR cũ mà không đủ điều kiện → `workspace_error` với `pr_not_open` / `pr_head_moved` / `pr_unreadable`, session chạy tiếp được.

Lệnh `board.*` (F17, Phase 3) dùng lại các mã trên, kèm `reason`: `conflict` với `card_claimed` (máy khác đang giữ thẻ), `card_changed` (số bản cũ), `claim_expired` (mã giữ hết hiệu lực), `transition_not_allowed` (trái bảng F17 R9, gồm người phụ trách tự xác nhận xong), `station_offline`, `plan_changed` (kế hoạch đã đổi sau lần màn hình đọc), `plan_not_ready` (còn thẻ chưa đi được), `plan_sending` (đang đưa đi), `draft_same_title` (bảng đã có thẻ cùng tiêu đề, phải hỏi người dùng), `drafts_sending` (đang tạo thẻ từ chính danh sách nháp này); `unsupported` với `station_version` (app và trạm lệch phiên bản kết nối).

Lệnh soạn workflow (F05, Phase 3) dùng lại các mã trên, kèm `reason`: `conflict` với `workflow_changed` (bản trên đĩa khác bản đã mở), `workflow_exists` (tạo mới mà `id` đã có, hay file prompt đã có với nội dung khác), `export_file_exists`, `prompt_in_use` (sửa file prompt mà workflow khác đang dùng); `validation_failed` với `workflow_invalid`, `prompts_mismatch` (thiếu hay thừa file prompt so với workflow; `details` nêu tên file). Nhập kit: `conflict` với `kit_changed` (thư mục kit khác lúc kiểm), `unsupported` với `kit_unreadable` (không đọc được thư mục).

Lỗi lúc chạy `untrusted_command` (không phải mã lỗi API): lệnh `.aidev/` (check `run` / `setup`, guard `run`) sắp chạy mà chưa có trong tập đã tin cậy của snapshot session (INV-21, §6.3, §7.3). Mang diff cùng dạng với `trust_required` (chỉ `added` / `changed`); bước gặp lỗi → `failed: config_error`, diff ở `step_runs.output_json` khoá `untrustedCommand`. `trust_required` chỉ chặn ở cổng tạo session; tin cậy lại giữa chừng không đổi session đang chạy (INV-04). Ngoại lệ: lệnh tạo PR `pr.create` chưa tin cậy thì không chạy và bước `git.pr` vẫn `passed` với link tạo PR (`fallbackReason: untrusted_command`, F10 R6e), vì branch đã ở trên remote.

Agent đổi cấu hình git dùng chung trong lúc chạy (F10 R2b): sau mỗi lượt agent của session có worktree, engine so khoá cấu hình git nguy hiểm với ảnh chụp ngay trước lượt (lưu ở `sessions.workspace_json.gitConfig`), khôi phục config repo khi được. Có thay đổi → bước `failed: workspace_error` (lý do `git_config_changed`), session `failed` resumable, kết quả so (`GitConfigEnforceResult` của contracts) ở `step_runs.output_json` khoá `gitConfig`; không chụp / so được (vd file cấu hình có hơn 512 khoá nguy hiểm) → không chạy lượt agent, `failed: workspace_error` (lý do `git_config_unchecked`), không cắt bớt ảnh chụp. Lệnh check của mọi project cũng vậy, nhưng chỉ khi địa chỉ của `origin` đổi.

## 14. Scheduler và ngân sách

### 14.1 Scheduler
- `maxParallel` (mặc định 2, tối đa 8) session `running` cùng lúc; `maxPerProject` (mặc định 2) cho session có worktree.
- Chỉ session `running` giữ slot (`INV-05`). `waiting`, `paused`, `queued` không giữ.
- Chọn session kế tiếp — **chia lượt theo cây session** (session gốc + con cháu của nó):
  - xoay vòng giữa các cây đang có session đủ điều kiện (project còn slot, fanout chưa chạm `max_parallel`);
  - trong một cây: FIFO theo `seq`.

  Nhờ vậy một `fanout` 50 con không chặn session gốc khác tạo sau nó; chat và session một bước vẫn được chạy xen.
- `fanout.max_parallel` ≤ `maxParallel`. Độ sâu `fanout` tối đa **1** ở v1: workflow được gọi trong `fanout.workflow` không được chứa bước `fanout` (validate §3.8), và kernel từ chối `spawnChildren` từ session đã có cha.
- **Fetch**: chỉ branch base, các session cùng repo + cùng branch bắt đầu trong 60 s dùng chung một lần fetch, timeout 120 s (F10 R1c). Fetch giữ khoá repo nên phải ngắn: không fetch tag, không fetch branch khác.
- **Khoá repo**: mọi lệnh git của engine **ghi** vào phần dùng chung của một repo (`.git` chung của các worktree: refs, config, kho object, danh sách worktree) — gồm `worktree add/remove/prune`, tạo/xoá branch, `commit`, `fetch`, `push`, `merge-tree` — đi qua một mutex theo repo trong engine (INV-19). Lệnh chỉ đọc không cần khoá.
  - Mọi lệnh git của engine chạy với `-c gc.auto=0 -c maintenance.auto=false`; process agent và check nhận cấu hình tương đương qua `GIT_CONFIG_COUNT/KEY/VALUE`, để git không tự dọn kho giữa lúc session khác đang ghi.
  - Gặp file `.lock` do process ngoài app giữ (IDE, git của người dùng) → thử lại 3 lần (1 s, 2 s, 4 s) rồi `failed: workspace_error` (resumable). **Không bao giờ** tự xoá file `.lock`.
  - Chờ khoá quá 60 s → ghi event `repo_lock_wait` và tiếp tục chờ; huỷ session thì bỏ chờ.
- Lease: `INSERT INTO leases` thành công mới được chạy (`INV-02`); kết thúc / crash → xoá lease (crash: `recover()` xoá).

### 14.2 Ngân sách
- Mỗi session có `budget = {tokens, turns, minutes}`; mặc định app, workflow có thể đặt thấp hơn hoặc bằng trần app.
  - Giá trị mặc định (token tính theo quy tắc dưới): **chat** 300 000 token, 40 lượt, không giới hạn phút; **trần app** 2 000 000 token, 200 lượt, 240 phút — áp cho **từng session**; **trần cây** (cha `fanout` + mọi con) 20 000 000 token, 2 000 lượt. Mặc định của workflow đặt khi làm Phase 2.
  - Trần của từng session sửa được trong Settings (F12 R9) nhưng không vượt **trần cứng**: 10 000 000 token và 240 phút. 2 000 000 token là giá trị mặc định, nâng được tới trần cứng; phút luôn có giới hạn và không nâng quá 240.
  - Phase 1 dùng các giá trị này cố định (khoá trong `settings`, chưa có UI sửa — F12 R9 từ Phase 2).
- **Token tính budget** = `input − 0,9 × cacheRead + output`, tức phần input không cache + cache ghi + output + 10 % cache đọc (`input` đã gồm cả cache, §5; cache đọc được gửi lại mỗi vòng gọi model nhưng giá chỉ khoảng 1/10). `agent_turns` vẫn lưu riêng từng loại (F06 R4); UI hiện riêng từng loại.
- Kernel kiểm tra trước mỗi lượt agent và sau mỗi event `usage`; vượt → abort lượt, session `failed: budget_exceeded` (resumable với budget mới do **người** đặt).
- `fanout` *(F11 R7)*: budget của cha là **budget cây** — token và lượt bằng tổng của cha + mọi con; mặc định = budget của cha + số con × budget của workflow con, không vượt trần cây. Phút không cộng dồn (mỗi session giới hạn phút riêng). Chạm budget cây → huỷ con đang chạy, cha `failed: budget_exceeded` (`INV-09`).
- `review` có `parallel: true` *(F07 R5)*: các reviewer dùng chung budget của session. Mỗi lượt được kiểm riêng nên lúc chạm budget, mỗi reviewer đang chạy vượt tối đa một lượt (`INV-09`); không reviewer nào bắt đầu lượt mới.
- Quyết định (Jev) có ngân sách **riêng**: `budget.decisions = {calls, memoryCalls}` (mặc định 50 và 10/session; lần gọi của nhóm điểm `memory.*` tính vào cả hai); token Jev ghi vào `usage.decision`, không cộng vào token agent. Hết → các quyết định sau đi theo `on_uncertain` (F14 R19), session không fail vì lý do này.
- Memory không có ngân sách riêng: bước ghi nhớ (F15 R34) tính vào budget session như mọi bước agent; `usage.memory` (F15 R47) chỉ tách phần memory để báo cáo.

## 15. Bất biến (mỗi INV có ít nhất một test tên chứa ID)

| ID | Bất biến |
|---|---|
| INV-01 | Mọi thay đổi `sessions.state` đi qua `assertTransition` theo bảng §2.2 |
| INV-02 | Tại mọi thời điểm, mỗi session có tối đa một executor (lease) |
| INV-03 | Thay đổi trạng thái và event miền tương ứng nằm trong cùng một transaction; UI chỉ nhận event đã commit (ngoại lệ: chữ dở chỉ để hiển thị, không ghi ở đâu, §11) |
| INV-04 | Session chạy theo snapshot; workflow/policy/agent không đổi trong lúc chạy |
| INV-05 | Chỉ session `running` giữ slot thực thi |
| INV-06 | Commit được push đúng bằng `checkedSha` của check/policy cuối cùng đã pass |
| INV-07 | Check chạy trên cây sạch của commit (không có file chưa commit) |
| INV-08 | Không có PR nào được tạo khi bước `policy` chưa pass hoặc chưa được người override |
| INV-09 | Tổng usage của session (gồm con) không vượt budget quá một lượt agent (với cây `fanout`: quá một lần gọi model của mỗi con đang chạy; với bước `review` chạy nhiều reviewer cùng lúc: quá một lượt agent của mỗi reviewer đang chạy) |
| INV-10 | Approval, override, bỏ qua finding, thay đổi cấu hình, đăng nhận xét lên PR (F10 R21) chỉ đến từ command của UI (IPC); không có đường nào từ process agent |
| INV-11 | Không truy vấn nào đọc quá 500 bản ghi mỗi lần |
| INV-12 | Mọi text từ agent/check ghi ra đĩa đã qua bộ che secret |
| INV-13 | Với provider chặn được từng tool: không lần gọi Read/Glob/Grep/Write/Edit nào được thực thi trên đường dẫn thuộc danh sách nhạy cảm, hoặc ngoài worktree + `readAllow` khi `readScope: worktree` — **kể cả file được đọc gián tiếp khi Grep/Glob duyệt một thư mục**. Phần đọc gián tiếp chỉ kiểm được bằng test chạy provider thật (`AIDEV_REAL=1`); nâng phiên bản SDK phải chạy lại bộ test này |
| INV-14 | Guard hook lỗi, timeout hoặc trả sai định dạng → deny (fail-closed) |
| INV-15 | Quyết định của decision provider **không bao giờ** là quyền: không tạo/quyết approval, override policy, tăng budget, đổi cấu hình, phạm vi đọc hay guard; nhãn kết quả luôn thuộc tập phương án đã khai báo (hoặc nhãn dự phòng) |
| INV-16 | Mọi quyết định (kể cả `human`, `default`, `memo`, lỗi) có một bản ghi `decisions` + event, ghi cùng transaction với kết quả bước nó dẫn tới. Lần hỏi không có session (chỉ `workflow.route`, F14 R12) ghi trong transaction riêng trước khi trả kết quả |
| INV-17 | Project `decisions: off` → không có byte nào của project được gửi tới decision provider; state gửi đi luôn đã qua bộ che secret |
| INV-18 | Bộ đếm vòng lặp (`loop_counters`), trạng thái finding và `step_run_feedback` được ghi cùng transaction với kết quả bước gây ra chúng; resume / crash không reset bộ đếm; finding đang `dismissed` không được đưa vào feedback; chỉ người mở lại (`finding.reopen`) mới đưa nó về `reopened` |
| INV-19 | Không có hai lệnh git của engine cùng ghi vào phần dùng chung của một repo tại cùng một thời điểm; engine không bao giờ xoá file `.lock` của git |
| INV-20 | Kho memory nhóm chỉ thay đổi qua commit memory do engine tạo, khớp đúng nội dung người đã duyệt; process agent không ghi được memory nhóm và không chọn được bài học. Ghi nhớ tạm không vào prompt của agent nào, trừ lượt "Nhờ AI gom nhóm" do người dùng bấm (F15 R41). Nội dung memory đưa vào prompt chỉ lấy từ mục ở commit cấu hình của session (§3.9; bằng commit base, trừ khi bắt đầu từ một PR) (hoặc memory cá nhân) và luôn nằm trong khung dữ liệu |
| INV-21 | Không lệnh nào khai báo trong `.aidev/` (check `run` / `setup`, guard `run`, lệnh tạo PR `pr.create`) được chạy khi đúng nội dung lệnh đó chưa được dev tin cậy trên máy này; lệnh đổi (do commit của bất kỳ ai) → phải tin cậy lại trước khi chạy (ngoại lệ duy nhất, ADR-020: chạy thử bản nháp `checks.yaml` mà dev vừa xác nhận đủ từng lệnh, cho đúng một lần chạy, F08 R15); không session nào được tạo từ workflow hay `prompt_file` của project, hay từ workflow của project có prompt gọi trực tiếp một file lệnh trong `.claude/commands`, hay từ workflow bất kỳ dùng vai trò có file hướng dẫn của project (F12 R6d), khi đúng nội dung các file đó chưa được dev tin cậy trên máy này |
| INV-22 | Không session nào được tạo từ một thẻ trên trạm tin khi người phụ trách chưa nhận đúng nội dung thẻ đó (yêu cầu, điều kiện xong, workflow, cỡ) trên chính máy này; việc nhận chỉ đến từ command của UI (F17, Phase 3). Session review một PR (F17 R21b) không làm thẻ nên không thuộc luật này; người bấm xem đúng chữ sẽ gửi trước khi tạo |
| INV-23 | Dữ liệu app gửi tới trạm tin chỉ gồm các trường khai báo ở F17 §6, và mọi chữ đã qua bộ che secret; chưa nối trạm thì không có byte nào được gửi (F17, Phase 3) |
| INV-24 | Tại mọi thời điểm, mỗi thẻ có tối đa một máy đang giữ; kết quả gửi bằng mã giữ cũ không đổi được trạng thái thẻ (F17, Phase 3) |

## 16. Yêu cầu phi chức năng

| Mã | Yêu cầu |
|---|---|
| NFR-01 | Mở màn hình session có 10 000 event: < 500 ms tới khi hiển thị nội dung đầu |
| NFR-02 | Sidebar 1 000 session: cuộn mượt, lọc < 100 ms |
| NFR-03 | UI nhận cập nhật gộp tối đa 10 lần/giây; một kết nối subscribe cho cả app |
| NFR-04 | Engine bận không làm UI đơ (engine là process riêng) |
| NFR-05 | Stop: session dừng hẳn (kể cả cây tiến trình) trong ≤ 10 s |
| NFR-06 | Crash engine / tắt máy: khởi động lại không mất session đã kết thúc; session đang chạy thành `interrupted` |
| NFR-07 | v1: Windows 10 (22H2) và Windows 11, x64. Yêu cầu sẵn có: Git for Windows (git + Git Bash cho tool Bash của Claude Code). **Ubuntu 24.04 và 26.04, x64, bản desktop** (ADR-049, Phase 5 làm trước): cài bằng `.deb`; cần git và một kho khoá của hệ điều hành đang chạy, bản desktop có sẵn. Git thấp nhất là một con số chung cho Windows và Ubuntu, từ 2.38 tới 2.43, chốt ở T-10-78 (F10 R25). Ubuntu 22.04, hệ Linux khác, Linux ARM và macOS ngoài phạm vi v1. Riêng trạm tin (F17, Phase 3) PHẢI chạy được trên Windows x64 và Linux x64 |
| NFR-08 | Đường dẫn: hỗ trợ khoảng trắng, Unicode, tên 8.3 (Windows), phân biệt hoa thường (Linux), symlink cần quyền được kiểm tra trước |
| NFR-09 | Accessibility: điều khiển hoàn toàn bằng bàn phím; tương phản WCAG AA |
| NFR-10 | i18n: không có chuỗi cứng trong component; **tiếng Việt + tiếng Nhật** ở bản đầu (khóa chuỗi tiếng Anh làm mã nguồn); ngày giờ, số theo locale; chữ của mỗi ngôn ngữ có trần dung lượng riêng trong bản build, thêm ngôn ngữ thì khai trần trong cùng PR (01 §3.2, ADR-048) |
| NFR-11 | Quyết định: timeout cứng 15 s/lần (gồm thử lại); UI hiển thị độ trễ từng quyết định; quyết định không giữ slot lâu hơn bước chứa nó |

## 17. Chiến lược test

| Tầng | Công cụ | Nội dung |
|---|---|---|
| Unit | Vitest | Hàm thuần trong `contracts`, `kernel` (state machine, template, validate, resolve) |
| Contract | Vitest | Mỗi step type / agent provider / workspace chạy bộ test contract chung |
| Adapter | Vitest + fixture record/replay | Transcript SDK thật (ghi một lần bằng `aidev-cli record`), phát lại không cần mạng |
| Kịch bản engine | Vitest + `provider-fake` + git thật trong thư mục tạm | Mọi nhánh workflow, mọi INV, crash/recover |
| E2E | Playwright `_electron` | Luồng chính mỗi feature, chạy trên bản đóng gói dạng thư mục (`--dir`) bật lại fuse inspect (Playwright cần), Windows và Ubuntu (03 §5.1); bản phát hành thật (đủ fuse) có smoke test riêng: khởi động, đọc log *(ADR-008)* |
| Thực tế | `aidev-cli smoke --real` | Người dùng tự chạy với tài khoản thật; không chạy trong CI |
| Quyết định | `decision-testkit` + `decision-fake` (xác suất theo kịch bản) + fixture HTTP ghi lại từ Jev thật | Contract provider (map lỗi 401/413/422/429/529, timeout), `resolveDecision` (biên ngưỡng), memo, INV-15..17 |
| Eval quyết định | `aidev-cli decide eval` + dataset có nhãn trong repo (`evals/decisions/<point>.jsonl`) | Độ chính xác / coverage theo ngưỡng; chạy tay khi đổi ngưỡng hoặc bản model, báo cáo đính kèm PR (không chạy trong CI vì tốn token) |
| Song song | Vitest + git thật trong thư mục tạm + `provider-fake` (độ trễ, 429 theo kịch bản) | N session cùng bắt đầu / commit / push trên một repo (INV-19), check `exclusive`, `maxConcurrent` provider, chia lượt theo cây, `fanout` lồng bị từ chối; chạy lặp 20 lần để bắt lỗi thứ tự |
| Nhiều dev | Vitest + 2 thư mục `AIDEV_HOME` + một bare repo làm remote | Trùng `seq` giữa hai bản app, namespace branch, base `origin/<base>`, ràng buộc nhóm không gỡ được từ branch, tin cậy lại khi lệnh đổi (INV-21), `requires` / major schema lạ, `aidev-cli verify` trên PR mẫu |
| Memory | Vitest + git thật + kho memory mẫu 1 000 mục (VI/JA/EN) + dataset eval mẫu | Chọn mục theo từng chiến lược (điểm, vùng, cấp, trần % context), shadow không đổi prompt, cache theo phiên bản nguồn, lint, ngoại lệ policy (INV-20), khung dữ liệu chống đóng sớm, eval, đo hiệu năng AC-15-26 |

Quy tắc: test không phụ thuộc đường dẫn tuyệt đối, tên máy, múi giờ; test cần symlink tự kiểm tra quyền và `skip` có lý do; snapshot test không được chứa hash/đường dẫn phụ thuộc môi trường.
