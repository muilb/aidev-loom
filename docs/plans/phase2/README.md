# Kế hoạch Phase 2 — Vòng lõi (điều phối)

> Trạng thái: **APPROVED** — Owner (Lê Bá Mùi) duyệt cả bản ngày 2026-12-15 (chat Claude Duet), sau khi trả lời đủ 9 câu
> ở §9 cùng ngày; bản nháp ghi ngày 2026-12-14. Tài liệu **điều phối** của phiên
> điều phối (luồng, làn, phần dùng chung), cùng khuôn với [kế hoạch Phase 1](../phase1/README.md). `plan.md` /
> `tasks.md`, phạm vi AC theo phase và ADR-013 nằm trong `docs/v2` / `docs/adr` (chỉ phiên spec sửa); bản này không đặt mã task `T-xx-yy`.
>
> **Sửa đổi 2026-12-15** (Owner yêu cầu trong chat Claude Duet, sau khi duyệt): thêm [§10](#10-hai-môi-trường-claude-duet-và-máy-local) — Phase 2 làm
> bằng hai agent ở hai môi trường (Claude Duet và máy local của Owner); thêm cột **Môi trường** cho `tasks.md` Phase 2 (G3).
> Sửa đổi có hiệu lực khi Owner merge PR #144 (duyệt trong PR, 03 §3); trước đó bản APPROVED không có §10.
>
> **Sửa đổi 2026-12-15 (2)** (theo ADR-013, Owner duyệt ADR 2026-12-15 trong chat Claude Duet): §2 (G1, G2, số LOC), §5 dùng tên package đã chốt
> (lõi `@aidev/kernel` + `@aidev/service-*`), §6 cập nhật thư mục của N-a và các luồng sửa package dịch vụ. Sửa đổi có hiệu
> lực khi Owner merge PR #146 (cùng PR tách `kernel`).
>
> **Sửa đổi 2026-12-15 (3)** (theo ADR-014, Owner duyệt ADR 2026-12-15 trong chat Claude Duet: trần lõi 6 000 cố định, thêm 4
> package dịch vụ `service-decisions`, `service-audit`, `service-review`, `service-config`): §2 (số LOC), §5 (dòng trần lõi, bảng
> package), §6 (Decider / approval / finding / tin cậy / F13 không còn trọn trong lõi hoặc `service-project`; hàng N-b thêm khung
> 4 package, T-06-44; thư mục luồng A, C, D khớp bảng task của PR #148: nền approval F09 ở luồng C), §7. Sửa đổi có hiệu lực khi Owner merge PR #152.
>
> **Sửa đổi 2026-12-16** (Owner yêu cầu trong chat Claude Duet): §1 ghi P1-2 xong (Owner chấp nhận demo 2026-12-15);
> §10.1, §10.2, §10.3 bỏ việc `local` tải và commit ảnh chuẩn E2E, vì Owner chốt 2026-12-15 thread Duet của chính task đổi
> màn tự sinh, xem và commit ảnh chuẩn vào cùng PR (F01 plan §9). Sửa đổi có hiệu lực khi Owner merge PR #155.
>
> **Sửa đổi 2026-12-16 (2)** (Owner yêu cầu trong chat với agent local): §1 ghi P1-3 xong và M-P1 đạt; §2 ghi G2, G3, G4
> đạt (Owner chốt phạm vi Phase 2 ở buổi review phase ngày 2026-12-16, kết quả ở
> [phase-review](../phase1/phase-review.md)). Sửa đổi có hiệu lực khi Owner merge PR #156.
>
> **Sửa đổi 2026-12-16 (3)** (Owner duyệt phương án nhánh tích hợp trong chat Claude Duet, "Duyệt theo đề xuất"): §6, §7,
> §10.4 — sóng 2a, 2b làm trên nhánh sóng `int/p2-2a`, `int/p2-2b`, PR gom vào `main` (03 §5.1, §11.7). Sửa đổi có hiệu lực
> khi Owner merge PR này.

Số liệu đọc từ `main` @ `99e1a07` (sau PR #130), 2026-12-14; riêng số dòng của lõi và package dịch vụ ở §2, §5 đo trên nhánh tách
`kernel` (PR #151), 2026-12-15.

## 1. Việc còn lại để thoát Phase 1

Mọi task trong `docs/v2/features/*/tasks.md` đã merge; E2E tiêu chí thoát chạy trong CI (T-16-14), `trace-check --phase 1`
strict (T-16-15). Còn ba việc ở làn 2 của kế hoạch Phase 1:

| # | Việc | Ai làm | Ghi chú |
|---|---|---|---|
| P1-1 | Người dùng tiếng Nhật duyệt `docs/glossary.md` (F12 §8) | Owner tự duyệt (Q1) | **Xong 2026-12-15**: `docs/glossary.md` ghi `approved`; sai sót sửa sau |
| P1-2 | Demo trên Windows với Claude thật | Owner, trên máy Windows (Q2), cùng agent local (§10) | **Xong 2026-12-15**: Owner chấp nhận đạt cả 4 tiêu chí thoát theo [checklist demo](../phase1/demo-checklist.md); kết quả ở [trial-findings](../phase1/trial-findings.md#demo-p1-2-ngày-2026-12-15-đạt) (PR #153). Ghi nhận B4 sửa ở T-01-11 (F01), B5 chấp nhận cho Phase 1 |
| P1-3 | Buổi review phase (README §6.3, 03 §6) | Owner | **Xong 2026-12-16**: Owner xem chỉ số sức khỏe và chốt danh sách feature Phase 2 (đóng băng phạm vi); kết quả ở [phase-review](../phase1/phase-review.md) |

**M-P1 (thoát Phase 1)** = P1-1, P1-2, P1-3 xong. **Đạt 2026-12-16** (P1-1, P1-2 xong 2026-12-15; P1-3 xong 2026-12-16). Hai việc UI còn lại của B1 trong trial-findings (menu Đổi tên / Lưu trữ ở
danh sách Chats, dòng mờ dưới thư mục project trống) theo dõi riêng, không phải tiêu chí thoát.

## 2. Cổng trước khi viết code Phase 2

| # | Cổng | Ai làm | Nguồn |
|---|---|---|---|
| G1 | ADR-013 tách `kernel` thành lõi `@aidev/kernel` + package dịch vụ `@aidev/service-*` (`settings`, `project`, `agents`, `workflow-catalog`, `diagnostics`, `views`, sau này `memory`), trần LOC lõi 4 000 và từng package. **Đạt:** accepted 2026-12-15 (PR #143); ADR-014 thay trần lõi bằng 6 000 cố định và thêm 4 package dịch vụ | Phiên spec soạn, Owner duyệt | ADR-012 §Quyết định 2, README §5, 01 §3.2 |
| G2 | PR thực hiện việc tách merge (task đầu tiên của Phase 2): PR #151, merge cùng PR tài liệu #146 | Luồng N-a (§6) | ADR-012, ADR-013 §Các bước chuyển |
| G3 | `plan.md` + `tasks.md` Phase 2: tạo mới cho F05, F08, F09, F10, F13, F14, F15; thêm phần Phase 2 cho F01, F02, F03, F04, F06, F12, F16; dòng "Theo phase" cho F05 và chia lại AC "Phase 2–3" của F12 (Q5); mỗi task ghi cột **Môi trường** (§10.2) | Phiên spec soạn, Owner duyệt plan chạm kernel / contracts hoặc package dịch vụ mức 2 | 03 §3 bước 3–4 |
| G4 | Phạm vi Phase 2 chốt ở buổi review phase (P1-3): một phase chạy theo sóng (Q3); ngoại lệ WIP như Phase 1, các feature Phase 2 tính một mục WIP, ghi change request 1/3 của Phase 2 (Q4). **Đạt:** Owner chốt 2026-12-16 ([phase-review](../phase1/phase-review.md)); ngoại lệ WIP của Phase 2 chưa ghi vào 03 §6 (việc của phiên spec) | Owner | 03 §6 |

LOC `kernel` trước khi tách là **5 490** / 6 000 (ADR-012, đo bằng `measure()` của `size-check` ở `26a4671`), nên G1–G2 là
điều kiện cứng: code Phase 2 (decider, approval, phần runner cho check / git) không vừa trong trần đó. Sau khi tách (ADR-013),
lõi còn khoảng **3 446** dòng (đo trên nhánh tách của luồng N-a, ADR-013 ước 3 452); phần còn lại nằm ở 6 package
`packages/services/*` với trần riêng (01 §3.2). ADR-014 nâng trần lõi lên **6 000** cố định và thêm 4 package dịch vụ
(`decisions`, `audit`, `review`, `config`); lõi cuối Phase 2 dự kiến khoảng **5 100**.

G1 và G3 chạy song song với §1. G2 cần G1 được duyệt.

**G1 – G4 đều đạt (2026-12-16):** G2 khi PR #151 và #146 merge ngày 2026-12-15; G3 khi PR #148 và #147 merge ngày
2026-12-15; G4 ở buổi review phase ngày 2026-12-16. Làn 0 (§6) bắt đầu được.

## 3. Mục tiêu và tiêu chí thoát Phase 2

Phạm vi theo README §5: workflow engine, worktree, step `agent`, `check`, `approval`, `input`, `git.commit`, `git.pr`,
policy hậu kiểm, ngân sách; provider Codex (vai trò chỉ đọc); Jev (decision provider, Decider, step `decide`, gợi ý
"vượt phạm vi" trên thẻ duyệt); memory phần lấy ra; nhiều dev trên một repo (base `origin/<base>`, namespace branch,
danh tính + trailer, LFS / submodule, tin cậy lại, ràng buộc nhóm, phiên bản schema).

Tiêu chí thoát (README §5):
1. Workflow built-in **`implement`** chạy tới PR.
2. Chat / agent chọn được Claude hoặc Codex.
3. Mọi INV (INV-01…INV-21, 02 §15) có test.
4. Fake agent + fake decision chạy được mọi nhánh.
5. Một workflow có `decide` rẽ nhánh đúng với Jev thật, và đi đúng nhánh dự phòng khi tắt Jev / thiếu khoá.

## 4. Phạm vi AC

Nguồn chuẩn: dòng **"Theo phase"** ở §7 của từng spec (F03, F05, F06, F12, F13 ở đầu §4). F08, F09, F10 thuộc trọn
Phase 2 nên không có dòng này. Tổng khoảng **165 AC** (Phase 1: khoảng 80).

| Feature | AC Phase 2 | Ghi chú |
|---|---|---|
| F06 | 18 | 02, 03, 09, 11, 12, 15–18, 20, 25, 28–31, 34, 35, 37 |
| F08 | 11 | toàn bộ |
| F09 | 13 | toàn bộ |
| F10 | 19 | toàn bộ |
| F13 | 9 | 01–05, 08, 12, 13, 14 |
| F14 | 20 | 01–11, 14–16, 20–25 (12, 13, 17–19 ở Phase 3) |
| F15 | 25 | 01–12, 14, 15, 19, 20, 22, 25–31, 35 (phần còn lại ở Phase 3) |
| F01 (dời từ P1) | 5 | 03, 04, 07 (đủ), 10, 13 |
| F02 (dời từ P1) | 6 | 01, 02, 05, 12, 13, 14 |
| F03 (dời từ P1) | 6 | 02, 05, 09, 13, 14, 15 (đủ) |
| F04 (dời từ P1) | 2 | 06, 07 (đủ) |
| F16 (dời từ P1) | 6 | 03, 04, 05, 13, 14, 15 |
| F12 (dời từ P1) | tối đa 26 | spec ghi chung "Phase 2–3": 02, 03, 05, 07, 11–29, 31 (đủ), 32, 34 — phiên spec chia lại (Q5) |
| F05 | do phiên spec ghi | Owner chọn đưa F05 vào Phase 2 (Q5): R1, R5 chỉ đọc. Phase 1 màn Workflows chỉ là placeholder, nên Phase 2 **làm màn từ đầu**: danh sách workflow built-in và của project, nhãn "ghi đè", khung xem trước các bước; dùng lại query `workflow.list`, `workflow.preview`. Spec F05 §4 và AC-05-15 đã sửa theo (2026-12-15); phiên spec ghi dòng "Theo phase" §7 |

`trace-check` cần chế độ `--phase 2` đọc các dòng trên (tương tự T-16-15).

## 5. Kiến trúc triển khai Phase 2 (dự kiến)

Tên package theo ADR-013: lõi `@aidev/kernel` (`packages/kernel`) và package dịch vụ `@aidev/service-<tên>`
(`packages/services/<tên>`). Trần lõi **9 000** (ADR-017, thay 7 000 của ADR-015 và 6 000 của ADR-014 §1); lõi cuối Phase 2 dự kiến khoảng 5 100, đo ngày 2026-12-24 đã 6 990. Mỗi `plan.md`
Phase 2 chạm lõi ghi số dòng dự kiến thêm vào lõi, phiên điều phối giữ tổng dự kiến và ghi vào plan khi trình Owner; tổng
vượt 8 100 (mức cảnh báo) thì plan đó đề xuất tách tiếp hoặc ADR, quyết ở bước plan (ADR-017).

| Package | Phase 2 làm gì | Hiện có |
|---|---|---|
| `kernel` (lõi) | runner đầy đủ (DSL, `when`, vòng lặp, `loop_counters`, resume), budget workflow, guard script; phần lõi của Decider (registry, cổng `DecisionGateway`, ghi trong transaction, `budget.decisions`), approval (cổng `HumanGateway`, áp quyết định trong một transaction) và finding (ghi trong transaction kết quả bước) theo ADR-014 §2 | lõi Phase 1 khoảng 3 446 dòng sau tách (5 490 trước tách, đo ở `26a4671`) |
| package dịch vụ `packages/services/*` (ADR-013) | `service-project` (cổng tạo session dùng tin cậy và ràng buộc nhóm của `service-config`); `service-agents` (resolve theo vai trò, Codex, `readScope`, `allowUnscopedProviders`); `service-workflow-catalog` (workflow project, F05 R1 / R5); `service-settings` (cài đặt policy, budget, Jev); `service-views` (read model màn Audit — chỉ query, thay đổi / kiểm tra F03); `service-diagnostics` (ít thay đổi); `service-memory` mới (F15); mới theo ADR-014: `service-decisions` (F14: dựng state, điểm, điều phối Decider), `service-audit` (F13 R4 / R6 / R9), `service-review` (F09 approval, F06 vòng đời finding), `service-config` (đọc `.aidev/`, tin cậy INV-21, plugin snapshot) | tách khỏi `kernel` ở luồng N-a (trừ `service-memory` và 4 package của ADR-014, khung do T-06-44 tạo); số dòng sau tách: `project` 663, `diagnostics` 372, `views` 324, `agents` 298, `workflow-catalog` 220, `settings` 170 |
| `contracts` | DSL đủ cho các step Phase 2, API command / query / topic Phase 2 (02 §11), mã lỗi | bản Phase 1 |
| `steps` | `check`, `policy`, `approval`, `input`, `git.commit`, `git.pr`, `decide`; `agent` thêm feedback, `output_schema`, `continue_session`, `no_changes`, slash command / skill | `agent` (P1) |
| `adapters/git` | worktree, fetch `origin/<base>`, namespace branch, trailer, push đúng `checkedSha`, PR, LFS / submodule, khoá INV-19 | hàm kiểm repo (P1) |
| `adapters/process` | chạy check trên cây sạch, cây process, huỷ | spike S6 |
| `adapters/store` | migration **003** cho bảng Phase 2 (02 §10.1: `loop_counters`, `findings`, `finding_occurrences`, `step_run_feedback`, `approvals`, `decisions`, `memory_*`…) | 001, 002 |
| `providers/provider-codex`, `decision-jev`, `decision-fake`, `decision-testkit` | đưa từ mức spike lên mức sản phẩm, test contract | có từ Phase 0 |
| `apps/ui` | dải bước, thay đổi, kiểm tra (F03), thẻ duyệt, hàng Cần bạn, tham số workflow (F02), tab Projects / Settings Phase 2 (F12), màn Audit (F13), phần Memory Phase 2 | bản Phase 1 |
| `workflows/` | `implement.yaml` built-in | `chat.yaml` |

## 6. Luồng việc và làn sóng

Giữ quy ước Phase 1: mỗi luồng = một session (một thread Claude Duet, hoặc agent local — §10), một branch `p2/<luồng>/<T-id>-<slug>`,
**mỗi task một PR** (03 §3 bước 5). Từ sóng 2a, PR của task vào **nhánh sóng** (`int/p2-2a`, `int/p2-2b`), không vào thẳng
`main`; nhánh sóng gom vào `main` ít nhất mỗi ngày một lần (03 §11.7). Làn 0, PR tài liệu, PR chạm `contracts` và PR thêm
dependency vẫn vào thẳng `main`. Phiên điều phối giữ thứ tự merge, cấp số migration, gỡ xung đột. **Tối đa 4 luồng
viết code cùng lúc** (Q9), tính chung cả hai môi trường, vì phần lớn PR Phase 2 là mức 2 và chỉ Owner duyệt. Các luồng dưới
đây làm ở Duet; phần cần Windows hoặc tài khoản thật của từng luồng tách thành task `local` (§10.3).

### Làn 0 — Nền (sau G1–G4)

| Luồng | Việc | Thư mục được sửa |
|---|---|---|
| **N-a** tách kernel | PR tách theo ADR-013 (G2), ngân sách mới trong `size-check`, quy tắc dependency-cruiser | `packages/kernel/**`, `packages/services/*/**`, `packages/engine-host/**` (nối package dịch vụ), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `scripts/size-check.ts`, `.dependency-cruiser.cjs`, cấu hình ESLint / Vitest, `scripts/risk-level/**`, `CODEOWNERS` (ADR-013 §Các bước chuyển); không sửa spec — PR tài liệu #146 merge cùng lúc |
| **N-b** contract v2 | `contracts` Phase 2, migration 003, **toàn bộ dependency** Phase 2; sau khi N-a merge: khung rỗng đăng ký đủ step type trong `engine-host`; khung 4 package dịch vụ của ADR-014 trong một PR (T-06-44: `package.json`, `tsconfig.json`, trần `size-check`, cạnh `services-dag`, `CODEOWNERS`) | `packages/contracts/**`, `packages/adapters/store/src/migrations/**`, `pnpm-lock.yaml`, `packages/engine-host/**`, `packages/services/{decisions,audit,review,config}/**` (khung), `pnpm-workspace.yaml`, `scripts/size-check.ts`, `.dependency-cruiser.cjs`, `CODEOWNERS` |

**M0 (đóng băng contract v2):** kernel đã tách, `size-check` xanh theo ngân sách mới; `contracts` có đủ API Phase 2;
migration 003; engine-host đăng ký đủ step type Phase 2.

### Sóng 2a — `implement` chạy tới PR

| Luồng | Feature | Thư mục được sửa (dự kiến) |
|---|---|---|
| **A** runner + agent | workflow engine, F06 Phase 2, phía engine của F02 / F03, `implement.yaml` | `kernel` runner / budget / recover, `packages/services/workflow-catalog/**` (tham số workflow F02, workflow project), `packages/services/views/**` (thay đổi / kiểm tra F03), `packages/services/review/**` (vòng đời finding F06, T-06-12), `packages/services/config/**` (plugin snapshot, T-06-26), `packages/steps/agent/**`, `workflows/**`, `apps/cli/**` |
| **B** git + nhiều dev | F10, base `origin/<base>`, namespace, danh tính + trailer, LFS / submodule | `packages/adapters/git/**`, `packages/steps/git-*/**` |
| **C** check + policy | F08, tin cậy lại (INV-21, F12 R2b phía engine); nền approval F09 (cổng, bản ghi, step `approval` / `input`) để M1 không chờ D | `packages/adapters/process/**`, `packages/steps/{check,policy,approval,input}/**`, `packages/services/config/**` (`checks.yaml` / `policy.yaml`, tin cậy lệnh, T-08-06, T-08-12), `packages/services/project/**`, cổng approval của lõi (`kernel/human`, T-09-02), `packages/services/review/**` (bản ghi `approvals`, T-09-03) |
| **D** approval + input | F09 phần còn lại (hết hạn, `finding.dismiss` / `reopen`, hàng chờ duyệt), phía engine của hàng Cần bạn (F16) | `packages/services/review/**` (hết hạn, `finding.dismiss` / `reopen`; T-09-04, T-09-05, sau T-09-03 của C và T-06-12 của A), `packages/services/views/**` (`approvals.pending`, T-09-07) |
| **U1** UI Sessions | F01, F02, F03, F16 phần dời từ Phase 1, trên engine giả | `apps/ui/src/screens/sessions/**`, `apps/ui/src/dialogs/new-session/**`, `apps/ui/src/shell/**`, `locales/*/{f01,f02,f03,f16}.json` |

A, B, C và U1 (mức 1) chạy trước; D bắt đầu khi một luồng xong (giữ giới hạn 4).

Hai package dịch vụ của ADR-014 có nhiều luồng cùng viết: `service-review` (A: vòng đời finding; C: bản ghi `approvals`; D: hết
hạn, dismiss / reopen) và `service-config` (A: plugin snapshot; C: `checks.yaml` / `policy.yaml`, INV-21). Mỗi phần ở file riêng
trong package; khung và `index.ts` do T-06-44 tạo sẵn. Phiên điều phối giữ thứ tự merge và không để hai luồng mở PR sửa cùng một
file cùng lúc (§10); chỗ đăng ký chung (`index.ts`, registrar) sửa theo thứ tự merge, luồng sau rebase.

**M1:** `implement` chạy headless bằng `aidev-cli` với `provider-fake` tới PR trên remote bare cục bộ + `gh` giả (Q8), rồi với Claude
thật trên máy Owner (Q6).

### Sóng 2b — Jev, Codex, audit, memory, UI nối engine thật

| Luồng | Feature | Thư mục được sửa (dự kiến) |
|---|---|---|
| **E** Jev | F14 Phase 2: Decider, step `decide`, gợi ý vượt phạm vi, chế độ shadow, cài đặt Jev theo project | phần lõi của Decider (registry, cổng, ghi trong transaction), `packages/services/decisions/**` (dựng state, điểm, điều phối, ADR-014), `packages/services/settings/**` (phần cài đặt Jev), `packages/steps/decide/**`, `packages/providers/decision-*/**` |
| **F** Codex | provider Codex, đổi agent trong chat (F04 AC-06, AC-07), `readScope` + `allowUnscopedProviders` | `packages/providers/provider-codex/**`, `packages/services/agents/**` |
| **G** Audit | F13 Phase 2: xác minh chuỗi, màn Audit, xuất, báo cáo usage, dọn dữ liệu | `packages/services/views/**` (read model màn Audit, chỉ query); `packages/services/audit/**` (xác minh chuỗi, xuất, dọn dữ liệu, ADR-014); `apps/ui/src/screens/audit/**` |
| **H** Memory | F15 Phase 2: contract, tầng, index, chiến lược `active` + `shadow`, chèn theo tầng, đo, lint, eval | `packages/services/memory/**` (`@aidev/service-memory`, ADR-013) |
| **U2** UI Projects / Settings / Workflows | F12 Phase 2 (policy, budget, Jev, giới hạn), F05 R1, R5 (Q5) | `apps/ui/src/screens/{projects,settings,workflows}/**`, `locales/*/{f12,f05}.json`; phía engine: `packages/services/settings/**` (policy, budget, giới hạn; phần Jev thuộc E), `packages/services/workflow-catalog/**` (F05 R1, R5; sau A) |

**M2:** UI nối engine thật (chạy lại test UI với engine thật, như M2 của Phase 1); chat chọn được Claude hoặc Codex;
`decide` chạy với Jev thật.

### Làn 2 — Tích hợp và nghiệm thu

E2E `implement` trên bản đóng gói (remote bare cục bộ + `gh` giả, không cần mạng — Q8); `trace-check --phase 2` strict;
mọi INV có test; fake agent + fake decision đi mọi nhánh. Phần cần tài khoản thật (Claude, Codex, Jev, INV-13 với
`AIDEV_REAL=1`) chạy trên máy Owner, chưa đặt secret trên CI (Q6). Demo
trên Windows với Claude thật → **M3: thoát Phase 2**.

```
Trước:  P1-1 glossary · P1-2 demo · P1-3 review phase ─────────── M-P1
        G1 ADR-013 ─┬─ G3 plan/tasks P2 (song song)
Làn 0:  N-a tách kernel (G2) ──┬── N-b contract v2 + migration 003 ── M0
Sóng 2a: A · B · C · U1 (rồi D) ───────────────────────────────────── M1: implement tới PR
Sóng 2b: E · F · G · H · U2 ───────────────────────────────────────── M2: UI nối engine thật
Làn 2:  E2E implement · trace --phase 2 · INV · Jev thật · demo ──── M3: thoát Phase 2
```

## 7. Phần dùng chung

Giữ quy tắc §5 của kế hoạch Phase 1, thêm:

| Phần | Chủ | Quy tắc |
|---|---|---|
| `contracts/**` | N-b (làn 0), phiên điều phối (sau M0) | Sau M0 chỉ đổi bằng PR riêng mức 2, Owner duyệt |
| Migration | phiên điều phối cấp số | 003 cho làn 0; số sau cấp trước, không hai luồng cùng tạo một số |
| Đăng ký step type (`engine-host`) | N-b | Danh sách tạo sẵn ở làn 0; luồng sau chỉ điền thư mục step của mình |
| `workflows/implement.yaml` | luồng A | Luồng khác cần đổi thì đề xuất qua phiên điều phối |
| Ngân sách LOC | ADR-013, ADR-014, ADR-015, ADR-017 | Trần lõi 9 000; mỗi package có ngân sách riêng trong `size-check` (01 §3.2); không nâng nếu chưa có ADR |
| `pnpm-lock.yaml` | làn 0 | Thêm dependency sau M0 = PR riêng nhỏ, merge trước task cần nó |
| Nhánh sóng `int/p2-2a`, `int/p2-2b` | phiên điều phối | Tạo từ `main` khi sóng bắt đầu; PR đồng bộ `main` → nhánh sóng sau mỗi PR vào thẳng `main`; PR gom vào `main` ít nhất mỗi ngày khi xanh, chạy tay `e2e.yml` trên nhánh sóng trước khi mở (03 §11.7) |
| Chuỗi i18n | mỗi luồng UI một namespace | Không sửa namespace của luồng khác; thuật ngữ mới thêm vào `docs/glossary.md` trong cùng PR |

## 8. Rủi ro

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Phần lớn PR là mức 2, chỉ Owner duyệt | Nghẽn ở khâu duyệt | Tối đa 4 luồng code cùng lúc (Q9); luồng UI (mức 1) chạy trong lúc chờ; Approver shadow cần secret `OPENAI_API_KEY` để có số liệu uỷ quyền mức 0/1 (hiện job bỏ qua vì thiếu secret) |
| Phạm vi gấp khoảng hai lần Phase 1 | Phase kéo dài, trôi phạm vi | Một phase, hai sóng có mốc riêng (Q3); ngân sách 3 change request (03 §6) |
| Test thật (Claude, Codex, Jev, INV-13 với `AIDEV_REAL=1`) cần tài khoản / khoá; repo public | Không kiểm được tiêu chí 2, 5 trong CI hoặc lộ khoá | Lúc đầu test thật chỉ chạy trên máy Owner, khoá không lên CI (Q6) |
| Thread Duet chạy Linux | Lỗi riêng Windows chỉ lộ ở CI | CI `windows-latest` là cổng cứng; agent local tái hiện và sửa lỗi riêng Windows (§10.3); demo cuối phase trên Windows |
| Hai agent ở hai môi trường cùng sửa repo | Trùng task, xung đột file, agent này không biết agent kia đang làm gì | Cột Môi trường, draft PR làm khoá, một phiên điều phối, trao đổi qua repo / PR (§10.4) |
| E2E bước `git.pr` cần remote | Không kiểm được tiêu chí 1 tự động | Remote bare cục bộ + `gh` giả, không cần mạng (Q8) |
| Tách kernel đụng import của mọi luồng | Xung đột lớn nếu chạy song song | Làm trước, một mình (làn 0) |
| Trần memory F15 chưa có số liệu (F15 §8) | Chọn sai trần mặc định | Dùng giá trị khởi đầu của F15, đo phần cố định của prompt Claude trong lúc chạy shadow, chốt bằng ADR (Q7) |

## 9. Quyết định của Owner (2026-12-15)

Owner trả lời trong chat Claude Duet ngày 2026-12-15: Q1 bằng lời, Q2–Q9 "đồng ý với đề xuất", F05 ở Q5 "Có, đưa F05 vào";
sau đó xác nhận F05 ở Phase 2 là làm màn Workflows chỉ đọc từ đầu và duyệt cả bản kế hoạch ("Đúng, duyệt kế hoạch").

| # | Câu hỏi | Quyết định |
|---|---|---|
| Q1 | Ai là người dùng tiếng Nhật duyệt `docs/glossary.md`? | Owner tự duyệt, sai sót sửa sau |
| Q2 | Owner tự chạy demo Windows với Claude thật (P1-2)? | Có; chạy lại theo [checklist demo](../phase1/demo-checklist.md) |
| Q3 | Giữ Phase 2 một phase chạy theo sóng, hay tách thành hai phase? | Một phase, chạy theo sóng (không sửa README §5) |
| Q4 | Phase 2 có ngoại lệ WIP như Phase 1? | Có: các feature Phase 2 tính một mục WIP, ghi change request 1/3 của Phase 2 |
| Q5 | Chia lại 26 AC "Phase 2–3" của F12? F05 có nhận AC ở Phase 2? | Phiên spec chia lại F12; đưa F05 (R1, R5 chỉ đọc, làm màn từ đầu) vào Phase 2 |
| Q6 | Khoá OpenAI, Jev, Claude đặt làm secret trên CI, hay chỉ chạy test thật trên máy Owner? | Lúc đầu chỉ chạy trên máy Owner |
| Q7 | Phần cố định của prompt Claude (F15 §8): đo trước, hay dùng giá trị khởi đầu rồi đo trong shadow? | Dùng giá trị khởi đầu, đo trong lúc chạy shadow |
| Q8 | E2E bước `git.pr`: remote bare cục bộ + `gh` giả, hay repo GitHub thử? | Remote bare cục bộ + `gh` giả |
| Q9 | Tối đa 4 luồng viết code cùng lúc? | 4 |

## 10. Hai môi trường: Claude Duet và máy local

Sửa đổi 2026-12-15 theo yêu cầu của Owner. Phase 2 làm bằng **hai agent ở hai môi trường**, cùng trên repo
`muilb/aidev-loom`. Đây là cách tổ chức việc phát triển, không phải tính năng của app.

### 10.1 Mỗi môi trường làm gì

| | Claude Duet | Máy local của Owner |
|---|---|---|
| Agent | Phiên điều phối + các thread (mỗi thread một luồng, §6) | Một agent Claude chạy trên máy Windows của Owner |
| Có | Linux; đọc / ghi repo, mở PR; chạy typecheck, lint, unit; gọi workflow GitHub Actions (`e2e.yml`…) và tải artifact của chúng | Windows 10/11 x64, bản đóng gói app; tài khoản Claude, ChatGPT (Codex), khoá Jev thật; quyền GitHub đầy đủ của Owner |
| Không có | Windows; tài khoản / khoá thật; xoá branch | Vai trò điều phối (không giữ thứ tự merge, không tự merge) |
| Làm | Code + test theo task, tài liệu, review PR và merge theo §10.4 | Việc cần Windows hoặc tài khoản thật (§10.3) |

### 10.2 Ghi môi trường cho task

- Bảng task Phase 2 trong `tasks.md` thêm cột **Môi trường** ngay sau cột **Luồng** (bảng Phase 1 giữ nguyên), giá trị
  `duet` hoặc `local`. Phiên spec ghi cột này khi soạn tasks (G3); phiên điều phối không tự đổi.
- Mặc định `duet`. Ghi `local` khi task cần ít nhất một thứ chỉ máy local có (§10.1).
- Việc cần cả hai thì tách làm hai task: phần code ở `duet`, phần chạy thật ở `local` và phụ thuộc task code. Ví dụ provider
  Codex: code + test contract ở `duet`, chat chọn Codex với tài khoản thật ở `local`.
- Việc nằm ngoài `tasks.md` (P1-x, cổng G, xoá branch) ghi môi trường ở bảng §10.3. Việc này không có mã `T-xx-yy` nên
  không nhận bằng draft PR (§10.4 mục 3): Owner hoặc phiên điều phối (qua Owner) giao trực tiếp cho agent. PR của chúng
  (ví dụ kết quả demo) tự lên mức 2 vì tiêu đề không có mã task, Owner merge. Sửa lỗi có code thì phiên spec
  thêm task vào `tasks.md` trước, rồi nhận như task thường.

### 10.3 Việc `local` đã biết

| Việc | Khi nào | Nguồn |
|---|---|---|
| Demo Windows với Claude thật theo [checklist](../phase1/demo-checklist.md) (P1-2) | **Xong 2026-12-15** (trước M-P1) | §1, Q2 |
| `implement` qua `aidev-cli` với Claude thật (nửa sau của M1) | Sau khi bản `provider-fake` tới PR | §6 sóng 2a, Q6 |
| Chat chọn Codex với tài khoản thật (tiêu chí thoát 2) | Sau luồng F | §3 |
| `decide` rẽ nhánh với Jev thật, và nhánh dự phòng khi tắt Jev / thiếu khoá (tiêu chí thoát 5) | Sau luồng E | §3 |
| Test thật còn lại (INV-13 với `AIDEV_REAL=1`…) | Làn 2 | Q6 |
| Đo phần cố định của prompt Claude khi chạy shadow F15 | Trong luồng H | Q7 |
| Demo cuối phase trên Windows (M3) | Làn 2 | §6 |
| Tái hiện và sửa lỗi chỉ xảy ra trên Windows. Đã thấy chập chờn: AC-16-12 (`apps/desktop/e2e/lifecycle.e2e.ts`, khay) đỏ ở `e2e` trên `main` @ `c8e8bcb` và PR #143; test kill-tree ở `adapters/process` đỏ ở `ci` trên `main` ngày 2026-12-10 và vài PR | Khi CI Windows báo | §8 |
| Xoá branch đã merge | Định kỳ | — |

Demo và nghiệm thu vẫn do Owner quyết (03 §7, §9); agent local chuẩn bị, chạy và ghi kết quả.

Ảnh chuẩn E2E không phải việc `local`: khi UI đổi ảnh chuẩn, thread Duet của chính task đổi màn chạy `e2e.yml` với
`update_screenshots` trên nhánh PR của task, tải artifact `e2e-screenshot-baselines`, xem từng ảnh VI / JA rồi commit vào
cùng PR (Owner chốt 2026-12-15; [F01 plan](../../v2/features/F01-session-sidebar/plan.md) §9, cột Mô tả của task đổi màn).

### 10.4 Phối hợp

Áp §6, §7 cho cả hai môi trường, thêm hai quy tắc mới: nhận task bằng draft PR (mục 3) và trao đổi qua repo (mục 6).

1. **Một phiên điều phối** (ở Duet) cho cả hai môi trường: giữ thứ tự merge, cấp số migration, cập nhật cột Trạng thái.
   Giới hạn 4 luồng viết code (Q9) **tính chung**: agent local đang làm task có code cũng là một luồng.
2. **Mỗi agent chỉ nhận task của môi trường mình**, đã Ready (03 §9: phụ thuộc xong, câu hỏi mở đã đóng).
3. **Nhận task = mở draft PR** tiêu đề `T-xx-yy: …` ngay khi bắt đầu, branch `p2/<luồng>/<T-id>-<slug>`, với commit đầu tiên
   của task (GitHub không mở PR khi branch chưa có commit). Draft PR của task sóng 2a, 2b mở vào nhánh sóng (03 §11.7).
   Quy tắc "rebase lên nhánh đích trước khi mở PR" (§5 Phase 1; nhánh đích là `main` hoặc nhánh sóng) áp lúc
   chuyển draft sang Ready for review. Danh sách PR mở là khoá: task đã có PR mở thì agent kia không nhận. Phiên điều
   phối xem danh sách này trước khi mở thread mới.
4. **Không hai agent sửa cùng một file cùng lúc.** Task `local` chạm thư mục của một luồng Duet đang chạy (bảng §6) thì
   chờ PR của luồng đó merge, hoặc đề xuất qua phiên điều phối. Bảng phần dùng chung §7 áp cho cả hai môi trường.
5. **Cùng một luồng PR:** rebase lên nhánh đích, CI xanh theo bộ của nhánh đích (03 §5.1: `windows-latest` cho mọi đích trừ PR chỉ sửa tài liệu; E2E chỉ khi vào `main`),
   rồi một task review ở Duet đối chiếu diff
   với spec / AC; mức 0/1: task review merge theo luồng PR Owner đặt ngày 2026-12-14 (ghi ở 03 §11.4);
   mức 2: Owner merge. Agent local không tự merge và không duyệt
   (approve) PR.
6. **Trao đổi qua repo và PR**, vì hai agent không đọc được chat của nhau: kết quả test thật và demo ghi vào mô tả PR
   hoặc một file trong `docs/plans/phase2/` (như `trial-findings.md` của Phase 1). Khoá, token và log có dữ liệu thật
   không commit (repo public, Q6). Việc gấp cần agent kia biết thì Owner chuyển lời.
