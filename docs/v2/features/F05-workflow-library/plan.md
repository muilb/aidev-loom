# F05 — Thư viện và editor workflow: plan Phase 2 (draft, chờ Owner duyệt)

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
  projectInSessions?: boolean;          // mặc định false, xem dưới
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
workflow của project.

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
