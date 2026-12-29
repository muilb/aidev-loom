# F02 — Session mới: plan Phase 1 (Owner duyệt 2026-12-09)

Phase 1 tối thiểu: chat. AC Phase 1: AC-02-04, 06, 07, 08, 09, 11 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `contracts/validate-session-input.ts` | `validateSessionInput(workflow, {request, params})` thuần, dùng chung UI + engine + CLI; key lạ → `invalid_input` |
| `kernel/workflow-catalog/` | nạp workflow built-in (`workflows/*.yaml`, parse bằng schema `contracts/workflow.ts`); `workflow.list / get / preview` (Phase 1 chỉ nguồn built-in; preview = bước + agent đã resolve + mức cô lập) |
| `apps/ui/src/dialogs/new-session/` | hộp thoại: ô yêu cầu, danh sách workflow (lọc), project, Xem trước, `Enter` (chat) / `Ctrl+Enter`, tiêu đề mặc định, lịch sử `↑` 50 mục (lưu cục bộ), mặc định workflow dùng lần trước theo project |

## 2. Test
- Dùng chung một bộ case cho `validateSessionInput` ở unit contracts và ở `aidev-cli` (AC-02-08).
- `workflow.preview` vs snapshot của session vừa tạo (AC-02-06): cùng đầu vào → cùng `agents_json`.
- UI: bàn phím toàn hộp thoại (AC-02-11), ẩn ô yêu cầu khi `input.request: none` (AC-02-04, với workflow test).

## 3. Rủi ro
Workflow test (`input.request: none`) chỉ nằm trong fixture test, không vào danh sách built-in của bản phát hành.

## Phase 2 — draft, chờ Owner duyệt

AC Phase 2: AC-02-01, 02, 05, 12, 13, 14 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Phạm vi: R2 (`@`), R3
(nhóm theo nguồn, nhãn "ghi đè"), R4 (form tham số đủ 5 kiểu), R5, R6 (trừ gợi ý Jev — R10 ở Phase 3), R6b, R7, R8 với
workflow có workspace, R9 (tham số chính). Form `list` làm ở R4; AC-02-03 (`implement-each`, fanout) vẫn ở Phase 4.
Phía engine thuộc luồng A, UI thuộc luồng U1 (chạy trên engine giả, chạy lại với engine thật sau M2 — kế hoạch §6).

### 1. Module chạm tới

| Module / package | Việc | Mức dự kiến |
|---|---|---|
| `contracts/api/workflow.ts`, `contracts/testing/` | `workflow.preview` nhận `base?`; output `base` mở rộng (`kind`, `stale`, `configDiffersFromTeam`), `warnings`, `teamRestrictions`; mã `reason` của cổng tạo session; fixture workflow test `fix-ticket` | 2 (N-b) |
| `kernel/session/create.ts`, `kernel/session/runtime.ts` (lõi) | Cổng tạo session Phase 2 (R5, R7): đọc lại commit cấu hình rồi kiểm tin cậy (F12 R2b), `requires` (02 §3.9b), danh tính git với workflow có bước ghi file (F10 R4), project cho `workspace: worktree`; budget ≤ trần app, mặc định theo workflow (R6b, 02 §14.2); nhận `base` và chuyển cho F10. `ProjectLookup` thêm `gate()` (port, cài đặt ở `service-project` — cổng của F12 T-12-18; `.aidev/` ở commit cấu hình đọc qua `service-config`, ADR-014 §2) | 2 |
| `@aidev/service-workflow-catalog` | `workflow.preview` Phase 2: `skipped` theo `when` + tham số đang nhập, `decisions` theo cài đặt Jev của project, `budgetCap` theo trần app (F12 R9), `base` / `warnings` / `teamRestrictions` qua `PreviewPorts` (catalog không phụ thuộc `service-project`, `service-config` hay `adapters`, ADR-013 §3, ADR-014 §2) | 2 |
| `engine-host` | Nối `PreviewPorts` (adapters/git của F10, `service-project`; `teamRestrictions`, `configDiffersFromTeam`, `.aidev/` chưa commit từ `service-config`) và `ProjectLookup.gate` | 2 |
| `apps/ui/src/dialogs/new-session/` | Form tham số; Xem trước Phase 2 (base, base local, cảnh báo, chặn có lý do, budget, Jev, bước `when`); `@` đính kèm đường dẫn; nhóm theo nguồn; mở hộp thoại điền sẵn (cho "Chạy lại" của F01 R8, F03 R1) | 1 |
| `apps/ui/src/locales/*/f02.json`, `docs/glossary.md` | Chuỗi VI/JA; thuật ngữ mới (base local, cấu hình khác bản nhóm, base có thể cũ, ràng buộc nhóm, tham số) thêm trong cùng PR (kế hoạch §7) | 0 |
| `apps/desktop/e2e/` | E2E hộp thoại với engine thật + ảnh chuẩn VI/JA | 1 |

