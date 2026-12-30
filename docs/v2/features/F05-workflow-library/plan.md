# F05 — Thư viện và editor workflow: plan (Phase 2 §1–§11, Phase 3 §12)

Liên quan: [kế hoạch Phase 2](../../../plans/phase2/README.md) §4 (Q5), §6 (luồng `U2`, sóng 2b), §10; [ADR-013](../../../adr/ADR-013-kernel-split.md)
(package `service-workflow-catalog`). Chạm `contracts` (qua M0) và package dịch vụ mức 2 → Owner duyệt (03 §3).

Phase 1 màn Workflows chỉ là trang giữ chỗ ("có ở phase sau"); hộp thoại Session mới (F02) đã dùng `workflow.list`,
`workflow.preview` với nguồn `built-in`. Phase 2 làm màn Workflows **chỉ đọc** từ đầu: danh sách workflow built-in và
của project (R1), khung xem trước các bước (R5). Không có editor, nút Lưu, Nhân bản, Dry-run (Phase 3).

## 1. AC Phase 2

AC-05-09, AC-05-15 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

| AC | Nội dung ngắn | Phần engine | Phần UI |
|---|---|---|---|
| AC-05-09 | Xem trước `implement`: mũi tên `test ✕→ code`, bước `policy` tự chèn hiện mờ (R5) | `workflow.preview` trả `when`, `on_fail`, bước tự chèn | Khung xem trước |
| AC-05-15 | Màn Workflows hiện danh sách và xem trước của built-in và project; không có nút Lưu, Nhân bản, Dry-run | Nguồn `project` đọc từ commit cấu hình (R3, 02 §3.9), nhãn "ghi đè" | Màn Workflows, danh sách nhóm theo nguồn |

AC-05-08 (workflow **user** trùng `id` với built-in) ở Phase 3 (Owner chốt 2026-12-22): Phase 1 chỉ nạp nguồn `built-in`
(`WorkflowSourcePort.builtIns()` ở `kernel/src/workflow-catalog`), chưa đọc `<AIDEV_HOME>/workflows/`, và workflow user
chỉ sinh ra qua Nhân bản / Lưu (R2, R8) hoặc thư mục user (R10), đều thuộc Phase 3. Nhãn "ghi đè" giữa project và
built-in vẫn làm ở Phase 2 (R1), test gắn với AC-05-15. Phase 2 không đọc thư mục workflow của user (mục 10 câu 1).

## 2. Module chạm tới

| Module | Việc |
|---|---|
| `packages/adapters/git` (`config-read.ts`) | `readConfigTree` đọc thêm nội dung `.aidev/workflows/*.yaml` ở commit cấu hình (≤ 64 KB mỗi file, 02 §3.8 quy tắc 7), không đọc working tree |
| `packages/services/workflow-catalog` (`@aidev/service-workflow-catalog`, mức 2) | nguồn `project` qua port mới; gộp nguồn `built-in` < `project` (02 §3.9), gán nhãn ghi đè cho cả hai dòng; file sai schema hoặc major lạ bị bỏ qua kèm lý do (02 §3.9b); cache theo `(projectId, configSha)`; `workflow.preview` đủ DSL Phase 2 (`when`, `on_fail`, bước `policy` tự chèn) |
| `packages/engine-host` | nối port nguồn `project` từ `ConfigReader` hiện có (parse YAML ở engine-host, kernel không parse YAML, 01 §3.1) |
| `apps/ui/src/screens/workflows/` | màn chỉ đọc: sidebar danh sách nhóm theo nguồn, khung chính xem trước; ô đổi project của màn (hook khung của F16); engine giả `fake.ts` |
| `apps/ui/src/locales/{vi,ja}/f05.json` | namespace mới; thuật ngữ mới ("ghi đè", "tự chèn") thêm vào `docs/glossary.md` trong cùng PR |
| `apps/desktop/e2e/` | E2E màn Workflows; ảnh chuẩn `vi-workflows.png`, `ja-workflows.png` của `phase1-exit.e2e.ts` sinh lại |

`workflows/implement.yaml` (built-in Phase 2) do luồng A viết (kế hoạch §7); F05 chỉ đọc.

## 3. Interface mới (rút gọn)

```ts
// service-workflow-catalog: port nguồn project; engine-host cài bằng ConfigReader + parse YAML
export interface ProjectWorkflowSource {
  /** Commit cấu hình của branch base mặc định (lần fetch gần nhất, 02 §3.9); null = không có. Tách khỏi `read` để cache. */
  configSha(projectId: string): Promise<string | null>;
  /** Workflow dưới `.aidev/workflows/` ở đúng commit `sha`; `skipped` = file quá lớn, YAML lỗi. */
  read(projectId: string, sha: string): Promise<{ files: WorkflowFile[]; skipped: SkippedWorkflow[] } | null>;
}
export interface SkippedWorkflow {      // cùng dạng `skipped` của `workflow.list` (mục 5)
  file: string;
  reason: 'invalid' | 'unsupported_major' | 'duplicate_id' | 'too_large';
  message: string;
}
export interface WorkflowCatalogDeps {
  source?: WorkflowSourcePort;          // built-in (Phase 1)
  project?: ProjectWorkflowSource;      // mới
  projectInSessions?: boolean;          // danh mục: vắng = false; engine bật mặc định từ T-05-13, xem dưới
  onInvalid?: (file: string, reason: string) => void;
}
export interface CatalogEntry {
  workflow: Workflow;
  source: WorkflowSource;               // 'built-in' | 'project' ở Phase 2
  hash: string;
  file: string;
  overridden: boolean;                  // dòng này có cùng id với dòng ở nguồn khác (cả hai dòng)
  effective: boolean;                   // false = bị nguồn sau che
  configSha?: string;                   // commit đã đọc (nguồn project)
}
/** Gộp theo thứ tự nạp built-in < user < project; trả cả dòng bị che. */
export function mergeLayers(layers: CatalogEntry[][]): CatalogEntry[];
```

