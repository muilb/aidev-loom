# Kế hoạch Phase 1 — Walking skeleton (bản nháp)

> Trạng thái: **DRAFT** — chờ Owner duyệt. Soạn ngày 2026-12-09. Sau khi Owner duyệt, phiên spec chép `plan.md` / `tasks.md`
> của từng feature vào `docs/v2/features/Fxx-*/` (03 §3 bước 3–4). Bản nháp nằm ở đây vì `docs/v2` chỉ phiên spec sửa.

## 1. Mục tiêu và tiêu chí thoát

Phạm vi theo README §5: F16, F01, F02 (tối thiểu), F03 (tối thiểu), F04, F12 (project + provider + ngôn ngữ). F04 cần phần
Phase 1 của F06 (bước `agent` cho chat, F06 §4 "Theo phase"), nên F06-P1 nằm trong kế hoạch này.

Tiêu chí thoát (README §5), kiểm bằng E2E trong CI (T-16-14):
1. Tạo project → mở chat → Claude trả lời, bấm Dừng lượt được.
2. Khởi động lại app → thấy lịch sử chat.
3. Đổi VI ↔ JA có hiệu lực ngay.
4. Playwright E2E chạy trong CI (bản đóng gói `--dir`, ADR-008).

Trong CI, "Claude trả lời" dùng `provider-fake` phát lại fixture Claude thật (xem §8 Q6); demo cho Owner dùng Claude thật.

## 2. Phạm vi AC

Spec F16, F01 không chia AC theo phase; F02, F03, F12 có chia theo quy tắc (R) nhưng không theo AC. Bảng AC nào thuộc
Phase 1, AC nào dời: [`ac-scope.md`](ac-scope.md) — **cần Owner duyệt** (§8 Q2). Tóm tắt:

| Feature | AC Phase 1 | AC dời |
|---|---|---|
| F16 | 9 | 7 (cần approval, memory, editor workflow, check, pause) |
| F01 | 9 | 5 (session con, approval, tin cậy lại, PR) |
| F02 | 6 | 8 (workflow ghi code, tham số, Jev, budget trong hộp thoại) |
| F03 | 7 | 8 (dải bước, vòng, finding, decide, memory, git) |
| F04 | 10 | 1 (AC-04-06 cần approval) |
| F06 | 18 (16 theo F06 §4 + 2 đề xuất) | theo F06 §4 |
| F12 | 9 | 25 |

## 3. Kiến trúc triển khai Phase 1

Theo 01 §2–§4: renderer (React) ↔ main (shell mỏng) ↔ engine (utilityProcess) qua một `EngineApi` khai báo trong `contracts`.

| Package | Phase 1 làm gì | Hiện có |
|---|---|---|
| `contracts` | `api/*` (envelope, command / query / topic Phase 1, lỗi §13), `session.ts` (7 state, `assertTransition`), `workflow.ts` (tập con DSL đủ cho `chat`), `settings.ts` (khoá `.strict()`, gồm `ui.*`), `shortcuts.ts`, `validateSessionInput`, client RPC thuần | agent, decision, process, redact |
| `adapters/store` **(mới)** | `better-sqlite3`, interface hẹp (ADR-005), migration runner, migration 001 | spike S5 |
| `kernel` | event bus + outbox + chuỗi hash/HMAC, session service, scheduler (slot + lease), runner tối thiểu, budget, recover, resolveAgent P1, guard đọc P1, read model (`session.tree`, `chat.list`) | provider registry |
| `steps` | bước `agent` P1 (F06) | — |
| `engine-host` | RPC server trên MessagePort / stdio, batch ≤ 10/s, đăng ký provider | — |
| `providers/*` | không đổi lớn (đã xong ở Phase 0) | Claude, Codex, fake, testkit |
| `apps/desktop` | chuyển từ spike S1 (ADR-001, ADR-008), preload bridge, khay, đóng/thoát, cửa sổ phụ, keyring HMAC (ADR-007) | spike S1, S7 |
| `apps/ui` | React + Vite + TanStack Query + Radix + i18next; khung F16, màn Sessions (F01, F03, F04), Projects + Settings (F12), hộp thoại Session mới (F02) | rỗng |
| `apps/cli` | `aidev-cli run` headless (F02 AC-02-08, test kịch bản) | rỗng |
| `workflows/` | `chat.yaml` built-in | — |