### 2. Interface

```ts
// contracts — workflow.preview (F02 R6, R7)
type PreviewInput = { id: WorkflowId; projectId?: Id; params: Params; base?: { kind: 'remote' | 'local'; branch: string } };
interface WorkflowPreview {               // các trường Phase 1 giữ nguyên
  base: null | {
    kind: 'remote' | 'local'; ref: string; sha: string; fetchedAt: Timestamp | null;
    stale: boolean;                       // fetch lỗi → "base có thể cũ" (F10 R1c)
    configDiffersFromTeam: boolean;       // .aidev/ ở commit cấu hình ≠ bản nhóm (02 §3.9)
  };
  warnings: ('aidev_uncommitted')[];      // .aidev/ ở working tree chưa commit / chưa push (R7, không chặn)
  teamRestrictions: TeamRestrict | null;  // ràng buộc nhóm đang áp (02 §12.1) — schema của F12
}
// lỗi session.create (02 §13): trust_required (+ diff), validation_failed + reason
type CreateBlockReason = 'base_unavailable' | 'namespace_missing' | 'lfs_missing' | 'requires_unmet' | 'constraints_invalid'
  | 'project_required' | 'identity_missing';   // thứ tự chặn và nghĩa: contracts `SESSION_CREATE_BLOCK_REASONS`, 02 §13 (#275)

// kernel (lõi) — port, service-project cài đặt (đọc .aidev/ qua service-config), engine-host nối
interface ProjectGate {
  trust: 'trusted' | 'untrusted' | 'needs_retrust'; trustDiff?: TrustDiff;
  requiresOk: boolean; identityOk: boolean;
}
interface ProjectLookup { get(id: string): ProjectInfo | undefined; gate(id: string): Promise<ProjectGate> } // gate đọc lại commit cấu hình trước (F12 R2b)
interface RuntimeSettings { /* Phase 1 */ budgetCap(): Budget }            // trần app (F12 R9)

// service-workflow-catalog — port do engine-host nối
interface PreviewPorts {
  base(projectId: string, base?: SessionBase): Promise<{ base: WorkflowPreview['base']; aidevUncommitted: boolean }>;
  project(projectId: string): { decisions: 'off' | 'on' | 'shadow'; teamRestrictions: TeamRestrict | null };
}
```

Thứ tự kiểm ở `session.create` theo thứ tự hiện lý do ở UI (`blockReason`, Phase 1): tin cậy → `requires` → project cho
workflow `worktree` → danh tính git → tham số (`validateSessionInput`) → budget → resolve agent.

### 3. Dữ liệu / migration

Không thêm bảng. Lựa chọn `base` của session cần chỗ lưu cho F10 (cột thêm ở migration 003, T-06-08 — do F10 định
nghĩa). Budget đã chọn ghi `sessions.budget_json` và payload `session_created` (đã có); có đưa vào hash
`workflow_snapshots` hay không chờ Q2-F02-2. Không tạo migration riêng.

### 4. Ngân sách LOC (ADR-013 §4, trần lõi theo ADR-014)

| Package | Dự kiến thêm | Lý do |
|---|---|---|
| `kernel` (lõi) | **≈ 90 dòng** | `create.ts` thêm cổng `gate` + mã lỗi (~45), trần budget từ settings (~15), nhận `base` (~15); `runtime.ts` thêm `gate`, `budgetCap` (~15) |
| `service-workflow-catalog` | ≈ 120 | `when` + tham số (~25, dùng hàm `when` của contracts — T-06-10), `PreviewPorts` + `base` / `warnings` / `teamRestrictions` (~60), `budgetCap`, `decisions` (~35); 221 → ≈ 340 / 1 000 (trần ADR-014 §4), chưa tính phần F05 |
| `engine-host` | ≈ 40 | Nối hai port |
| `contracts` | ≈ 90 (+ test) | Schema preview, mã `reason`, fixture |

