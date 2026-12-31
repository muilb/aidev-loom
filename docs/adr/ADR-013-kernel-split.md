# ADR-013 — Tách `kernel` thành lõi + package dịch vụ, ngân sách LOC theo từng package
Trạng thái: accepted (Owner duyệt 2026-12-15 trong chat Claude Duet: trần lõi 4 000, `service-views` mức 1); §4 (bảng trần và đoạn "Phase 2 trong lõi") superseded by [ADR-014](ADR-014-core-cap-6000.md) (Owner duyệt 2026-12-15; hiệu lực khi PR #152 merge); §5 (mức rủi ro) sửa bởi [ADR-035](ADR-035-session-views-split.md)      Ngày: 2026-12-15

Nguồn: ADR-012 §Quyết định 2–3; 01 §3, §3.1, §3.2; README §5; [kế hoạch Phase 2](../plans/phase2/README.md) §2 (G1, G2), §5, §6 (luồng N-a), §7.

## Bối cảnh
ADR-012 nâng trần `kernel` lên 6 000 dòng **chỉ cho Phase 1** và bắt buộc: trước khi viết code Phase 2 phải có ADR tách
`kernel` (ADR này), Owner duyệt, và PR tách đã merge (G2, luồng N-a).

Số liệu đo trên `main` @ `26a4671` (2026-12-15), đếm như `measure()` của `scripts/size-check.ts` (`.ts/.tsx` dưới
`packages/kernel/src`, không tính test): **5 490** dòng (kế hoạch Phase 2 ghi 5 465 ở `99e1a07`).

| Thư mục | Dòng | Thư mục | Dòng |
|---|---|---|---|
| `runner` | 1 321 | `agents` | 301 |
| `project` | 661 | `workflow-catalog` | 221 |
| `events` | 538 | file gốc (`index.ts`, `services.ts`, `provider-registry.ts`) | 170 |
| `session` | 506 | `settings` | 170 |
| `guard` | 499 | `scheduler` | 141 |
| `views` (`tree` 231, `chat` 218) | 449 | `budget` | 88 |
| `diagnostics` | 373 | `recover` | 52 |

Phụ thuộc thật giữa các thư mục (đọc import):
- Code lõi (`src`) không import module dịch vụ nào. Test của lõi có hai chỗ import: `test/helpers/fake-repo.ts` dùng
  type của `project` (`GitIdentity`, `RepoInspection`, `RepoInspector`), `test/inv10-ui-only.test.ts` dùng
  `registerSettingsHandlers`; bước 5 dời cả hai ra khỏi lõi. `session/runtime.ts` đã dùng **port**: `WorkflowLookup`, `ProjectLookup`,
  `AgentResolver`, `RuntimeSettings`; `engine-host` nối bản cài đặt lúc khởi động (`attachRuntime`). `ProviderRegistry`
  nằm ở file gốc và được lõi dùng.
- Module dịch vụ import lõi: `views/tree` → `session/repo` (`failInfo`); `views/chat` → `runner` (`sessionEngine`,
  `readSnapshot`, `chatState`, `writeChatState`), `session` (`runtimeOf`, `requireSessionRow`), `guard`
  (`createToolGuard`); `diagnostics` → `runner/transcript` (`listTurnFiles`); `agents`, `workflow-catalog` →
  `provider-registry`.
- Module dịch vụ import nhau: `agents` → `settings`; `workflow-catalog` → `agents`, `settings`; `diagnostics` →
  `settings`; `views/tree` → `project` (`createProjectStore`, `healthOf`).
- Ngoài `kernel`, chỉ `engine-host` (composition root), `steps` và `providers/provider-testkit` dùng `@aidev/kernel`.
  `steps` chỉ dùng type của lõi (`StepType`, `StepContext`, `AgentTurnRequest`…); `provider-testkit` dùng
  `createProviderRegistry` (ở lại lõi). `engine-host` gọi mọi `register*Handlers` và
  `createProjectService`, `createSettingsStore`, `createWorkflowCatalog`, `resolveAgent`.

Phần lớn `views/chat` không phải read model: `chat.setAgent` ghi trạng thái step run và event `chat_agent_changed` trong
một transaction (INV-03); `project.files` dùng guard đường dẫn và runtime. Chỉ `chat.list` là read model.

## Phương án
1. **Một package dịch vụ chung** (`@aidev/services`, khoảng 2 040 dòng).
   - Ưu: một lần chuyển, ít file cấu hình.
   - Nhược: chỉ dời khối lớn sang chỗ khác; một trần chung; các luồng Phase 2 (C project, F agents, G views, H memory)
     cùng sửa một package.
2. **Mỗi module ứng viên của ADR-012 một package** (6 package, sau này thêm memory), lõi giữ phần chat ghi trạng thái.
   - Ưu: khớp ranh giới luồng Phase 2 (§6 kế hoạch: C → `project`, F → `agents`, G → `views`, H → memory); mỗi package
     có trần và chủ riêng; dependency-cruiser ép được hướng phụ thuộc giữa các package. Repo đã quen mô hình nhiều
     package nhỏ (`providers/*`, `adapters/*`).
   - Nhược: 6 bộ `package.json` / `tsconfig.json`; `settings` (170 dòng) là package rất nhỏ.
3. **Gom theo miền thành 3 package** (`project`; `settings` + `agents` + `workflow-catalog`; `views` + `diagnostics`).
   - Ưu: ít package hơn phương án 2.
   - Nhược: gom các phần không liên quan (`diagnostics` che secret đi cùng read model UI); luồng F và luồng U2 / F05 cùng
     sửa một package; trần mỗi package khó giải thích.

## Quyết định
(Owner duyệt 2026-12-15.) Chọn **phương án 2**.

### 1. Lõi `@aidev/kernel` (`packages/kernel`)
Giữ: `events`, `session`, `runner`, `scheduler`, `guard`, `budget`, `recover`, file gốc (`services.ts`,
`provider-registry.ts`, `index.ts`), và phần chat ghi trạng thái của `views/chat` chuyển thành thư mục `chat/`
(`chat.setAgent`, `project.files`, handler đăng ký bằng `registerChatHandlers`, đổi tên từ `registerChatViewHandlers`; `chat.list` đăng ký ở `service-views`). Phase 2 thêm vào lõi theo ADR-012:
decider, approval, phần runner đầy đủ, cùng các **port** mà package dịch vụ cài đặt.

Sau khi tách: khoảng **3 452** dòng (runner 1 321, events 538, session 506, guard 499, file gốc 170, scheduler 141,
chat 137, budget 88, recover 52).

API công khai của lõi chỉ qua `@aidev/kernel` (`exports["."]`). Thêm `failInfo` (hàm thuần của `session/repo`) vào
export. Không export `writeChatState` hay hàm ghi trạng thái khác cho package dịch vụ.

### 2. Package dịch vụ (`packages/services/<tên>`, tên npm `@aidev/service-<tên>`)

| Package | Lấy từ | Dòng hiện tại | Phụ thuộc được phép (ngoài `contracts`, `kernel`) |
|---|---|---|---|
| `@aidev/service-settings` | `settings` | 170 | — |
| `@aidev/service-project` | `project` | 661 | — |
| `@aidev/service-agents` | `agents` | 301 | `service-settings` |
| `@aidev/service-workflow-catalog` | `workflow-catalog` | 221 | `service-agents`, `service-settings` |
| `@aidev/service-diagnostics` | `diagnostics` | 373 | `service-settings` |
| `@aidev/service-views` | `views/tree`, `views/chat/list` (`chat.list`) | 312 | `service-project` |
| `@aidev/service-memory` | mới (F15, luồng H) | — | do plan F15 chốt, Owner duyệt |

Package dịch vụ xuất `register<Module>Handlers(router)` và các factory như hiện nay; `engine-host` vẫn là nơi duy nhất
nối chúng với lõi (qua `KernelRuntime` và danh sách registrar). `@aidev/service-memory` cài đặt các interface memory của
ADR-011 (`MemorySource`, `MemoryIndex`, `RetrievalStrategy`, `Consolidator`); interface vẫn khai báo ở `contracts` /
`kernel` (01 §3.1). Phần này sửa câu "memory nằm trong `kernel`" của 01 §3 và ADR-011 (phương án 3) ở mức vị trí package, không đổi
hành vi.

Bảng `sessions` vẫn do lõi sở hữu. `service-views` chỉ được ghi các cột hiển thị (`title`, `pinned`, `archived`) như
`session.rename / pin / archive` hiện nay, và gọi lõi qua `SessionPort` khi cần huỷ session. Trạng thái và event miền
chỉ lõi ghi.

Phạm vi của `service-views` (điều kiện để nó ở mức 1, §5): chỉ query / read model và ba cột hiển thị ở trên. Không đặt
vào `service-views` phần nào ghi file, đọc hay che secret, xoá dữ liệu hoặc ghi event, ví dụ các phần Phase 2 của F13:
xác minh chuỗi (R4), xuất JSONL kèm transcript đã che secret (R6), giữ và dọn dữ liệu (R9). Plan F13 (G3) đặt các phần
đó ở lõi hoặc ở một package dịch vụ mức 2; package mới cần trần theo §4 (ADR mới). Phần read model của màn Audit (lọc,
liệt kê, báo cáo usage) vẫn ở `service-views`.

### 3. Hướng phụ thuộc (dependency-cruiser ép)

```
contracts ◀── kernel (lõi) ◀── services/* ◀── engine-host ◀── apps/cli
                  ▲   ▲                            ▲
                  │   └── steps ───────────────────┤
                  └── adapters/*, providers/* ─────┘
```

ADR-012 §Quyết định 2 ghi "package dịch vụ phụ thuộc lõi qua port". ADR này hiểu là: package dịch vụ chỉ dùng API
công khai `@aidev/kernel` (port, type và vài hàm thuần như `failInfo`, `listTurnFiles`); lõi gọi tới phần dịch vụ chỉ
qua port do `engine-host` nối.

Quy tắc mới trong `.dependency-cruiser.cjs` (áp cho cả test, như `kernel-only-contracts` hiện nay):
- `kernel-no-services`: `packages/kernel/` không import `packages/services/`.
- `services-no-upper`: `packages/services/` không import `steps`, `engine-host`, `adapters`, `providers`, `apps`.
- `services-kernel-public-only`: `packages/services/` chỉ tới `packages/kernel/src/index.ts` (không import sâu vào
  file nội bộ của lõi); test được dùng thêm `packages/kernel/test/helpers/`.
- `services-dag`: package dịch vụ chỉ import package dịch vụ khác có trong cột "Phụ thuộc được phép" ở bảng §2
  (`no-circular` vẫn chặn vòng).
- `steps-no-concrete`, `adapters-no-upper`, `providers-no-upper` thêm `packages/services/` vào danh sách cấm: các
  package đó vẫn chỉ biết lõi.
- `no-http-outside-decision-jev` và luật ESLint cấm `fetch` mở rộng sang `packages/services/`.

### 4. Ngân sách LOC

| Package | Trần | Ghi chú |
|---|---|---|
| `kernel` (lõi) | **4 000** | Mục tiêu ADR-012; còn khoảng 550 dòng cho Phase 2 |
| `service-project` | 1 200 | Phase 2: tin cậy lại INV-21, ràng buộc nhóm |
| `service-views` | 1 000 | Phase 2: read model màn Audit (F13, chỉ query), thay đổi / kiểm tra (F03) |
| `service-agents` | 700 | Phase 2: Codex, `readScope`, `allowUnscopedProviders` |
| `service-workflow-catalog` | 600 | Phase 2: workflow project, F05 R1 / R5 |
| `service-diagnostics` | 600 | Ít thay đổi ở Phase 2 |
| `service-settings` | 500 | Phase 2: cài đặt policy, budget, Jev |
| `service-memory` | 2 000 | Giá trị khởi đầu; plan F15 có thể đề xuất lại bằng ADR |

Quy tắc:
- `scripts/size-check.ts` thay `KERNEL_LOC_BUDGET` bằng bảng `PACKAGE_LOC_BUDGETS` (đường dẫn package → trần), đếm như
  `measure()` hiện nay. Vượt trần → fail, thông báo trỏ tới ADR-013.
- Thư mục dưới `packages/services/` không có trong bảng → fail. Package dịch vụ mới phải thêm trần trong cùng PR tạo nó;
  trần đó theo ADR này hoặc một ADR mới.
- Khi một package đạt **90 %** trần, `size-check` in cảnh báo (không fail) để phiên điều phối đưa vào plan kế tiếp.
- Không nâng trần nào nếu chưa có ADR (giữ ADR-012 §Quyết định 3, áp cho mọi package trong bảng).
- **Phase 2 trong lõi:** chỗ trống khoảng 550 dòng là ít so với phần lõi của Phase 2 (runner đầy đủ, decider, approval,
  guard script). Ước lượng thô (suy luận, chưa có plan): phần này có thể cần hơn 1 000 dòng. Vì vậy mỗi `plan.md` Phase 2
  chạm lõi (G3, Owner duyệt) phải ghi số dòng dự kiến thêm vào lõi. Phiên điều phối giữ tổng dự kiến (số `pnpm size`
  trên `main` cộng số dòng của các plan đã duyệt mà chưa merge) và ghi tổng đó vào plan khi trình Owner. Nếu tổng vượt 4 000, plan đó đề xuất tách tiếp (ví
  dụ: lõi chỉ giữ port + điều phối của approval / decider, phần cài đặt sang package dịch vụ) hoặc ADR nâng trần, và
  quyết định ở bước plan, không ở PR feature (Owner chốt Q1, xem §Quyết định của Owner).

### 5. Không nới các cổng khác khi dời code
Code dời ra khỏi `packages/kernel/` không được mất cổng đang có, trừ một ngoại lệ Owner chốt (Q2):
- **Mức rủi ro:** `scripts/risk-level/rules.ts` thêm `^packages/services/(?!views/)` vào mức 2 và
  `^packages/services/views/` vào mức 1; `CODEOWNERS` thêm từng package dịch vụ trừ `/packages/services/views/`.
  Các quy tắc chung vẫn áp cho `service-views`: file có `guard` / `policy` trong đường dẫn, migration, diff > 400 dòng,
  xoá test… vẫn lên mức 2. PR tách (G2) vẫn là mức 2 vì đường dẫn cũ nằm trong `packages/kernel/`.
- **Coverage:** `vitest.config.ts` thêm ngưỡng 85 % dòng cho `packages/services/*/src/**` như `packages/kernel/src/**`
  (03 §5). Quy tắc tự nâng lên mức 2 khi "coverage `kernel` giảm" (03 §11.2) áp cho cả package dịch vụ (hiện
  `risk-level` nhận cờ `--coverage-dropped`, CI chưa tự tính; việc nối cờ này không thuộc PR tách).
- Giới hạn file 400 dòng / hàm 80 dòng của ESLint áp như cũ.

## Các bước chuyển (PR của luồng N-a, G2)
Một PR code, không đổi hành vi (cùng API, cùng event, cùng DB). PR này sửa nhiều file hơn bảng luồng N-a ở kế hoạch
Phase 2 §6 (`pnpm-workspace.yaml`, `engine-host`, `pnpm-lock.yaml`, cấu hình ESLint / Vitest, `risk-level`,
`CODEOWNERS`); không đụng luồng nào vì N-b và các luồng code Phase 2 chỉ bắt đầu sau khi N-a merge (§6, §8 kế hoạch).
PR tách **không sửa spec** (`docs/v2`, `docs/adr`, kế hoạch), theo 03 §7; phần tài liệu ở bước 7 là PR riêng của phiên
spec. Thứ tự:
1. `pnpm-workspace.yaml` thêm `packages/services/*`. Tạo 6 package: `package.json` (`private`, `type: module`,
   `exports["."]` → `./src/index.ts`, `dependencies` gồm `@aidev/contracts`, `@aidev/kernel` và package dịch vụ được
   phép), `tsconfig.json` như `packages/kernel`.
2. `git mv` từng module sang `packages/services/<tên>/src/`; đổi import nội bộ `../x` thành `@aidev/kernel` hoặc
   `@aidev/service-<tên>`. Tách `views/chat`: `set-agent.ts`, `files.ts` sang `kernel/src/chat/`; `list.ts` sang
   `service-views`. Lõi export thêm `failInfo`.
3. `kernel/src/index.ts` bỏ export của module đã dời; mô tả trong `package.json` của `kernel` cập nhật.
4. `engine-host`: import registrar và factory từ package dịch vụ, thêm dependency. Danh sách registrar giữ thứ tự hiện
   nay (runtime gắn trước, `registerRecoverHandlers` chạy `recover()` lúc đăng ký).
5. Test: dời test của từng module sang `packages/services/<tên>/test/` (`chat-list.test.ts` sang `service-views`;
   `chat-set-agent.test.ts`, `project-files.test.ts` ở lại lõi). `helpers/fake-repo.ts` (dùng type của `project`) dời
   sang test của `service-project`; `inv10-ui-only.test.ts` (dùng `registerSettingsHandlers`) dời sang test của
   `service-settings`, để `kernel-no-services` cũng đúng cho test của lõi. `package.test.ts` của lõi cập nhật danh sách
   export. Helper dùng chung còn lại giữ ở `packages/kernel/test/helpers/` (thêm `index.ts`), xuất qua
   `exports["./testing"]` của `@aidev/kernel`; dependency-cruiser cấm file
   không phải test import entry này.
6. Cổng: `size-check` (bảng trần, cảnh báo 90 %) + test cổng; `.dependency-cruiser.cjs` (§3); ESLint (`fetch`);
   `vitest.config.ts` (coverage); `risk-level` + test; `CODEOWNERS`; `pnpm-lock.yaml`.
7. Tài liệu, PR riêng của phiên spec (mức 2, Owner duyệt), merge cùng lúc với PR tách: 01 §3 cây package, §3.1 sơ đồ
   phụ thuộc, §3.2 bảng ngân sách; 03 §5 (coverage và LOC theo package) và §11.2 (`services/*` mức 2, riêng
   `services/views` mức 1; quy tắc "coverage giảm" áp cho package dịch vụ); `docs/v2/README.md` §5; kế hoạch Phase 2 §5
   (tên package) và §6 (danh sách file của N-a); ADR-012 chuyển trạng thái sang `superseded by ADR-013`.
8. Kiểm: `typecheck`, `lint`, `test` (gồm `engine-host` wiring, E2E Phase 1 trong CI), `pnpm deps`, `pnpm size` xanh;
   kết quả `pnpm size` in trần mới của từng package.

## Hệ quả
- Lõi quay về dưới 4 000 dòng; mỗi luồng Phase 2 sửa package của mình, ít xung đột import hơn sau khi N-a merge.
- PR tách chạm import của gần như mọi luồng, nên làm một mình ở làn 0 (kế hoạch Phase 2 §8).
- 01 §3.1 có thêm một tầng (`services/*`) giữa lõi và `engine-host`; ranh giới "chỉ `engine-host` biết cài đặt cụ thể"
  giữ nguyên.
- ADR-012 hết hiệu lực về con số 6 000 khi PR tách merge (trạng thái `superseded by ADR-013`, bước 7); quy tắc "không nâng trần khi chưa có ADR" chuyển sang ADR này.

## Quyết định của Owner (2026-12-15)
Owner (Lê Bá Mùi) trả lời trong chat Claude Duet: "4000, giảm xuống 1".
- **Q1 — Trần lõi cho Phase 2:** giữ **4 000**. Mỗi plan Phase 2 chạm lõi ghi số dòng dự kiến; nếu tổng vượt 4 000 thì
  quyết định tách tiếp hoặc ADR nâng trần ở bước plan. Không chọn đặt ngay 5 000.
- **Q2 — Mức rủi ro của package dịch vụ:** `service-views` (read model, không có guard / secret; phạm vi giới hạn ở §2)
  xuống **mức 1** để giảm hàng chờ duyệt của Owner. Các package dịch vụ còn lại giữ **mức 2** như khi còn trong `kernel`.