Store: migration 001 tạo các bảng Phase 1 dùng (`projects`, `sessions`, `step_runs`, `agent_turns`, `events` có `key_id`,
`hash_prev`, `hash`, `mac` + trigger chỉ-ghi-thêm, `workflow_snapshots`, `leases`, `settings`, `schema_meta`) đúng cột của
02 §10.1. Bảng của Phase 2+ thêm bằng migration sau.

## 4. Luồng việc và làn sóng

Mỗi luồng = một session Claude, một worktree, branch `p1/<luồng>/<T-id>-<slug>`, **mỗi task một PR** (03 §3 bước 5).
Phiên điều phối (phiên này) giữ thứ tự merge, duyệt đổi contract, gỡ xung đột; không tự viết task của luồng khác.

### Làn 0 — Nền (phải xong trước; 4 luồng song song, tách thư mục)

| Luồng | Task | Thư mục được sửa |
|---|---|---|
| **N-a** contracts + lõi kernel | T-04-01, T-04-02, T-04-03, T-02-01, T-16-04, rồi T-04-06 (sau N-b), T-04-07 | `packages/contracts/**`, `packages/kernel/src/{index.ts,events/**}`, `packages/engine-host/**` |
| **N-b** store | T-04-04, T-04-05 | `packages/adapters/store/**`, `.dependency-cruiser.cjs` (1 quy tắc) |
| **N-c** desktop | T-16-01, rồi T-16-02 (sau T-04-07) | `apps/desktop/**`, `.github/workflows/e2e.yml`, xoá `spikes/s1-*` khi chuyển xong |
| **N-d** UI nền + i18n | T-16-03, T-12-11 | `apps/ui/**` (khung trống), `scripts/i18n-check.ts`, `docs/glossary.md` |

**Mốc M0 (đóng băng contract v1):** `contracts/api` có đủ command / query / topic của Phase 1; migration 001; engine-host
chạy được headless; app đóng gói mở cửa sổ UI trống nói chuyện được với engine (`ping`); E2E smoke xanh trên CI.
Thêm **toàn bộ dependency** của Phase 1 trong làn 0 (react, vite, i18next, @tanstack/react-query, radix, better-sqlite3…)
để các luồng sau không cùng sửa `pnpm-lock.yaml`.

### Làn 1 — Song song (6 luồng)

| Luồng | Feature | Task | Thư mục được sửa |
|---|---|---|---|
| **A** engine: phiên + chat | F04, F06-P1, F02/F03 phía engine | T-04-08…T-04-19, T-06-01…T-06-07, T-02-04, T-03-04 | `kernel/src/{session,scheduler,runner,budget,recover,guard,views/chat}/**`, `packages/steps/**`, `workflows/**`, `apps/cli/**` |
| **B** engine: project + cài đặt | F12, F01/F02 phía engine | T-12-01…T-12-05, T-12-10, T-12-12, T-01-01, T-02-02 | `kernel/src/{project,settings,agents,diagnostics,views/tree,workflow-catalog}/**`, `packages/adapters/git/**` (chỉ thêm hàm kiểm repo) |
| **C1** UI khung | F16 (renderer) | T-16-05…T-16-09, T-16-13 | `apps/ui/src/shell/**`, `apps/ui/src/locales/*/f16.json` |
| **C2** UI màn Sessions | F01, F03, F04 (UI) | T-01-02…T-01-06, T-03-01…T-03-03, T-04-20…T-04-23 | `apps/ui/src/screens/sessions/**`, `locales/*/{f01,f03,f04}.json` |
| **D** UI Projects, Settings, Session mới | F12, F02 (UI) | T-12-06…T-12-09, T-02-03 | `apps/ui/src/screens/{projects,settings}/**`, `apps/ui/src/dialogs/new-session/**`, `locales/*/{f12,f02}.json` |
| **E** desktop | F16 (main) | T-16-10, T-16-11, T-16-12 | `apps/desktop/**` |

UI (C1, C2, D) làm trên **engine giả** (`apps/ui/src/dev/fake-engine.ts`, chỉ dựa `contracts`) cho tới khi A/B merge; mốc M2
chuyển sang engine thật. C2 và D bắt đầu sau khi T-16-05 (bố cục khung) merge.