Trần lõi 6 000 dòng cố định (ADR-014 §1); 90 dòng lõi của F02 đã nằm trong tổng lõi cuối Phase 2 dự kiến ~5 100 (ADR-014 §3).

### 5. Test

- Unit contracts: schema preview mới; fixture `fix-ticket` dùng chung UI / engine / CLI (giữ AC-02-08).
- Kịch bản engine (provider-fake, repo git tạm có remote bare cục bộ): `implement` tạo session đúng `request` /
  `workflowId` / tiêu đề và chạy tới bước đầu (AC-02-01); `fix-ticket` `abc` → `validation_failed` ở `params.ticket`, không
  có session (AC-02-02); `worktree` không project (AC-02-05); project `needs_retrust` → `trust_required` (AC-02-13); budget
  1M / 3M với trần 2M (AC-02-14); `main` local cũ hơn `origin/main` → `base` của preview đúng sha, base local → sha cũ +
  `configDiffersFromTeam` (AC-02-12); Xem trước = snapshot (giữ AC-02-06).
- UI (Vitest + engine giả): lỗi tại trường, nút Bắt đầu vô hiệu kèm lý do, link mở màn tin cậy lại, bàn phím toàn hộp
  thoại (giữ AC-02-11).
- E2E Playwright trên bản đóng gói sau M2 (engine thật, provider-fake) + ảnh chuẩn VI/JA; thread Duet của T-02-12 tự tạo,
  xem và commit ảnh chuẩn vào cùng PR (câu hỏi 10 của PR #147, Owner chốt 2026-12-15). Không test nào cần `AIDEV_REAL=1`.

### 6. Rủi ro

- Cổng tạo session dùng chung với F12 (AC-12-02, AC-12-31) và F10 (danh tính, AC-10-16): cài một chỗ (lõi `create.ts` +
  `gate` của `service-project`, đọc `.aidev/` qua `service-config`), các feature kia chỉ thêm test, tránh hai bản kiểm.
- Xem trước phụ thuộc nhiều nguồn (F10 base, F12 ràng buộc nhóm, F14 cài đặt Jev): UI làm trên engine giả theo contract
  T-02-05; contract đổi sau M0 → làm lại UI. Giữ phần preview của các nguồn đó trong `PreviewPorts` để test giả được.
- Đọc commit cấu hình mỗi lần mở Xem trước có thể chậm trên repo lớn: chỉ dùng git cục bộ, không fetch (Q2-F02-4),
  đo thời gian trong E2E.

### 7. Câu hỏi mở cho Owner

- **Q2-F02-1** — "Base local" (R7) cần chọn branch local, nhưng 02 §11 / F02 §6 chưa có query liệt kê branch. (a) Thêm
  query `project.branches({projectId, limit})` vào F02 §6 và 02 §11 (change request spec, contract trong T-02-05); (b) ô
  nhập tên branch, `workflow.preview` trả `not_found` nếu không có. Đề xuất (a) vì R7 ghi "chọn branch local".
- **Q2-F02-2** — R6b / AC-02-14 ghi budget đã chọn "ghi vào snapshot", còn 02 §3.10 không liệt kê budget trong snapshot
  (budget ở `sessions.budget_json`, resume còn tăng được — 02 §2.5). Đề xuất: hiểu "snapshot" là `sessions.budget_json`
  ghi lúc tạo (và payload `session_created`), không đưa vào hash `workflow_snapshots`; AC-02-14 kiểm `session.get().budget`.
- **Q2-F02-3** — R6b ghi trần "(workflow, project, app — 02 §14.2)", nhưng 02 §12 / §14.2 và F12 R9 không có trần budget
  theo project. Đề xuất: Phase 2 trần = min(budget workflow, trần app của F12 R9); trần theo project ghi vào `ideas.md`.
  **Owner chốt 2026-12-21:** trần chỉ là trần app của F12 R9 (`budgetCap`); budget workflow là giá trị mặc định, người dùng
  đặt cao hơn được trong trần app. Không có trần theo project ở Phase 2.
- **Q2-F02-4** — Xem trước có fetch không? Đề xuất: không fetch khi mở hộp thoại; dùng `origin/<base>` hiện có +
  `fetchedAt`; session fetch (gộp 60 s) và chốt `baseSha` lúc tạo session theo đề xuất Q-F10-1, nên `baseSha` thật có thể
  mới hơn Xem trước và snapshot ghi sha thật. Trả lời cùng lúc với Q-F10-1. AC-02-12 dựng ref `origin/main` sẵn trong test.