`projectInSessions`: `session.create` lấy workflow từ danh mục built-in, tra **trước** khi fetch và chốt base, nên chưa chạy
được workflow của project ở đúng commit cấu hình. Khi cờ này còn `false`, lời gọi của hộp thoại Session mới và CLI
(`workflow.list` không `includeShadowed`; `get` / `preview` không `source`) chỉ trả built-in, đúng bản session sẽ chạy; màn
Workflows (`includeShadowed: true`, có `source`) thấy đủ hai nguồn. Bật cờ trong cùng PR làm `session.create` chạy được
workflow của project: T-05-13 (#551) bật mặc định ở `startEngine`, sau khi làm xong §11.

Bước tự chèn: preview dùng **cùng một hàm** với runner (02 §3.8 quy tắc 6, `INV-08`), không tự viết lại logic chèn.
Đề xuất hàm thuần trong `contracts` (mục 5); nếu luồng A đặt ở lõi thì lõi export hàm đó qua `@aidev/kernel`.

## 4. Dữ liệu và migration

Không có bảng hay migration mới. Danh mục project giữ trong bộ nhớ, cache theo `(projectId, configSha)`; commit cấu hình
đổi (fetch mới) → nạp lại. Vị trí của màn (project của màn, workflow đang xem) lưu trong `ui.workflows` qua khung F16.

## 5. Contract cần ở M0

Luồng N-b làm: T-05-08 (phần API workflow dưới đây), T-16-32 (khoá `ui.workflows`); DSL Phase 2 thuộc T-06-10 (PR #148).

- DSL Phase 2 trong `WorkflowSchema` (02 §3): bước `check`, `approval`, `input`, `git.commit`, `git.pr`, `policy`…, trường
  `when`, `on_fail` (`stop` | `continue` | `{goto, max_attempts, feedback}`), `policy` cấp workflow.
- Hàm chèn bước tự động (chèn `policy` ngay trước `git.pr`, đánh dấu bước tự chèn) do T-08-08 (PR #148) viết trong lõi
  khi dựng snapshot; lõi export qua API công khai `@aidev/kernel`, `workflow.preview` gọi cùng hàm đó, không viết lại.
- `WorkflowPreviewSchema.steps[]` thêm `when: string | null` (chuỗi điều kiện như trong YAML) và
  `onFail: 'stop' | 'continue' | { goto: StepId; maxAttempts: number; feedback: 'findings' | 'none' }`. `auto` (đã có) =
  bước tự chèn.
- `WorkflowSummarySchema`: `overridden` đúng cho **cả hai** dòng trùng `id` (R1, AC-05-08); thêm `effective: boolean`
  (false = bị nguồn sau che).
- `workflow.list` input thêm `includeShadowed?: boolean` (mặc định false: hộp thoại F02 giữ hành vi cũ, chỉ thấy dòng có
  hiệu lực); output thêm `skipped?: { file: string; reason: 'invalid' | 'unsupported_major' | 'duplicate_id' | 'too_large';
  message: string }[]` (file workflow project bị bỏ qua, 02 §3.9b; hiện ở Phase 2, Owner chốt 2026-12-22, mục 10 câu 5).
- `workflow.get` / `workflow.preview` input thêm `source?: WorkflowSource` để xem dòng bị che (vắng = dòng có hiệu lực).
- `UiSettingsSchema` thêm `workflows: { projectId: Id | null; workflow: { source: WorkflowSource; id: WorkflowId } | null }`
  (F16 R4, R5; khoá `projectId` dùng chung khuôn với `ui.memory`, `ui.audit` của F16).

## 6. Số dòng dự kiến thêm vào lõi `kernel`

**0.** Phần engine của F05 nằm ở `service-workflow-catalog` (hiện 221 dòng, trần 1 000 theo ADR-014 §4, đã tính
phần F02 / F06 Phase 2 trong cùng package): F05 thêm khoảng 250 dòng; phần còn lại cho Phase 3 (editor, validate, lưu)
xem lại khi lập plan Phase 3. Hàm chèn bước tự động
nằm trong lõi, số dòng tính ở plan F08 (T-08-08).

## 7. Luồng và môi trường

- **UI** (`screens/workflows/**`, `f05.json`): luồng `U2`, sóng 2b, viết trên engine giả trước, nối engine thật ở M2.
- **Engine** (`service-workflow-catalog`, nối ở `engine-host`): luồng `U2`, bắt đầu sau khi các task của luồng A trong cùng
  package merge (T-02-07, T-06-26, T-06-33 của PR #148), để hai luồng không sửa package này cùng lúc (câu hỏi mở 6 của PR #147). Lý do: F05 thuộc sóng 2b theo bảng §6 (dòng
  `U2` ghi "F05 R1, R5"); `service-workflow-catalog` là package riêng, không nằm trong thư mục của luồng A; luồng A đang
  là đường găng tới M1 (runner, F06, `implement.yaml`), thêm việc F05 làm chậm M1. F05 chỉ cần từ luồng A hai thứ có
  sau M0 / M1: hàm chèn bước tự động (T-08-08, luồng C) và `implement.yaml` (T-06-35).
- **Adapter git** (`config-read.ts`): luồng `B` (chủ `packages/adapters/git/**`), việc nhỏ, không phụ thuộc phần khác của
  F05, làm được ngay trong sóng 2a.
- **Ảnh chuẩn E2E**: Ảnh chuẩn đổi thì thread Duet của chính task chạy `e2e.yml` với `update_screenshots` trên nhánh PR của task, tải artifact `e2e-screenshot-baselines`, xem từng ảnh VI/JA (không chữ tràn / cắt, JA không ra ô vuông) rồi commit vào cùng PR (cách làm ảnh chuẩn chung, Owner chốt 2026-12-15). Không có task `local` riêng.
- Không task nào cần tài khoản Claude / Codex / Jev thật.

## 8. Chiến lược test

- Unit `service-workflow-catalog` (coverage ≥ 85 %, ADR-013 §5): gộp nguồn (project ghi đè built-in → hai dòng
  `overridden`, dòng built-in `effective: false`); file sai schema, trùng id trong cùng nguồn, major lạ bị bỏ qua kèm lý
  do; cache đổi khi `configSha` đổi; `workflow.preview` của `implement.yaml` có `on_fail` của `test` trỏ `code`, `when`
  của `approve-plan`, bước `policy` `auto: true` ngay trước `pr` (AC-05-09 engine); preview của dòng bị che theo `source`.
- `adapters/git`: repo tạm, `.aidev/workflows/a.yaml` ở commit cấu hình khác working tree (sửa chưa commit) → đọc bản
  ở commit; file > 64 KB bị bỏ và báo.
- Component (Vitest + Testing Library, engine giả): nhóm theo nguồn, nhãn "ghi đè" kèm cảnh báo, mũi tên `✕→ code`,
  bước tự chèn mờ có chữ "tự chèn", không có nút Lưu / Nhân bản / Dry-run (AC-05-15), chuỗi VI / JA, bàn phím.
- E2E bản đóng gói (`windows-latest`): repo thử có `.aidev/workflows/`, màn hiện hai nhóm, xem trước `implement`
  (AC-05-09, AC-05-15); ảnh chụp VI / JA của AC-16-10 với nội dung mới.

## 9. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Preview lệch runner (hai nơi tự chèn `policy`) | Một hàm chèn dùng chung (mục 5), test so preview với bước runner tạo ra |
| PR UI đổi màn Workflows làm `phase1-exit.e2e.ts` đỏ (ảnh chuẩn cũ là trang giữ chỗ) | Chỉ T-05-04 đổi giao diện mặc định của màn (chưa chọn workflow); ảnh chuẩn sinh lại và commit **vào PR đó** trước khi merge (cách chung ở mục 7). T-05-05 không đổi giao diện lúc chưa chọn workflow |
| `scripts/risk-level` xếp mọi đường dẫn có chữ `policy` vào mức 2 (`rules.ts`) | Không đặt tên file / thư mục UI có chữ `policy` (ví dụ dùng `auto-step`) |
| Project chưa fetch hoặc không có remote | Dùng commit cấu hình theo 02 §3.9 (HEAD base local khi không có remote); đọc lỗi → nhóm project báo lỗi, built-in vẫn hiện |
| Ngân sách `service-workflow-catalog` (1 000, ADR-014, chung với F02 / F06) chật cho Phase 3 | Ghi số dự kiến (mục 6); `size-check` cảnh báo ở 90 %, plan Phase 3 xử lý |
| Hai luồng cùng sửa `engine-host` | Phần nối port nhỏ, phiên điều phối xếp thứ tự merge |

## 10. Câu hỏi mở cho Owner

1. **AC-05-08 ở Phase 3. Đã chốt (Owner 2026-12-22):** AC-05-08 làm ở Phase 3; Phase 2 không đọc thư mục workflow của
   user (`<AIDEV_HOME>/workflows/`).
2. **Màn Workflows khi chưa có project nào**: F16 R5 ghi "các màn theo project hiện trang trống có nút Thêm project", còn
   AC-05-15 cần danh sách built-in. Đề xuất: vẫn hiện nhóm built-in, nhóm project thay bằng dòng có nút "Thêm project".
3. **Nơi đặt hàm chèn bước tự động** (đã đóng): theo T-08-08 của PR #148, hàm nằm trong lõi; F05 chỉ gọi qua API công khai.
4. **`workflow.list` trả cả dòng bị che** bằng `includeShadowed` (đã chốt: Owner chọn phương án này khi merge PR #175,
   2026-12-16), để F02 không đổi. Phương án không chọn: luôn trả cả hai dòng và F02 lọc theo `effective`.
5. **File workflow project bị bỏ qua** (sai schema, major lạ; 02 §3.9b ghi UI hiện "cần aidev hỗ trợ …"). **Đã chốt (Owner
   2026-12-22):** hiện một dòng cảnh báo trong nhóm project ở Phase 2 (`skipped`); không có AC Phase 2 riêng.
6. **Nhãn "ghi đè" project – built-in** thuộc R1 nhưng AC-05-15 không nhắc; test gắn với AC-05-15. Owner đồng ý?
7. **Luồng của phần engine**: đề xuất `U2` (lý do ở mục 7); phương án khác: luồng A.
8. **Ảnh chuẩn. Đã chốt (Owner 2026-12-15):** theo cách chung: thread Duet của T-05-04 tự sinh và commit ảnh chuẩn vào
   cùng PR.

## 11. Đề xuất: `session.create` chạy workflow của project

Trạng thái: **Owner đồng ý hướng làm và cả 8 điểm ở §11.8** (2026-12-22; mục 8 đổi 2026-12-23, §11.9). Task: T-05-09 đến T-05-14. Chỉ là thiết kế, chưa có code. Dòng code
dẫn theo nhánh T-05-02 (PR #457, `f873432`); đường dẫn bỏ tiền tố `packages/`. Chỗ ghi *(suy luận)* là chưa chạy thử.

**Vì sao.** 02 §3.9 cho workflow project che built-in cùng `id`, đọc ở commit base của session. T-05-02 mới làm phần xem.
Session vẫn lấy workflow từ danh mục built-in riêng (`engine-host/src/runtime.ts:122`, `:130`), nên cờ `projectInSessions`
đang tắt.

**Tóm tắt đề xuất:** tra workflow bất đồng bộ ở đúng commit base đã chốt; tách cổng project thành "chốt base" và "kiểm";
workflow và `prompt_file` của project phải được dev tin cậy theo nội dung trước khi chạy; bật cờ ở task cuối.

### 11.1 Đường đi hiện tại

`session.create` và `session.fork` cùng đi qua `createSession` (`kernel/src/session/create.ts`):

| # | Bước | Chỗ | Cần workflow? |
|---|---|---|---|
| 1 | Tìm project | `create.ts:67` | không |
| 2 | Tra workflow, chỉ built-in, đồng bộ | `create.ts:69` | **tra ở đây, chưa có base** |
| 3 | Quy tắc 6, `project_required` | `create.ts:73`, `:76` | có |
| 4 | Vai trò (quy tắc 8), đọc `roles.yaml` ở commit cấu hình mặc định, **trước fetch** | `engine-host/src/roles.ts:30`, `:125` | có |
| 5 | Có worktree: fetch, chốt base, namespace, LFS | `create.ts:82`, `services/project/src/workspace-precheck.ts:65`–`:87` | chỉ cần biết có worktree không |
| 6 | Tin cậy lệnh, `requires`, ràng buộc, danh tính, `checks.yaml` | `services/project/src/gate.ts:106`–`:120` | có (`check`, bước ghi) |
| 7 | Tham số, budget, resolve agent | `create.ts:95`–`:101` | có |
| 8 | Snapshot: `prompt_file`, guard, ràng buộc, lệnh đã tin cậy, policy, plugin; chèn bước `policy` | `create.ts:103`, `kernel/src/runner/snapshot.ts:140`–`:157` | có |
| 9 | Ghi snapshot + session + event trong một transaction | `create.ts:118` | — |

Bước 6 và 8 đã đọc ở commit base (`configAt`, `create.ts:105`). Chưa đọc ở đó: workflow (2), vai trò (4), `roles.yaml` và
`restrict.providers` lúc resolve agent (7; `roles.ts:84`–`:89` không nhận commit).

Sau khi tạo, mọi chỗ đọc snapshot, không tra danh mục: `resume` (`resume.ts:26`), khôi phục sau khởi động lại
(`kernel/src/recover/index.ts:21`), tạo worktree lần đầu (`kernel/src/runner/workspace.ts:46`), scheduler
(`kernel/src/scheduler/index.ts:110`). Các đường này **không phải đổi** (INV-04).

### 11.2 Thứ tự mới

Có vòng lặp: phải đọc workflow mới biết có cần worktree, mà phải chốt base mới đọc đúng workflow. Gỡ bằng tra hai lượt:

1. Tìm project.
2. Fork, hoặc người dùng chọn `base`: chốt base trước (bước 4), rồi tra một lần ở đó. Còn lại: tra **tạm** ở commit cấu
   hình mặc định, không fetch.
3. Không có → `not_found`. Bản tạm không dùng worktree → giữ bản này, `configAt` = commit vừa đọc, bỏ qua bước 4.
4. `gate.pin`: fetch, chốt base, namespace, LFS.
5. Base khác commit đã đọc → **tra lại ở `baseSha`**. Không còn, hoặc không còn dùng worktree → `conflict` /
   `workflow_changed`.
6. So với bản đã xem trước (`expectedWorkflow {source, hash}`, tuỳ chọn) → lệch thì `conflict` / `workflow_changed`.
7. Kiểm trên bản cuối: 02 §3.8 (gồm quy tắc 8 với `roles.yaml` ở cùng commit), `project_required`, tham số.
8. `gate.check` ở cùng commit: tin cậy lệnh, **tin cậy workflow**, `requires`, ràng buộc, danh tính, `checks.yaml`.
9. Budget, resolve agent, snapshot (kể cả `prompt_file`) ở cùng commit, rồi transaction.

Thứ tự lỗi vẫn khớp 02 §13: ba lý do workspace đứng trước `trust_required`.

| Trường hợp | Cách xử lý |
|---|---|
| `workspace: none` | Không fetch như nay. `configAt` là commit cấu hình mặc định, chốt một lần, dùng cho mọi nguồn của snapshot. Người dùng có chọn `base` thì chỉ giữ commit, không tạo worktree |
| Chat | `id: chat` luôn là built-in (11.4), không đọc git để tra workflow |
| Không project | Chỉ built-in |
| Project không remote, base local | Base = HEAD branch local (02 §3.9). Đọc git lỗi → báo lỗi, không âm thầm dùng built-in |
| Fork | Tra ở commit nguồn (F10 R8). `id` có thể ra bản khác bản nguồn đã chạy; tin cậy theo nội dung vẫn áp |
| File project hỏng, trùng `id` built-in | Theo 02 §3.9b: bỏ qua file, bản có hiệu lực là built-in. Bước 6 chặn nếu người dùng đã xem trước bản khác |
| "Chạy lại" | Là session mới: tra lại, không lấy snapshot cũ |
| Tiếp tục, khởi động lại | Theo snapshot |
| `aidev-cli run` | `workflow.get` (`apps/cli/src/run.ts:121`) đã trả `source`, `hash` → gửi kèm `expectedWorkflow`. CLI không có lệnh tin cậy (INV-10, Q5-F06-5) nên workflow project chưa tin cậy trong `AIDEV_HOME` của CLI thì dừng ở `trust_required` |

### 11.3 Thay đổi lõi

| Phương án | Lõi *(ước lượng)* | Nhận xét |
|---|---|---|
| **A. `WorkflowLookup` bất đồng bộ, nhận commit; tách `gate.prepare` thành `pin` + `check`** | +45 đến +60 | Thứ tự nằm một chỗ, test được bằng port giả; fork dùng chung; lõi không biết git |
| B. Cổng project tự tra workflow, trả `{entry, pin}` | +15 đến +25 | Hai đường tra (có / không có project). Đẩy luật workflow vào `service-project` (1 488 / 1 600); phải nối `service-workflow-catalog` qua engine-host |
| C. engine-host chốt base và tra trước khi gọi lõi | ~0 | Fork phải làm lại; base chốt hai lần; lõi không còn bảo đảm workflow và snapshot cùng commit |

**Chọn A.** Lý do: điều cần bảo đảm là "bản đã kiểm = bản đã tin cậy = bản vào snapshot". A giữ điều đó ở một hàm trong
lõi.

```ts
// kernel/src/session/runtime.ts
export interface WorkflowEntry { workflow: Workflow; source: WorkflowSource; hash: string; configAt?: string }
export interface WorkflowLookup {
  /** `sha` vắng = commit cấu hình mặc định, không fetch. */
  get(id: string, at: { projectId: string | null; sha?: string }): Promise<WorkflowEntry | undefined>;
}
export interface ProjectGate {
  pin?(req: { projectId: string; base?: SessionBase; forkSha?: string }): Promise<ProjectGatePrepared>;
  check(req: { projectId: string; entry: WorkflowEntry; writes: boolean; pin: WorkspacePin | null }): Promise<ApiFailure | null>;
}
```

- **Trần.** Lõi đang 6 757 / 7 000 (đo `size-check` trên nhánh trên), đã qua mức cảnh báo 6 300 của ADR-015. Thêm việc này
  còn khoảng 6 820. Chưa cần ADR nâng trần. Task lõi khác làm chật thì dùng đòn bẩy sẵn có của ADR-014 §3 (dời
  `events/verify.ts`).
- `createSession` dài 78 dòng, trần ESLint là 80: tách phần tra + chốt base ra file riêng (đã tính trong ước lượng).
- `service-config` còn 3 dòng (1 197 / 1 200): **không** đặt code mới ở đó. Phần tin cậy workflow chia cho
  `service-project` (lưu, cổng, khoảng +70) và `service-workflow-catalog` (724 / 1 000, liệt kê file của một workflow,
  khoảng +80); engine-host nối.
- engine-host dùng **một** danh mục nhiều nguồn cho cả `workflow.*` lẫn session, thay cho hai danh mục như nay.

### 11.4 An toàn

01 §6.1 coi repo là **bán tin cậy**. Workflow project là dữ liệu của repo, nhưng quyết định agent làm gì và với quyền nào.

| Thứ workflow quyết định | Kiểm soát đang có | Đủ chưa |
|---|---|---|
| Bước `check` | Chỉ gọi theo tên; lệnh ở `checks.yaml` phải tin cậy, kiểm cả lúc chạy (INV-21) | đủ |
| Guard | Không khai trong workflow; guard nhóm và app vẫn áp | đủ |
| Bước `policy` (INV-08) | Lõi tự chèn trước mọi `git.pr`, cả lúc dựng lẫn đọc snapshot; luật lấy từ bản nhóm ∪ commit base | đủ |
| Provider, model | `restrict.providers` loại mục ngoài danh sách | đủ, khi đọc ở đúng commit (11.1) |
| Budget | Không vượt trần app | đủ |
| Jev (`decide`) | Tắt mặc định, bật theo project (INV-17) | đủ |
| **Profile `workspace-write` + nội dung prompt** | Profile cố định trong lõi, nhưng mức A không cô lập shell (02 §7.1) | **thiếu tin cậy** |
| **Bước duyệt trước `git.pr`** | Quy tắc 6 chỉ đòi `check` hoặc `review`; bước `approval` là tuỳ workflow | **thiếu hiển thị** |
| **Logic bước** (`goto`, `when` của `approval`, template, `with`) | `validateWorkflow` có luật nhưng chưa gọi ở đâu ngoài test; lúc chạy, `when` không kiểm gốc tham chiếu (`kernel/src/runner/flow.ts:63`) | **thiếu** |
| `policy:` cấp workflow | Schema nhận; chưa thấy chỗ nào đọc | **bị bỏ qua im lặng** |

**Tin cậy hiện có không phủ workflow.** Tập tin cậy chỉ gồm lệnh trong `checks.yaml`, `guards.yaml`
(`adapters/git/src/config-read.ts:8`, `services/config/src/trust-commands.ts:28`). Project `untrusted` vẫn tạo được
session nếu workflow không có bước `check` (`gate.ts:52`). Màn tin cậy có liệt kê tên file workflow (F12 R2) nhưng không
hiện nội dung và không theo dõi thay đổi.

**Yêu cầu trước khi bật:**

- **S1. Tin cậy theo nội dung.** Session dùng workflow `source: project` chỉ tạo được khi workflow đó và **mọi
  `prompt_file` nó dùng** khớp nội dung dev đã tin cậy trên máy này. Áp cho cả project `untrusted`, base khác, base local,
  fork. Lệch, thiếu, không đọc được → `trust_required`, không tạo gì. Mã nội dung: `hash` của workflow đã parse (có sẵn ở
  danh mục), SHA-256 của từng prompt. File lệnh của repo mà prompt gọi trực tiếp cũng vậy (Owner chốt 2026-12-23, §11.9).
- **S2. Tập riêng, cộng dồn.** Lưu cặp (file, mã nội dung) trong `projects.settings_json`, giữ tối đa 500 mục mới nhất,
  không gộp vào `commandsHash`. Bản cũ đã tin cậy vẫn dùng lại được. Lý do: sửa một workflow không khoá mọi session của
  project như `needs_retrust`; và bản ở branch khác tin cậy được mà không làm bản ở base mặc định thành "đã đổi". Nay
  `project.trustInfo` chỉ đọc commit mặc định, nên lệnh khác ở base khác chưa có cách tin cậy; workflow sẽ gặp việc này
  thường xuyên (dev thử workflow mới trên branch của mình).
- **S3. Dev thấy cái mình tin cậy.** Màn tin cậy hiện các bước, profile, toàn văn prompt, commit và tác giả gần nhất. Xác
  nhận gửi lại đúng mã nội dung đã hiện; đổi giữa chừng → `conflict` (như AC-12-38). Chỉ từ UI (INV-10).
- **S4. Một commit.** Workflow, prompt, vai trò, ràng buộc, checks đọc ở cùng `configAt`. Prompt đọc từ object git: chỉ
  file thường, dưới `.aidev/workflows/`, ≤ 64 KB, giữ luật đường dẫn của `prompt-files.ts`. Không đọc working tree.
- **S5. Validate khi nạp.** Gọi `validateWorkflow` (quy tắc 2–4, 6, 7) cho **mọi** nguồn, kể cả built-in. Sai → bỏ file
  kèm lý do. Luật "`when` của `approval` chỉ theo `params`" phải có hiệu lực thật. File khai `policy:` → từ chối tới khi
  có chỗ áp.
- **S6. Giữ `chat`.** File project có `id: chat` bị bỏ qua kèm lý do: luồng chat, budget chat và giao diện chat đều nhận
  theo `id` này.
- **S7. Nói rõ khi không có người duyệt.** Workflow có `git.pr` mà không chắc có `approval` đứng trước → lưu ý ở Xem trước
  và màn tin cậy. Không chặn.

**Ràng buộc nhóm (02 §12.1).** Workflow là loại chức năng, theo commit cấu hình, không hợp với bản nhóm. Dev có thể chạy
bản nới hơn ở base local. Đề xuất giữ vậy: cổng của nhóm là policy, CI và branch protection (02 §3.9). `restrict.*`,
policy, guard vẫn áp hợp với bản nhóm.

**Giới hạn còn lại.** Skill và CLAUDE.md mà workflow bật (`skills`, `project_instructions`) đã được làm sạch (ADR-004) nhưng
không nằm trong tập tin cậy; file lệnh thì có (§11.9), nhưng thứ mà file lệnh nhắc tới thì không. Dev có thể bấm tin cậy mà
không đọc (rủi ro đã ghi ở 01 §6.3).

**Nếu bật cờ mà chưa làm S1–S6:**

| Rủi ro | Mức |
|---|---|
| Nội dung repo chưa ai xem điều khiển agent có quyền ghi và shell trên máy dev, kể cả project chưa tin cậy; INV-21 không chặn vì không phải "lệnh khai báo" | cao |
| Fork hoặc base local đọc workflow ở commit do agent tạo, chưa qua `policy` | cao |
| Workflow project trùng `id` built-in bỏ bước duyệt mà người dùng không biết; PR vẫn qua `policy` nhưng không có người xem | cao |
| Bản chạy khác bản xem trước vì fetch xen giữa | vừa |
| Workflow sai luật vẫn chạy: bước duyệt có thể bị bỏ qua, hoặc session dừng giữa chừng | vừa |
| `id: chat` trong repo đổi hành vi mọi chat của project | vừa |

### 11.5 Hiển thị

- **Session mới, CLI.** Bật cờ thì `workflow.list` / `get` / `preview` trả bản có hiệu lực. Xem trước hiện nguồn; bấm Bắt
  đầu gửi `expectedWorkflow`. `workflow_changed` → tải lại xem trước, giữ nội dung đã nhập. Chưa tin cậy → nút Bắt đầu
  tắt, có link mở màn tin cậy (như AC-02-13).
- **Xem trước đúng bản sẽ chạy.** Handler nay chỉ đọc lại ở base khi bản tìm được là của project
  (`services/workflow-catalog/src/index.ts:286`). Khi bật cờ phải tra ở base **bất kể** nguồn: base có thể thêm hoặc bỏ
  bản project. `workflow.list` nhận thêm `base?` để thấy workflow chỉ có ở branch đã chọn.
- **Màn Workflows, tạm thời: nên đổi chữ.** "Không dùng: bản … được dùng thay" và "Dùng thay bản …" đang sai với bản sẽ
  chạy. Đổi tạm `row.shadowed` thành "Cùng id với bản {{source}}. Session mới hiện vẫn chạy bản này.", `row.overrides`
  thành "Cùng id với bản {{source}}. Session mới hiện vẫn chạy bản built-in."; nhóm project thêm một dòng "Hiện chỉ xem,
  chưa chạy được trong session." Làm ở T-05-10, trả chữ cũ ở T-05-13. JA soạn cùng PR.

### 11.6 Contracts, spec, ADR, migration

| Thứ | Thay đổi | Nhánh đích |
|---|---|---|
| contracts | `session.create`: `expectedWorkflow?`. `WorkflowPreview`: `workflow {source, hash, configSha}`, `trust`; mã lưu ý `pr_without_approval`. `workflow.list`: `base?`. Query `workflow.trustInfo({projectId, id, base?})`, command `workflow.trust({projectId, id, configSha, files})`. `trust_required` và event `trust_granted`: thêm phần file workflow (tuỳ chọn) | `main` (T-05-09) |
| 02 | §3.9: tra ở base, `chat` dành riêng. §3.8: nơi chạy validate, `policy:` chưa hỗ trợ. §13: `workflow_changed`, `trust_required` cho workflow. §15 INV-21: câu chữ dưới | `main` (T-05-09) |
| F05, F12, F13, 01 §6.1, §6.3 | F05: AC mới. F12 R2, R2b: tin cậy workflow. F13 R1: payload `trust_granted`. 01: dòng repo đích | `main` (T-05-09) |
| ADR | Không cần *(suy luận)*: không nâng trần, không thêm loại event (F13 R1 đòi ADR khi thêm loại) | — |
| Migration | Không: khoá mới trong JSON `projects.settings_json`, vắng = rỗng (`services/project/src/store.ts:74`) | — |
| Code | T-05-10 đến T-05-13 | nhánh sóng `int/p2-*` |

INV-21, thêm vế *(đề xuất)*: "…; không session nào được tạo từ workflow hay `prompt_file` của project khi đúng nội dung đó
chưa được dev tin cậy trên máy này".

AC đề xuất cho F05. Thêm vào spec ở T-05-09 (Phase 2, §11.8 mục 1):

- AC-05-16: `origin/main` có `.aidev/workflows/x.yaml` và prompt đã tin cậy, working tree có bản khác → session chạy đúng
  bản ở base đã chốt, snapshot ghi `source: project`. Sửa file rồi khởi động lại app → session vẫn theo snapshot (INV-04).
- AC-05-17 (INV-21): Workflow project hoặc một `prompt_file` của nó chưa tin cậy đúng nội dung (project chưa tin cậy, đồng
  đội vừa đổi, base local, fork) → `trust_required`, không có session, worktree hay lượt agent. Tin cậy xong → tạo được.
  Session dùng workflow khác không bị chặn.
- AC-05-18: Bản ở base vừa fetch khác bản đã xem trước → `conflict` / `workflow_changed`, không tạo session; hộp thoại
  hiện bản mới, giữ nội dung đã nhập.
- AC-05-19: File project có `id: chat`, `goto` tiến, `when` của `approval` không theo `params`, hoặc `with` sai → bị bỏ
  qua kèm lý do; chat vẫn là built-in.

### 11.7 Thứ tự làm và test

1. T-05-10 làm ngay được sau T-05-02: có ích cho cả built-in, không chờ phần tin cậy.
2. T-05-09 song song với T-05-10 (câu chữ spec, contracts chờ Owner duyệt ở PR đó). Rồi T-05-11, T-05-12 (cờ vẫn tắt). T-05-13 bật cờ, **sau cùng**.
3. T-05-14 (file lệnh, §11.9) sau T-05-12 và trước T-05-13. Contracts và spec của nó vào `main` trước, code vào nhánh sóng.

Test chính: lõi với port giả (tra lại khi base đổi, không tra lại khi trùng, fork, `workspace: none` không fetch);
engine-host với git thật và remote bare (đồng đội đẩy bản mới giữa xem trước và tạo; base local; repo không remote; prompt
là symlink, quá lớn, thiếu); thử bỏ từng điều kiện S1–S6 để chắc test bắt được.

### 11.8 Quyết định của Owner (2026-12-22)

1. Làm ở **Phase 2, sóng 2b**, không phải điều kiện ra Phase 2 (AC Phase 2 của F05 chỉ cần xem). Không kịp thì dời Phase 3,
   cờ vẫn tắt.
2. **Tin cậy workflow theo nội dung, tập riêng** (S1, S2). Không gộp vào `commandsHash`: gộp thì mỗi lần sửa prompt sẽ khoá
   mọi session của project, kể cả chat.
3. **Sửa câu chữ INV-21**, không thêm INV mới: cùng một ý và cùng cổng.
4. **Dành riêng `chat`** và **từ chối `policy:` cấp workflow** tới khi có chỗ áp.
5. PR không có bước duyệt: **chỉ lưu ý**, không chặn. Chặn thì phải đổi quy tắc 6 cho mọi nguồn.
6. **Đổi chữ tạm** ở màn Workflows (11.5).
7. **CLI** không chạy workflow project chưa tin cậy và không thêm lệnh tin cậy (giữ Q5-F06-5).
8. File lệnh trong `.claude/commands` mà prompt của một bước gọi trực tiếp **phải nằm trong tập tin cậy**, theo nội dung như
   `prompt_file` (Owner chốt 2026-12-23, thay một phần quyết định 2026-12-22; cách làm ở §11.9). Phần còn lại của `.claude/` và
   CLAUDE.md giữ quyết định 2026-12-22: **chưa** đưa vào, ghi là giới hạn, xem lại khi có người dùng thật.

### 11.9 File lệnh của repo mà prompt gọi (T-05-14)

Trạng thái: **Owner chốt 2026-12-23** nguyên tắc (§11.8 mục 8) và ba điểm ở cuối mục. Dẫn code theo nhánh
sóng `int/p2-2a` (`a077782`). "Đo" = chạy Claude Code 2.1.337 (bản ghim) với model giả trên máy, xem nội dung thật sự gửi đi.

**Đường đi hiện tại.** Bước `agent` nhận lệnh ở đầu prompt rồi viết lại `/<lệnh>` thành `/repo:<lệnh>` (`steps/src/agent/plugin.ts`).
Lúc tạo session, `assertWorkflowCommands` (`workflow-catalog/src/agent-step.ts`) kiểm lệnh có trong plugin snapshot, chỉ với `prompt`
viết thẳng. `pluginEntries` (`engine-host/src/plugin-snapshot.ts`) đặt tên lệnh theo đường dẫn. Hai chỗ nhận lệnh dùng hai biểu thức
giống nhau nhưng viết riêng, và không chỗ nào biết nội dung lệnh đã được tin cậy chưa.

| Điểm | Chọn | Lý do |
|---|---|---|
| Khi nào là gọi trực tiếp | Chữ **gốc** của `prompt`, hoặc nội dung `prompt_file`, bắt đầu bằng `/tên` (bỏ khoảng trắng đầu). `/a/b` là đường dẫn, không phải lệnh. Một hàm `slashCommandOf` ở `contracts`, dùng lúc tin cậy, tạo session, Xem trước và chạy | Xét trước khi thay template thì giá trị lúc chạy không đổi được lệnh đã xét |
| Tên có template (`/{{params.x}}`, `/a-{{…}}`) | Workflow project: không tin cậy được (`dynamic_name`), màn tin cậy nói rõ phải viết sẵn tên. Tham số sau tên lệnh vẫn dùng template được | Không biết trước file nào sẽ chạy. Đã xét và bỏ: tin cậy mọi lệnh của repo (dev phải đọc thứ không dùng), hỏi lại lúc chạy (dừng giữa chừng) |
| Template sinh ra `/` ở đầu | Không phải gọi lệnh. Lúc chạy, message của bước không gọi lệnh mà bắt đầu bằng `/` thì thêm một dòng trống ở đầu | Đo: có ký tự xuống dòng phía trước thì chữ được gửi nguyên văn, không thành lệnh |
| Tên ra file nào | `pluginEntries` trả thêm file của từng tên: `a:b` → `.claude/commands/a/b.md`, hoặc `a/b/SKILL.md`. Bỏ tiền tố `repo:` nếu có. So đúng hoa thường | Đo: Claude Code cũng theo đường dẫn; `name` trong frontmatter chỉ thêm tên gọi khác, không giành được tên đầy đủ `/repo:<đường dẫn>` |
| Một tên ra nhiều file, hoặc trùng tên một skill | Không tin cậy được (`ambiguous`) | Đo: bản ghim chọn file lệnh, nhưng thứ tự này không được cam kết khi nâng SDK |
| Băm bản nào | Bản **đã làm sạch** (F06 R2b), tức đúng byte ghi vào plugin snapshot. Màn tin cậy hiện bản đó, kèm dấu `sanitized` khi khác file ở commit | Dev thấy đúng chữ sẽ chạy. Nếu băm byte gốc: dev thấy cả phần không chạy, và nâng app đổi cách làm sạch thì nội dung chạy đổi mà mã không đổi |
| Bản đã kiểm = bản chạy | Khe `plugin` nhận mã của các lệnh cổng đã kiểm, so với file sắp ghi; khác thì không tạo session. Lúc chạy thư mục được băm lại như nay | Cùng cách với prompt ở T-05-12 |
| Không có trong repo, kể cả lệnh sẵn có của Claude (`/compact`, `/init`…) | `missing`: không tin cậy được. Built-in giữ lỗi `workflow_invalid` như nay | F06 R2b chỉ cho lệnh có trong snapshot |
| Symlink, tên không an toàn, trùng khi không phân biệt hoa thường, frontmatter hỏng, không phải UTF-8 | `dropped`: file đã bị bỏ khỏi snapshot nên không chạy được | Theo bộ lọc đang có |
| Cỡ | Mỗi file lệnh ≤ 64 KB; prompt và file lệnh cộng lại ≤ 256 KB một workflow | Một trần cho phần dev phải đọc |
| Codex, provider không có slash command | Vẫn phải tin cậy. Lúc chạy vẫn từ chối như nay | Provider của bước còn đổi được (chuỗi dự phòng, cài đặt), tin cậy không nên phụ thuộc nó |
| Nguồn áp dụng | `source: project` | Built-in không gọi lệnh của repo; khi có nguồn `user` thì áp như project |

**Contracts.** Chỉ thêm, không đổi nghĩa trường cũ:

- `slashCommandOf`, `workflowSlashCalls`; `CommandTrustPathSchema` (chỉ `.md` dưới `.claude/commands/`), luật đường dẫn của workflow và
  prompt giữ nguyên.
- `WorkflowTrustFile.kind` thêm `command`. Tập đã lưu không phải chuyển đổi: mục cũ vẫn khớp; workflow có gọi lệnh thì phải tin cậy
  thêm file lệnh.
- `workflow.trustInfo` thêm `commands?`, vắng = không gọi lệnh nào (kết quả y như cũ). Schema tự đối chiếu với prompt đã hiện: thiếu
  hay thừa lệnh thì từ chối. Nên trước T-05-14, `trustInfo` của workflow có gọi lệnh sẽ lỗi, không báo nhầm là đủ.
- `trust_required` nhận `kind: command`; `trust_granted` thêm `commands?` (số file), `filesHash` tính như cũ.

Cách không đổi contracts, đã xét và không chọn: gộp nội dung lệnh vào mã của file workflow (dev không thấy nội dung lệnh, không biết
file nào đổi), hoặc báo file lệnh như một `prompt_file` (đường dẫn không qua schema, và `promptFile` không phải chữ trong workflow).

**Giới hạn.** Thứ mà file lệnh nhắc tới (`@file`, lệnh hay skill khác) không nằm trong tập tin cậy.

**Code (T-05-14), ước lượng.** `service-workflow-catalog` khoảng +45 dòng, `engine-host` khoảng +60, `steps` không đổi đáng kể, lõi vài
dòng (đưa chữ gốc của `prompt_file` cho bước), `service-project` gần như không đổi, `service-config` không thêm dòng nào. Test chính:
tên có template, tên trùng, lệnh trong `prompt_file`, đồng đội đổi file lệnh, bản đã làm sạch khác bản gốc, message không gọi lệnh mà
bắt đầu bằng `/`; một test chạy Claude Code thật khoá các kết quả "Đo" ở trên để nâng SDK thì biết.

**Owner chốt 2026-12-23**, cả ba theo đề xuất:

1. **Skill gọi bằng `/tên`** (`.claude/skills/<tên>/SKILL.md`): giữ như nay, không cho gọi; aidev chỉ nhận lệnh trong
   `.claude/commands`. Sau này muốn cho gọi thì skill đó phải tin cậy như file lệnh.
2. **Màn tin cậy hiện và băm bản đã làm sạch**, đúng bản sẽ chạy, kèm dấu khi khác file trong repo.
3. **Tên lệnh có template** thì từ chối, yêu cầu viết sẵn tên; không tin cậy thay mọi lệnh của repo.

## 12. Phase 3: soạn, nhân bản và chạy thử workflow

Trạng thái: **approved** (Owner duyệt khi gộp plan, 2026-12-30; các điểm đã chốt ở §12.7). Số dòng code đo ở `int/p3-board` @ `6f447cd6`. Task: T-05-17 đến T-05-35 ([tasks §3](tasks.md#3-task-phase-3)).
Phần chạm `contracts` và các gói mức 2 vẫn cần Owner duyệt khi merge PR.

**Tóm tắt.** App thêm nguồn workflow thứ ba là thư mục `<AIDEV_HOME>/workflows/` của người dùng. Màn Workflows có editor YAML, báo lỗi đúng dòng,
lưu, xoá, xuất file và chạy thử không tốn token. Việc đọc YAML và kiểm lỗi nằm hết ở engine; giao diện chỉ hiện kết quả.

### 12.1 AC

AC-05-01 đến AC-05-08 và AC-05-10 đến AC-05-14. AC-05-09 và AC-05-15 đến AC-05-20 đã xong ở Phase 2.

| Nhóm việc | Quy tắc | AC |
|---|---|---|
| Nguồn của người dùng, nhãn ghi đè | R1, R2, R10 | 01, 08 |
| Kiểm lỗi có số dòng, gợi ý | R4, R6, R11 | 02, 03, 06, 10, 14 |
| Lưu, xoá, xuất | R3, R8, R9 | 01, 04, 07, 12 |
| Sửa file ngoài app | R10 | 13 |
| Chạy thử | R7 | 05, 11 |

### 12.2 Module chạm tới

| Module | Mức | Việc |
|---|---|---|
| `packages/contracts` (`api/workflow-edit.ts` mới, `workflow-steps.ts` mới) | 2 | Lệnh ở §12.4. Chuyển bảng schema `with` của từng loại bước từ `workflow-catalog/src/step-config.ts` sang đây |
| `packages/services/workflow-library` (mới, `@aidev/service-workflow-library`) | 2 | Danh sách của người dùng, kiểm lỗi có số dòng, lưu, xoá, xuất, kịch bản chạy thử |
| `packages/services/workflow-catalog` | 2 | Nhận thêm một tầng `user` qua cổng; gộp `built-in` < `user` < `project` |
| `packages/engine-host` (`user-workflows.ts`, `dry-run.ts` mới) | 2 | Đọc, ghi, theo dõi thư mục; dựng runner tạm cho chạy thử; nối `prompt_file` của nguồn `user` |
| `packages/kernel` | 2 | **Không đổi.** Chạy thử dùng `createRunner` và cổng đăng ký loại bước đang có |
| `apps/ui/src/screens/workflows/` | 1 | Editor, tab file prompt, hộp hỏi khi file đổi, khung chạy thử |
| `apps/desktop/e2e/` | 1 | `workflows-edit.e2e.ts` |

**Ranh giới với F07.** Cloud 1 giữ khai báo bước `review`: schema, step type, và dòng của `review` trong bảng loại bước. F05 chỉ đọc bảng này. T-05-18 dời
bảng sang file mới và phải vào **trước** T-07-01, để F07 thêm dòng `review` vào chỗ mới một lần (Duet chốt 2026-12-30). Hàng `review`
trong bảng bước của màn Workflows do F07 làm (T-07-14); F05 dùng lại bảng đó.

### 12.3 Vì sao cần gói mới

`service-workflow-catalog` đang **990 / 1 000** dòng. Phase 3 thêm khoảng 550–650 dòng phía dịch vụ, nên không để ở đó được, và không nâng trần.

- **`service-workflow-library`**: trần đề xuất **1 000**, bằng trần của catalog. Import `contracts`, `kernel`, `service-workflow-catalog`; catalog không import ngược lại.
- Thư viện `yaml` đã có trong `engine-host` và `service-memory`, không phải thêm.
- Ghi ở **ADR-028**, cùng PR tạo gói.

Số dòng catalog khi tính cả F07 (các bước sau là ước lượng):

| Bước | Thay đổi | Còn |
|---|---|---|
| Hiện nay | | 990 |
| T-05-18 đưa bảng loại bước sang `contracts` | −37 | 953 |
| T-05-19 nối tầng `user` | +35 | 988 |
| F07: dòng `review` nằm ở `contracts` sau T-05-18 | 0 | 988 |
| **T-05-34 đưa phần Xem trước sang `service-workflow-library`** | −150 | **838** |

T-05-34 dời handler `workflow.preview` và các hàm chỉ nó dùng (`previewParams`, `previewSkipped`, `previewSteps`, `lookup`, `versionOf`, `preview`, `PreviewPorts`).
`workflow.validate` cũng cần `previewSteps`, nên hai phần ở cùng gói là hợp lý. Gói mới khi đó khoảng 700–800 dòng, vì vậy trần 800 ghi ở bản plan đầu không còn đủ.

**`service-audit` (939 / 1 000): thêm 0 dòng.** Gói này không liệt kê loại event. Hai event mới khai trong `contracts` (khoảng 10 dòng) và được ghi từ
`service-workflow-library`. Bốn event `board_*` của F17 (T-17-03) cũng thêm theo cách đó, không chạm `service-audit`.

### 12.4 Lệnh mới

| Loại | Tên | Vào → ra |
|---|---|---|
| query | `workflow.schema` | → `{schema, steps}`: JSON Schema của workflow và của `with` từng loại bước, để gợi ý khi gõ |
| query | `workflow.source({id, source, projectId?})` | → `{yaml, hash, prompts: [{path, text}]}`: chữ gốc của file, để mở và nhân bản |
| query | `workflow.promptFile({path})` | → `{text, hash, usedBy}`: mở file prompt đang có trong thư mục của người dùng (T-05-38, xem F05 §6) |
| query | `workflow.validate({yaml, prompts?, source?, projectId?})` | → `{issues, steps, params?, labels?}`. `issues`: `{severity, code, path, line, message, suggestion?}`. `steps`: bảng bước để xem trước, null khi YAML không đọc được. `source`, `params`, `labels`: T-05-37, xem F05 §6 |
| command | `workflow.save({yaml, prompts, expectedHash, opened?})` | → `{id, hash}`. `expectedHash: null` = tạo mới. Lệch bản trên đĩa → `conflict` / `workflow_changed` |
| command | `workflow.delete({id, expectedHash})` | → `{}` |
| command | `workflow.export({id, source, projectId?, targetDir})` | → `{files}` |
| query | `workflow.dryRun({yaml, prompts?, source?, scenario})` | → `{runs: [{stepId, attempt, result, label?}], end}` |
| topic | `workflows` | Thư mục của người dùng vừa đổi: `{ids}` |

- Đặc tả đang xếp `workflow.validate` vào command. Lệnh này không ghi gì, đề xuất đổi thành query.
- `save`, `delete`, `export` chỉ gọi được từ giao diện, như `workflow.trust`. `aidev-cli` không có.
- `workflow.trustInfo` và `workflow.trust` nhận thêm nguồn `user`, để xác nhận theo §12.7 điểm 5.
- **Không có bảng hay migration mới.** Số 012 trả lại.

### 12.5 Cách làm từng phần

**Kiểm lỗi (AC-05-02, 03, 06, 10, 14).** Engine đọc YAML bằng `parseDocument`, gọi `validateWorkflow` đang dùng lúc nạp và lúc tạo session, rồi đổi `path`
của từng lỗi thành số dòng. Giao diện gọi `workflow.validate` sau khi ngừng gõ 300 ms và bỏ câu trả lời cũ. Lúc lưu, engine kiểm lại bằng đúng hàm đó. Nhờ vậy
chỉ có một nơi kiểm, và gói giao diện không phải mang thư viện `yaml` (97 465 B).

Chưa chọn project thì vai trò, tên check, `restrict.providers` và `requires` ra `warning`. Chọn project thì kiểm thật ở commit cấu hình của project đó, ra `error`.

**Lưu và xoá (AC-05-01, 04, 12).** Giữ nguyên chữ người dùng gõ, kể cả chú thích. File là `<id>.yaml`, prompt ở `prompts/`. Ghi ra file tạm rồi đổi tên, ghi prompt
trước, workflow sau, để hỏng giữa chừng không để lại workflow thiếu prompt. Đường dẫn prompt qua đúng phép kiểm của `prompt-files.ts`. Xoá workflow chỉ xoá prompt
không workflow nào khác dùng. Session đang chạy và session cũ đọc bản chụp của mình nên không đổi (INV-04).

**Nguồn `user` trong session.** `effective` của catalog trả bản `user` khi project không có bản cùng `id`. `id: chat` vẫn dành riêng. `expectedWorkflow` giữ nguyên:
file đổi giữa lúc xem trước và lúc tạo thì báo `workflow_changed`. Khi bản `user` thay một workflow có sẵn cùng `id`, hộp Session mới ghi rõ "Đang dùng bản của bạn,
thay cho bản có sẵn". Thẻ của Bảng việc đã nhận mà workflow đổi thì phải nhận lại (F17 R11), vì so theo mã băm.

**Theo dõi thư mục (AC-05-13).** `fs.watch` báo có thay đổi, chờ 200 ms rồi đọc lại và so mã băm; mở màn hoặc cửa sổ được chọn lại thì cũng đọc lại, phòng khi Windows
bỏ sót tin. File đang mở mà chưa sửa gì thì nạp bản mới; đang sửa dở thì hỏi "Tải bản trên đĩa / Giữ bản đang sửa / So sánh".

**Chạy thử (AC-05-05, 11).** Chạy **đúng runner thật** trên một DB SQLite trong bộ nhớ, với mọi loại bước thay bằng bước giả trả kết quả theo kịch bản
`{params, fail: {<bước>: số lần}, labels: {<bước decide>: nhãn | null}}`. Không gọi provider, không worktree, không ghi DB của app. Vòng lặp, `when`, bước `policy` tự
chèn và số lần tối đa vì vậy luôn giống lúc chạy thật. `when` đọc output của bước khác bước `decide` thì chưa biết trước: khung chạy thử ghi rõ bước đó "phụ thuộc
kết quả thật".

**Chạy thử và luật "kẹt" của F07.** T-07-11 cho runner dừng `failed: stuck` khi hai lần review trượt liên tiếp có cùng tập finding. Bước `review` giả khi trượt luôn
trả **cùng một finding**, nên chạy thử cũng dừng ở vòng hai như chạy thật. Ca kiểm ở T-05-35, làm sau T-07-11.

**Editor (R4).** Xem §12.7 điểm 1. Dù chọn cách nào, editor là một component riêng nhận `{text, issues, completions, onChange}`; đổi thư viện sau này không đụng màn.

### 12.6 Sửa đặc tả đi kèm (PR của T-05-17)

- F05 R4 và bảng công nghệ ở 01: tên thư viện editor theo điểm 1.
- F05 AC-05-06: giữ ý "cùng một hàm trong `contracts`", ghi rõ giao diện gọi hàm đó **qua engine** (`workflow.validate`), không chạy bản riêng.
- F05 AC-05-07: "tạo file người dùng chọn" thành "tạo file trong thư mục người dùng chọn, không ghi đè file đã có" (điểm 8).
- F05 R7: "với `provider-fake`, check giả" thành "mọi loại bước thay bằng bước giả theo kịch bản"; thêm luật dừng khi kẹt.
- F05 R2, F12 R2d và 02 §3.9: hai luật xác nhận ở §12.7 điểm 5.
- F05 AC-05-15: thêm "chỉ áp cho bản Phase 2"; test của nó đổi khi T-05-28 vào, vì màn sẽ có nút Lưu và Nhân bản.
- F05 §6 và 02 §11: danh sách lệnh ở §12.4.
- F13 R1: hai event ở điểm 7, nếu Owner đồng ý.

### 12.7 Các điểm đã chốt

Owner chọn điểm 1, 2, 3, 5 ngày 2026-12-30. Điểm 4, 6, 7, 8, 9 theo đề xuất của plan, không hỏi riêng.

**1. Editor nào?** **Owner chọn 2026-12-30:** CodeMirror 6. Gói giao diện đang 1 688 215 B, trần 1 835 008 B, còn **146 793 B**. Đo bằng esbuild, đã nén tên, ngày 2026-12-30:

| Cách | Thêm vào gói | Được gì, mất gì |
|---|---|---|
| **CodeMirror 6** (đề xuất) | **386 936 B** | Gợi ý tại chỗ, gạch chân lỗi, tô màu YAML. Thêm bảy gói `@codemirror/*`, giấy phép MIT. Phải nâng trần |
| Monaco, như đặc tả đang ghi | ít nhất **3 289 261 B**, chưa tính phần kiểm schema YAML | Giống VS Code nhất. Gói giao diện lớn gần gấp ba. Có thể phải nới luật nạp style của app |
| Ô nhập tự làm | khoảng 15 000 B (ước lượng) | Không thêm thư viện, không nâng trần. Có số dòng và danh sách lỗi, **không** có gợi ý tại chỗ, nên R4 phải bớt |

CodeMirror tự chèn thẻ `<style>`, mà app đang cấm. Đọc code thấy đặt editor trong shadow root thì nó dùng cách khác và không vướng; T-05-27 phải chạy thử điều này trên bản
đóng gói trước khi làm tiếp.

**2. Trần gói giao diện.** **Owner chọn 2026-12-30:** **2,25 MiB** (2 359 296 B). Sau F05 ước tính khoảng 2 135 000 B, chừa chỗ cho giao diện của F07, F08 và F10. App
đọc gói từ ổ đĩa nên không tải qua mạng.

ADR-021 đòi có số đo của cách cắt gói trước khi nâng. F05 cần thêm khoảng 447 000 B (editor 386 936 B, màn soạn khoảng 60 000 B), chỗ còn lại là 146 793 B, nên muốn giữ
trần cũ phải cắt khoảng **300 000 B**. Đo bằng source map của bản build ở `6f447cd6`:

| Phần có thể cắt | Kích thước | Phải làm gì |
|---|---|---|
| Thư viện hiện Markdown ở hội thoại | 139 201 B | Tự viết phần đọc và hiện Markdown |
| Radix và Floating UI (menu, hộp thoại, chú thích) | 107 023 B | Tự viết lại, kể cả phần bàn phím và trình đọc màn hình |
| **Cả hai** | **246 224 B** | Vẫn thiếu khoảng 54 000 B, chưa tính code viết thay |

- Chuỗi VI / JA (267 832 B), React và `zod` không cắt được nếu không bỏ tính năng hoặc đổi nền.
- Editor vẫn để ở file riêng, **chỉ tải khi mở màn soạn**, nên lúc mở app không nặng thêm. Cách đo của `size-check` cộng mọi file, nên số đo không giảm nhờ việc này.
- Cách khác nếu Owner muốn giữ 1,75 MiB cho lúc mở app: đổi cách đo thành hai trần, 1,75 MiB cho phần tải lúc mở và 2,25 MiB cho tổng.

Phần này chép vào ADR-028.

**3. Gói mới `service-workflow-library`, trần 1 000 dòng.** **Owner chọn 2026-12-30:** đồng ý. Cách khác là nâng trần `workflow-catalog` lên khoảng 1 700, trái luật không nâng trần.

**4. Chạy thử bằng runner thật hay bằng hàm mô phỏng?** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **runner thật với bước giả**: kết quả không bao giờ lệch lúc chạy thật. Hàm mô phỏng riêng ngắn hơn một chút nhưng
phải viết lại luật vòng lặp ở nơi thứ hai.

**5. Xác nhận workflow của người dùng.** **Owner chọn 2026-12-30:** hai luật:

- Bản lưu từ editor của app thì chạy được ngay.
- Bản khác với lần app lưu gần nhất thì phải xem và **xác nhận một lần** trước khi dùng. Tính cả file workflow lẫn file prompt của nó.

App nhớ mã băm của lần lưu hoặc xác nhận gần nhất trong bảng `settings` đang có. Chỉ `workflow.save` và `workflow.trust` ghi được giá trị này; `settings.update` từ chối, như chứng chỉ
trạm của F17. Màn xác nhận dùng lại màn tin cậy workflow. Prompt gọi `/lệnh` của repo thì file lệnh vẫn phải được tin cậy như AC-05-20. Task: T-05-25.

**6. Đổi `id` của workflow đã lưu.** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **không cho đổi trong editor**; muốn tên khác thì Nhân bản. Đổi `id` làm thẻ, session và bản ghi đè cũ trỏ vào tên không còn.

**7. Ghi việc lưu và xoá workflow vào lịch sử kiểm tra (Audit)?** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **có**: `workflow_saved` (từ editor hay do xác nhận), `workflow_deleted`, chỉ gồm `id` và mã băm, không có nội dung.

**8. "Xuất YAML" chọn thư mục hay chọn tên file?** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **chọn thư mục**: xuất được cả file prompt, dùng lại hộp chọn thư mục có sẵn. File đã có thì báo và không ghi đè.

**9. Xoá workflow là xoá hẳn hay đưa vào Thùng rác?** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **xoá hẳn sau khi hỏi**, đúng R9. Đưa vào Thùng rác an toàn hơn nhưng phải thêm một lệnh ở tiến trình chính.

### 12.8 Test

- **`contracts`, `workflow-library`** (coverage ≥ 85 %): mỗi mã lỗi có ca kiểm đúng số dòng, kể cả YAML nhiều dòng và chú thích; `uses: chek` gợi ý `check`; cùng một file cho cùng
  kết quả ở `validate`, `save` và lúc nạp (AC-05-06).
- **Lưu**: lệch mã băm, hỏng giữa chừng, tên file thiết bị của Windows, prompt trỏ ra ngoài thư mục, hai workflow chung một prompt rồi xoá một.
- **Chạy thử**: so trình tự với runner trên cùng kịch bản của `implement`; sau khi chạy, DB của app không có thêm dòng nào và provider không bị gọi.
- **Xác nhận**: lưu trong app rồi chạy thì không hỏi; sửa workflow hoặc prompt ngoài app thì `session.create` bị chặn, xác nhận xong thì chạy, sửa tiếp thì hỏi lại; máy tự
  lấy thẻ của Bảng việc cũng bị chặn như vậy.
- **Component**: bàn phím, tiếng Việt và tiếng Nhật, câu trả lời kiểm lỗi về sai thứ tự, hộp hỏi khi file đổi ngoài app.
- **E2E bản đóng gói**: nhân bản `implement`, thêm bước `lint`, lưu, chọn ở hộp thoại Session mới và chạy với agent giả (AC-05-01); sửa file bằng chương trình khác (AC-05-13).

### 12.9 Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Luật nạp style của app chặn editor | T-05-27 thử trên bản đóng gói trước: shadow root, rồi tới `EditorView.cspNonce`. Cả hai không được thì quay lại hỏi Owner, không tự nới luật |
| Thẻ của nhóm dùng workflow chỉ có trên một máy | Máy kia không tìm thấy workflow thì thẻ không chạy và hiện lý do. T-05-19 thêm ca test; ô chọn workflow của thẻ ghi nguồn "của tôi" |
| `fs.watch` bỏ sót tin trên Windows | Đọc lại khi mở màn và khi cửa sổ được chọn lại |
| Gói giao diện vượt ước tính | Mỗi PR giao diện ghi số byte tăng, như F17 |
| T-05-34 và T-07-14 cùng chạm phần Xem trước | Task nào mở PR trước thì vào trước, task sau dựng trên đó; T-05-34 chỉ dời code, không đổi hành vi |
| T-05-18 và F07 cùng sửa bảng loại bước | Thứ tự ở §12.2; hai plan ghi cùng một câu |
