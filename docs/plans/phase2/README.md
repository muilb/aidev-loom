# Kế hoạch Phase 2 — Vòng lõi (điều phối)

> Trạng thái: **APPROVED** — Owner (Lê Bá Mùi) duyệt cả bản ngày 2026-12-15 (chat Claude Duet), sau khi trả lời đủ 9 câu
> ở §9 cùng ngày; bản nháp ghi ngày 2026-12-14. Tài liệu **điều phối** của phiên
> điều phối (luồng, làn, phần dùng chung), cùng khuôn với [kế hoạch Phase 1](../phase1/README.md). `plan.md` /
> `tasks.md`, phạm vi AC theo phase và ADR-013 nằm trong `docs/v2` / `docs/adr` (chỉ phiên spec sửa); bản này không đặt mã task `T-xx-yy`.

Số liệu đọc từ `main` @ `99e1a07` (sau PR #130), 2026-12-14.

## 1. Việc còn lại để thoát Phase 1

Mọi task trong `docs/v2/features/*/tasks.md` đã merge; E2E tiêu chí thoát chạy trong CI (T-16-14), `trace-check --phase 1`
strict (T-16-15). Còn ba việc ở làn 2 của kế hoạch Phase 1:

| # | Việc | Ai làm | Ghi chú |
|---|---|---|---|
| P1-1 | Người dùng tiếng Nhật duyệt `docs/glossary.md` (F12 §8) | Owner tự duyệt (Q1) | **Xong 2026-12-15**: `docs/glossary.md` ghi `approved`; sai sót sửa sau |
| P1-2 | Demo trên Windows với Claude thật | Owner, trên máy Windows (Q2) | Chạy lại theo [checklist demo](../phase1/demo-checklist.md) (4 tiêu chí thoát, README §5); đợt chạy thử 2026-12-14 ở [trial-findings](../phase1/trial-findings.md) |
| P1-3 | Buổi review phase (README §6.3, 03 §6) | Owner | Xem chỉ số sức khỏe, chốt danh sách feature Phase 2 (đóng băng phạm vi) |

**M-P1 (thoát Phase 1)** = P1-1, P1-2, P1-3 xong. Hai việc UI còn lại của B1 trong trial-findings (menu Đổi tên / Lưu trữ ở
danh sách Chats, dòng mờ dưới thư mục project trống) theo dõi riêng, không phải tiêu chí thoát.

## 2. Cổng trước khi viết code Phase 2

| # | Cổng | Ai làm | Nguồn |
|---|---|---|---|
| G1 | ADR-013 tách `kernel` thành lõi + package dịch vụ (`views`, `diagnostics`, `settings`, `project`, `agents`, `workflow-catalog`, sau này memory), ngân sách LOC mới cho lõi (mục tiêu ≤ 4 000) và từng package | Phiên spec soạn, Owner duyệt | ADR-012 §Quyết định 2, README §5, 01 §3.2 |
| G2 | PR thực hiện việc tách merge (task đầu tiên của Phase 2) | Luồng N-a (§6) | ADR-012 |
| G3 | `plan.md` + `tasks.md` Phase 2: tạo mới cho F05, F08, F09, F10, F13, F14, F15; thêm phần Phase 2 cho F01, F02, F03, F04, F06, F12, F16; dòng "Theo phase" cho F05 và chia lại AC "Phase 2–3" của F12 (Q5) | Phiên spec soạn, Owner duyệt plan chạm kernel / contracts | 03 §3 bước 3–4 |
| G4 | Phạm vi Phase 2 chốt ở buổi review phase (P1-3): một phase chạy theo sóng (Q3); ngoại lệ WIP như Phase 1, các feature Phase 2 tính một mục WIP, ghi change request 1/3 của Phase 2 (Q4) | Owner | 03 §6 |

LOC `kernel` hiện **5 465** / 6 000 (đo bằng `measure()` của `size-check`), nên G1–G2 là điều kiện cứng: code Phase 2
(decider, approval, phần runner cho check / git) không vừa trong trần hiện tại.

G1 và G3 chạy song song với §1. G2 cần G1 được duyệt.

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

Tên package dịch vụ chốt ở ADR-013; bảng dưới dùng tên ứng viên của ADR-012.

| Package | Phase 2 làm gì | Hiện có |
|---|---|---|
| `kernel` (lõi) | runner đầy đủ (DSL, `when`, vòng lặp, `loop_counters`, finding, resume), budget workflow, Decider, approval, guard script | lõi Phase 1 (5 465 dòng gồm cả phần sẽ tách ra) |
| package dịch vụ (ADR-013) | `views`, `diagnostics`, `settings`, `project` (tin cậy lại INV-21, ràng buộc nhóm), `agents` (resolve theo vai trò, Codex), `workflow-catalog` (workflow project), memory (F15) | nằm trong `kernel` |
| `contracts` | DSL đủ cho các step Phase 2, API command / query / topic Phase 2 (02 §11), mã lỗi | bản Phase 1 |
| `steps` | `check`, `policy`, `approval`, `input`, `git.commit`, `git.pr`, `decide`; `agent` thêm feedback, `output_schema`, `continue_session`, `no_changes`, slash command / skill | `agent` (P1) |
| `adapters/git` | worktree, fetch `origin/<base>`, namespace branch, trailer, push đúng `checkedSha`, PR, LFS / submodule, khoá INV-19 | hàm kiểm repo (P1) |
| `adapters/process` | chạy check trên cây sạch, cây process, huỷ | spike S6 |
| `adapters/store` | migration **003** cho bảng Phase 2 (02 §10.1: `loop_counters`, `findings`, `finding_occurrences`, `step_run_feedback`, `approvals`, `decisions`, `memory_*`…) | 001, 002 |
| `providers/provider-codex`, `decision-jev`, `decision-fake`, `decision-testkit` | đưa từ mức spike lên mức sản phẩm, test contract | có từ Phase 0 |
| `apps/ui` | dải bước, thay đổi, kiểm tra (F03), thẻ duyệt, hàng Cần bạn, tham số workflow (F02), tab Projects / Settings Phase 2 (F12), màn Audit (F13), phần Memory Phase 2 | bản Phase 1 |
| `workflows/` | `implement.yaml` built-in | `chat.yaml` |

## 6. Luồng việc và làn sóng

Giữ quy ước Phase 1: mỗi luồng = một session (ở đây là một thread Claude Duet), một branch `p2/<luồng>/<T-id>-<slug>`,
**mỗi task một PR** (03 §3 bước 5). Phiên điều phối giữ thứ tự merge, cấp số migration, gỡ xung đột. **Tối đa 4 luồng
viết code cùng lúc** (Q9), vì phần lớn PR Phase 2 là mức 2 và chỉ Owner duyệt.

### Làn 0 — Nền (sau G1–G4)

| Luồng | Việc | Thư mục được sửa |
|---|---|---|
| **N-a** tách kernel | PR tách theo ADR-013 (G2), ngân sách mới trong `size-check`, quy tắc dependency-cruiser | `packages/kernel/**`, package dịch vụ mới, `scripts/size-check.ts`, `.dependency-cruiser.cjs` |
| **N-b** contract v2 | `contracts` Phase 2, migration 003, **toàn bộ dependency** Phase 2; sau khi N-a merge: khung rỗng đăng ký đủ step type trong `engine-host` | `packages/contracts/**`, `packages/adapters/store/src/migrations/**`, `pnpm-lock.yaml`, `packages/engine-host/**` |

**M0 (đóng băng contract v2):** kernel đã tách, `size-check` xanh theo ngân sách mới; `contracts` có đủ API Phase 2;
migration 003; engine-host đăng ký đủ step type Phase 2.

### Sóng 2a — `implement` chạy tới PR

| Luồng | Feature | Thư mục được sửa (dự kiến) |
|---|---|---|
| **A** runner + agent | workflow engine, F06 Phase 2, phía engine của F02 / F03, `implement.yaml` | `kernel` runner / budget / recover, `packages/steps/agent/**`, `workflows/**`, `apps/cli/**` |
| **B** git + nhiều dev | F10, base `origin/<base>`, namespace, danh tính + trailer, LFS / submodule | `packages/adapters/git/**`, `packages/steps/git-*/**` |
| **C** check + policy | F08, tin cậy lại (INV-21, F12 R2b phía engine) | `packages/adapters/process/**`, `packages/steps/{check,policy}/**`, package `project` |
| **D** approval + input | F09, phía engine của hàng Cần bạn (F16) | `packages/steps/{approval,input}/**`, phần approval của lõi |
| **U1** UI Sessions | F01, F02, F03, F16 phần dời từ Phase 1, trên engine giả | `apps/ui/src/screens/sessions/**`, `apps/ui/src/dialogs/new-session/**`, `apps/ui/src/shell/**`, `locales/*/{f01,f02,f03,f16}.json` |

A, B, C và U1 (mức 1) chạy trước; D bắt đầu khi một luồng xong (giữ giới hạn 4).

**M1:** `implement` chạy headless bằng `aidev-cli` với `provider-fake` tới PR trên remote bare cục bộ + `gh` giả (Q8), rồi với Claude
thật trên máy Owner (Q6).

### Sóng 2b — Jev, Codex, audit, memory, UI nối engine thật

| Luồng | Feature | Thư mục được sửa (dự kiến) |
|---|---|---|
| **E** Jev | F14 Phase 2: Decider, step `decide`, gợi ý vượt phạm vi, chế độ shadow, cài đặt Jev theo project | Decider trong lõi, `packages/steps/decide/**`, `packages/providers/decision-*/**` |
| **F** Codex | provider Codex, đổi agent trong chat (F04 AC-06, AC-07), `readScope` + `allowUnscopedProviders` | `packages/providers/provider-codex/**`, package `agents` |
| **G** Audit | F13 Phase 2: xác minh chuỗi, màn Audit, xuất, báo cáo usage, dọn dữ liệu | package `views` / audit, `apps/ui/src/screens/audit/**` |
| **H** Memory | F15 Phase 2: contract, tầng, index, chiến lược `active` + `shadow`, chèn theo tầng, đo, lint, eval | package memory mới (ADR-013) |
| **U2** UI Projects / Settings / Workflows | F12 Phase 2 (policy, budget, Jev, giới hạn), F05 R1, R5 (Q5) | `apps/ui/src/screens/{projects,settings,workflows}/**`, `locales/*/{f12,f05}.json` |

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
| Ngân sách LOC | ADR-013 | Mỗi package có ngân sách riêng trong `size-check`; không nâng nếu chưa có ADR |
| `pnpm-lock.yaml` | làn 0 | Thêm dependency sau M0 = PR riêng nhỏ, merge trước task cần nó |
| Chuỗi i18n | mỗi luồng UI một namespace | Không sửa namespace của luồng khác; thuật ngữ mới thêm vào `docs/glossary.md` trong cùng PR |

## 8. Rủi ro

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Phần lớn PR là mức 2, chỉ Owner duyệt | Nghẽn ở khâu duyệt | Tối đa 4 luồng code cùng lúc (Q9); luồng UI (mức 1) chạy trong lúc chờ; Approver shadow cần secret `OPENAI_API_KEY` để có số liệu uỷ quyền mức 0/1 (hiện job bỏ qua vì thiếu secret) |
| Phạm vi gấp khoảng hai lần Phase 1 | Phase kéo dài, trôi phạm vi | Một phase, hai sóng có mốc riêng (Q3); ngân sách 3 change request (03 §6) |
| Test thật (Claude, Codex, Jev, INV-13 với `AIDEV_REAL=1`) cần tài khoản / khoá; repo public | Không kiểm được tiêu chí 2, 5 trong CI hoặc lộ khoá | Lúc đầu test thật chỉ chạy trên máy Owner, khoá không lên CI (Q6) |
| Thread chạy Linux | Lỗi riêng Windows chỉ lộ ở CI | CI `windows-latest` là cổng cứng; demo cuối phase trên Windows |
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