### Làn 2 — Tích hợp và nghiệm thu (1–2 luồng)
T-16-14 (E2E tiêu chí thoát + ảnh chụp VI/JA), T-16-15 (trace-check strict cho phạm vi Phase 1), test hiệu năng
(AC-01-09, AC-03-03), Owner duyệt `docs/glossary.md` với người dùng tiếng Nhật (F12 §8), demo trên Windows.

```
Làn 0:  N-a ──┬──────────── T-04-06 ── T-04-07 ──┐
        N-b ──┘ (store)                           ├─ M0: đóng băng contract v1
        N-c ── T-16-01 ─────────────── T-16-02 ───┤
        N-d ── T-16-03, T-12-11 ──────────────────┘
Làn 1:  A ─────────────────────────────┐
        B ─────────────────────────────┤ M1: chat chạy headless (aidev-cli, provider-fake + Claude thật)
        C1 ── T-16-05 ─┬───────────────┤
        C2 ────────────┘ (fake engine) ├─ M2: UI nối engine thật
        D  ────────────┘               │
        E  ────────────────────────────┘
Làn 2:  E2E tiêu chí thoát · trace strict P1 · hiệu năng · glossary · demo  → M3: thoát Phase 1
```

## 5. Phần dùng chung: ai giữ, đổi thế nào

| Phần | Chủ | Quy tắc |
|---|---|---|
| `contracts/**` | N-a (làn 0), phiên điều phối (làn 1–2) | Sau M0 chỉ đổi bằng PR riêng `T-xx-yy: contracts …` (mức 2, Owner duyệt); luồng cần đổi thì đề xuất, không tự sửa trong PR feature |
| Migration DB | N-b (001), phiên điều phối cấp số | Số migration cấp trước; không hai luồng cùng tạo `002` |
| `kernel/src/index.ts` | N-a | Làn 0 tạo sẵn `export * from './<module>/index.ts'` cho mọi module Phase 1 (thư mục trống), luồng sau không sửa file này |
| `engine-host` (đăng ký handler) | N-a | Mỗi module kernel xuất `register<Module>Handlers(router)`; engine-host gọi theo danh sách tạo sẵn ở làn 0 |
| Chuỗi i18n | mỗi luồng UI một namespace | Tách `locales/<lang>/<feature>.json` (T-12-11); không ai sửa file của namespace khác |
| Bảng phím tắt | N-a (T-16-04) | Phím theo vùng của F01/F02/F04 khai báo luôn trong T-16-04 để test trùng (AC-16-08) có đủ dữ liệu |
| `pnpm-lock.yaml` | làn 0 | Thêm dependency sau M0 = PR riêng nhỏ, merge trước task cần nó |
| Danh sách màn (router) | C1 | T-16-03 tạo sẵn 7 màn rỗng trong `screens/registry.ts`; C2, D chỉ điền thư mục màn của mình |

Quy tắc merge: rebase lên `main` trước khi mở PR; CI xanh mới merge; xung đột ở file của luồng khác → dừng, báo phiên
điều phối. Mọi PR tiêu đề `T-xx-yy: …` và có test tên chứa AC/INV (03 §2).

## 6. Rủi ro

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Hầu hết PR là **mức 2** (contracts, kernel, providers, migration, CI) → chờ Owner duyệt | Song song nhiều luồng nhưng nghẽn ở khâu duyệt | Owner duyệt theo lô mỗi ngày; luồng UI (mức 1) chạy được trong lúc chờ; bật Approver shadow sớm |
| Branch protection, CODEOWNERS chưa bật | Merge vượt cổng | Việc của Owner trước làn 1 (§7) |
| Engine giả của UI lệch engine thật | Sửa lại ở M2 | Engine giả sinh dữ liệu qua schema zod của `contracts` (parse cả hai chiều); test UI chạy lại với engine thật ở M2 |
| Repo public: mọi commit công bố ngay | Lộ fixture / thông tin | secret-scan bắt buộc; fixture qua `sanitize()` |
| E2E chat cần agent trả lời mà CI không có tài khoản Claude | Không kiểm được tiêu chí thoát | `provider-fake` phát lại fixture Claude thật trong bản đóng gói E2E (§8 Q6) |
| `kernel` vượt 4 000 dòng (01 §3.2) | Phải ADR | Đo trong `size-check` mỗi PR |

## 7. Việc của Owner trước làn 1
1. Duyệt kế hoạch này, bảng `ac-scope.md` và các câu hỏi §8.
2. Điền `.github/CODEOWNERS` (`@muilb`) và bật branch protection cho `main` (03 §5: không bỏ qua cổng).
3. (Tuỳ chọn) đặt secret cho Approver shadow để đo tỉ lệ trùng ngay từ PR đầu của Phase 1.

## 8. Câu hỏi cần Owner / phiên spec quyết

| # | Câu hỏi | Đề xuất |
|---|---|---|
| Q1 | 03 §6 giới hạn **WIP ≤ 2 feature** `in_progress`; kế hoạch song song làm 7 feature cùng lúc (F16, F01, F02, F03, F04, F06, F12) | Phase 1 tính WIP theo **nhóm "walking skeleton"** (một mục), coi là change request #1/3 của phase. Phương án khác: giữ WIP 2 và chạy tuần tự F04+F06 → F16+F12 → F01+F02+F03 (chậm hơn khoảng gấp đôi) |
| Q2 | F16, F01 không chia AC theo phase; F02, F03, F12 chia theo R | Duyệt bảng `ac-scope.md` |
| Q3 | Package `adapters/store` có trong ADR-005 ("adapter store") nhưng không có trong danh sách package của 01 §3 | Phiên spec thêm `adapters/store/` vào 01 §3 (sửa nhỏ, khớp ADR đã accepted) |
| Q4 | F04 R9 / AC-04-10 (budget chat, hỏi tăng) là Phase 1, nhưng F12 R9 (đặt budget, trần) là Phase 2 | Phase 1 dùng trần mặc định cấp app (giá trị cố định trong `settings`), chưa có UI sửa; hộp "tăng / kết thúc" có ở Phase 1 |
| Q5 | Kế hoạch cần vài lệnh API chưa có trong 02 §11 / mục 6 của feature: `project.files` (F04 R4 gợi ý `@`), `chat.setAgent` (F04 R6 đổi provider / model), `agent.testModel` (F12 R6 "Kiểm tra model"), `settings.get` | Phiên spec thêm 4 lệnh này vào 02 §11 và mục 6 của F04 / F12; T-04-24 chờ tới khi có |
| Q6 | E2E tiêu chí thoát cần agent trả lời trong CI | Bản đóng gói E2E (đã khác bản phát hành ở fuse inspect, ADR-008) nhận biến `AIDEV_E2E_PROVIDER=fake` + đường dẫn fixture; bản phát hành bỏ qua biến này (test kiểm). Cần Owner đồng ý vì là đường test trong binary |
| Q7 | Chọn thư mục project (F12 R1) cần hộp thoại OS ở main, ngoài `EngineApi` | Bridge riêng của desktop `window.aidev.dialog.pickFolder()` (main xử lý, không qua engine); ghi vào plan F16, không cần đổi 02 |
| Q8 | Màn Workflows (F16) ở Phase 1: F05 ghi "Phase 1–2: chỉ đọc", README §5 xếp F05 vào Phase 3 | Phase 1: màn Workflows hiện danh sách built-in qua `workflow.list` (dùng chung F02), không nhận AC nào của F05 |
| Q9 | trace-check `--strict` | Thêm `--scope docs/plans/phase1/ac-scope.md` (T-16-15): strict cho AC Phase 1 + INV áp dụng (01–05, 09–13); bật ở cuối làn 2; strict toàn bộ khi mọi feature `done` |
| Q10 | Keyring HMAC (ADR-007) và chuỗi hash của `events` thuộc F13 (Phase 2) nhưng event được ghi từ Phase 1 | Làm phần **ghi** (hash + MAC, `key_id`) ở Phase 1 (T-04-06, T-16-12); màn Audit / verify ở Phase 2 |

## 9. File trong thư mục này

| File | Nội dung |
|---|---|
| [`ac-scope.md`](ac-scope.md) | AC Phase 1 / AC dời, theo feature |
| `Fxx/plan.md` | Module, interface, dữ liệu, test, rủi ro (03 §4.3) |
| `Fxx/tasks.md` | Bảng `T-xx-yy \| mô tả \| AC \| phụ thuộc \| luồng \| trạng thái` |

Feature: [F04](F04/plan.md) · [F06](F06/plan.md) · [F16](F16/plan.md) · [F01](F01/plan.md) · [F02](F02/plan.md) · [F03](F03/plan.md) · [F12](F12/plan.md).
