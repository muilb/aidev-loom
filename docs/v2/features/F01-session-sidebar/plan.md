# F01 — Cây session: plan Phase 1 (Owner duyệt 2026-12-09)

AC Phase 1: AC-01-01, 05, 06, 07 (một phần), 08, 09, 11, 12, 14 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `kernel/views/tree.ts` | `session.tree({filter, projectId?, query?, cursor})` → `{chats, loose, projects[{project, roots, nextCursor, health}]}`; ≤ 50 gốc mỗi thư mục; lọc phía engine; `health` Phase 1 chỉ có `identityMissing` (các cờ khác luôn `false`) |
| `kernel/session/` | `rename / pin / archive` (archive session đang chạy = cancel rồi archive, cùng transaction cho mỗi bước) |
| `apps/ui/src/screens/sessions/tree/` | thứ tự R1, thư mục bung / thu gọn (nhớ trong `ui.*`), ký hiệu trạng thái R6 + ngoại lệ chat `○`, tooltip lý do chờ, menu chuột phải (mục Phase 1), phím trong cây, "Xem thêm", "+ Thêm project" |

## 2. Dữ liệu
Không thêm bảng. Index `sessions(project_id, updated_at)` (đã có trong 001) và tìm theo tiêu đề / yêu cầu / tên workflow:
đề xuất bảng FTS5 `sessions_fts` (trigram) trong migration 002 nếu LIKE không đạt AC-01-09 (< 100 ms với 1 000 session) —
đo trước ở T-01-01, chỉ thêm khi cần.

## 3. Test
- Engine: phân trang 120 gốc (AC-01-05), lọc 1 000 session < 100 ms (AC-01-09, đo trên runner Windows), archive đang chạy (AC-01-06).
- UI (engine giả): thứ tự (AC-01-01), bàn phím (AC-01-07), thang xám (AC-01-12 — so ảnh / kiểm ký hiệu), nhớ thu gọn (AC-01-08 qua E2E).
- Realtime ≤ 1 s qua topic `sessions` (AC-01-11).

## 4. Rủi ro
Cây dùng chung dữ liệu với nhiều màn → cache TanStack Query theo khoá `['tree', filter]`, invalidate theo event `sessions`; không poll (R12).

## Phase 2 — plan (draft, chờ Owner duyệt)

Nguồn: [kế hoạch Phase 2](../../../plans/phase2/README.md) §4 (F01 dời từ Phase 1), §6 (luồng U1, B, Làn 2), §10
(hai môi trường); [ADR-013](../../../adr/ADR-013-kernel-split.md) (`session.tree` nằm ở `service-views`, mức 1).

### 1. AC Phase 2
AC-01-03, 04, 07 (đủ), 10, 13 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

- AC-01-07 còn các mục R8 chưa làm ở Phase 1: Chạy lại, Mở thư mục worktree, Mở PR, Sao chép tên branch.
- AC-01-02 (cây con theo `seq`) ở Phase 4, không thuộc plan này.

### 2. Session con ở Phase 2
- Session con chỉ sinh ra từ bước `fanout` (F11), mà F11 thuộc Phase 4 (F11 spec, README §6). Phase 2 không có đường
  nào tạo session có `parent_id` trong app thật. F09 (`waiting(approval)`) và F02 không tạo session con.
- Bảng `sessions` đã có cột `parent_id` và index `sessions_parent` từ migration 001; `session.tree` Phase 1 đã gom con
  theo cha và tính `needsYouDescendant`.
- Vì vậy AC-01-03 và phần "cha của chúng" của AC-01-04 được kiểm ở Phase 2 bằng dữ liệu dựng sẵn: test của
  `service-views` chèn thẳng dòng `sessions` có `parent_id`, test UI dùng engine giả có cây cha–con. Kịch bản thật với
  fanout chạy khi có F11 (Phase 4). Owner xác nhận cách này ở câu hỏi Q1 (§11).

### 3. Module chạm tới

| Module | Việc |
|---|---|
| `packages/services/views/src/tree/` (`@aidev/service-views`, mức 1) | `session.tree`: có bộ lọc hoặc từ khoá thì `children` chỉ gồm con khớp, cha vẫn hiện để giữ ngữ cảnh (AC-01-04); `needsYouDescendant` theo `needsUser` của contracts (AC-01-03); `branch` đọc từ `sessions.workspace_json`, `prUrl` từ output bước `git.pr` (AC-01-13) |
| `apps/ui/src/screens/sessions/tree/` | `applyUpsert` tính lại chấm cam phụ của cha từ `children` khi con đổi trạng thái (AC-01-03); bộ lọc "Cần tôi" (AC-01-04); badge ⚠ thành nút mở màn Projects đúng tab (AC-01-10); menu R8 thêm 4 mục (AC-01-07, AC-01-13) |
| `apps/ui/src/screens/sessions/fake/` | engine giả: cây cha–con, lọc như `service-views`, `branch` / `prUrl`, `health.trustRequired` |
| `apps/desktop/src/{main,preload,shared}` (mức 2) | bridge `window.aidev.shell`: `openExternal(url)` chỉ `https://`, `openSessionFolder(sessionId)` (main tự hỏi engine đường dẫn worktree); hook E2E ghi lại thay vì mở thật |
| `apps/desktop/e2e/` | kịch bản AC-01-10, AC-01-13 trên bản đóng gói (Làn 2) |
| `locales/{vi,ja}/f01.json` | nhãn 4 mục menu mới, tên đọc của nút ⚠ |

### 4. Interface mới (rút gọn)

```ts
// packages/services/views/src/tree/ (hàm thuần, test riêng); riêng `nodeLinks` đặt ở lõi nếu Owner chọn Q2-(a), xem dưới
/** Con hiện dưới cha: không lọc → mọi con; có lọc / từ khoá → chỉ con khớp. `childCount` vẫn đếm đủ con. */
function visibleChildren(children: Row[], hit: (r: Row) => boolean, filtered: boolean): Row[];
/** `branch` từ `workspace_json.branch`; `prUrl` từ output `git.pr` mới nhất có `kind: 'pr'` và URL `https://`, còn lại null. */
function nodeLinks(r: { workspaceJson: string | null; prOutputJson: string | null }): { branch: string | null; prUrl: string | null };

// apps/ui/src/screens/sessions/tree/upsert.ts
/** Sau khi áp event: `needsYouDescendant` của cha = some(needsUser) trên `children`; giữ `childCount`, `branch`, `prUrl` cũ khi event không mang (Q2). */
function withDerived(root: SessionNode, old: SessionNode | undefined): SessionNode;

// apps/desktop/src/preload: thêm vào window.aidev
interface ShellBridge {
  /** Main kiểm lại: URL hợp lệ, giao thức đúng `https:`; khác → `{ok: false}`, không mở. */
  openExternal(url: string): Promise<BridgeResult<void>>;
  /** Main gọi `session.get` để lấy đường dẫn worktree; renderer không gửi đường dẫn. Thư mục không còn → lỗi có lý do. */
  openSessionFolder(sessionId: string): Promise<BridgeResult<void>>;
}
```

### 5. Dữ liệu / migration
- F01 không thêm bảng, không thêm cột.
- `branch` dựa trên cột `sessions.workspace_json` của F10 (F10 §6), thêm ở migration 003 (luồng N-b). `prUrl` đọc
  `step_runs.output_json` của bước `uses: git.pr` (F10 §6: `{kind, url?, pushedSha, baseStatus?}`), xác định bước
  `git.pr` qua snapshot workflow của session.
- Đọc thêm hai nguồn này không được làm hỏng AC-01-09 (< 100 ms với 1 000 session): T-01-09 chạy lại bài đo của T-01-01.

### 6. Contract cần ở M0
- `SessionNode` (`branch`, `prUrl` chỉ `https`, `needsYouDescendant`, `childCount`) và `ProjectHealth.trustRequired`
  đã có trong contracts Phase 1: không đổi.
- `session.get` cần trả đường dẫn worktree của session (F10 §6 `workspace_json.path`), để main mở thư mục theo
  `sessionId`. Header F03 (AC-03-14) và F10 §5 cũng cần `branch`, base của session; N-b chốt tên trường (ví dụ
  `SessionDetail.workspace: {path, branch, baseRef, baseSha, fetchedAt} | null`). T-01-12 dùng đúng tên N-b chốt.
- Migration 003 có cột `sessions.workspace_json` (F10, T-06-08).
- F01 không có task contracts riêng: phần workspace của `SessionDetail` thuộc T-03-05 / T-10-01 (PR #148).

### 7. Số dòng dự kiến thêm vào lõi `kernel`
**0 dòng.** Phần engine của F01 nằm ở `service-views` (mức 1) và UI. Nếu Owner chọn phương án (a) ở Q2 (topic
`sessions` mang `branch` / `prUrl` từ lõi), khoảng 20 dòng lõi tính vào F01: làm trong T-01-09 (luồng B). Bảng task đặt T-01-09 ở mức 2 theo phương án đề xuất (a); nếu Owner
chọn (b) hoặc (c), task không sửa lõi và hạ về mức 1. Plan F10 (PR #148) không tính phần này.

### 8. Chiến lược test
- `service-views` (Vitest, DB tạm, dữ liệu `parent_id` dựng sẵn): cha có 3 con, 1 con `waiting(approval)` →
  `needsYouDescendant = true`; con `waiting(children)` hoặc chat `waiting(input)` không tính (AC-01-03 engine). Bộ lọc
  `needs_me` → chỉ session cần người và cha của chúng, cha chỉ kèm con khớp, `childCount` vẫn là 3 (AC-01-04 engine).
  `branch` / `prUrl` từ `workspace_json` và output `git.pr` dựng sẵn; URL `http://` hoặc `kind: compare | local` →
  `prUrl = null` (AC-01-13 engine). Đo lại AC-01-09.
- UI (engine giả, Vitest + Testing Library): con chuyển `waiting` qua event `sessions` không reload → ký hiệu `●` của
  con và chấm phụ của cha trong ≤ 1 s (AC-01-03 UI, đồng hồ giả); bộ lọc "Cần tôi" (AC-01-04 UI); bấm ⚠ hoặc `Enter`
  trên ⚠ → màn Projects, đúng project, tab Tổng quan (AC-01-10 UI); menu đủ mục R8 chỉ bằng bàn phím (AC-01-07);
  "Mở PR" gọi `openExternal` với đúng `prUrl`, "Sao chép tên branch" chép đúng chuỗi (AC-01-13 UI).
- Desktop (Vitest, main giả lập `shell`): `openExternal` từ chối `http:`, `file:`, `javascript:`, chuỗi không phải URL;
  `openSessionFolder` không nhận đường dẫn từ renderer.
- E2E (Làn 2, runner `windows-latest`, bản đóng gói `provider-fake`, remote bare cục bộ + `gh` giả theo Q8 của kế hoạch):
  session `implement` tới PR → "Mở PR" (hook ghi URL) và "Sao chép tên branch" đúng `aidev/<user>/<seq>-<slug>`;
  project đổi lệnh check → ⚠, bấm → Projects › Tổng quan (AC-01-10, AC-01-13).
- Mở trình duyệt mặc định thật trên Windows: kiểm tay trong demo cuối phase (M3), không có task `local` riêng.

### 9. Ảnh chuẩn E2E màn Sessions
- Giao diện mặc định của cây không đổi khi không có ⚠ hay session con. Ảnh `vi-sessions.png`, `ja-sessions.png` chỉ đổi
  nếu kịch bản chụp có project mang ⚠ (nút ⚠ có thể khác kiểu chữ / viền so với `span` Phase 1).
- Nếu đổi: thread Duet của chính task gây đổi (T-01-11 hoặc T-01-15) chạy `e2e.yml` với `update_screenshots` trên nhánh
  PR, tải artifact `e2e-screenshot-baselines`, xem từng ảnh VI / JA rồi commit vào cùng PR, như cột Mô tả của hai task
  (cách làm chung cho mọi feature, Owner chốt 2026-12-15).

### 10. Rủi ro
- Topic `sessions` do lõi phát (`publishSession`) luôn gửi `needsYouDescendant: false`, `childCount: 0`,
  `branch: null`, `prUrl: null`. UI áp event tại chỗ ở bộ lọc "Tất cả" nên phải giữ hoặc tính lại các trường này, nếu
  không chấm cam phụ và mục "Mở PR" mất sau mỗi event. T-01-10 xử lý phần chấm cam; phần `branch` / `prUrl` theo Q2.
- Badge sức khoẻ không có topic realtime: tin cậy lại xảy ra khi engine đọc commit cấu hình (fetch, tạo session), cây chỉ
  biết khi tải lại. T-01-11 tải lại cây sau mọi lệnh `project.*` từ UI (gồm thêm, gỡ, đổi tên: lỗi B4 của chạy thử Phase 1); phần còn lại
  (đổi từ CLI, tin cậy lại khi engine tự fetch) theo Q3.
- Bridge mở URL / thư mục là bề mặt tấn công: main kiểm lại mọi đầu vào, renderer không bao giờ gửi đường dẫn.
- `workspace_json` và output `git.pr` là của F10, chưa có code: T-01-09 và T-01-15 chờ F10 và M1.
- Bridge dùng chung với F03 (link PR ở header, AC-03-14) và F10 §5 ("Mở thư mục"): chỉ một task làm (Q4).

### 11. Câu hỏi mở cho Owner
- **Q1 (đã chốt). Kiểm AC-01-03, AC-01-04 khi chưa có session con thật.** Phase 2 không có fanout (F11 ở Phase 4). Đề xuất: Phase 2
  kiểm bằng dữ liệu `parent_id` dựng sẵn (test `service-views`) và engine giả (test UI); `trace-check --phase 2` tính các
  test này. E2E với fanout thật thêm khi làm F11. **Owner chốt 2026-12-17:** theo đề xuất.
- **Q2. `branch` / `prUrl` trên topic `sessions`.** Event `session_upsert` của lõi không mang hai trường này, nên cây đang
  mở không biết khi session vừa có branch hay PR. Phương án: (a) `publishSession` của lõi điền hai trường từ cùng nguồn
  với `session.tree` (khoảng 20 dòng lõi, làm trong T-01-09 của luồng B, tính vào F01). Lõi không được import
  `packages/services/` (ADR-013 `kernel-no-services`), nên khi chọn (a) hàm thuần `nodeLinks` đặt ở lõi và export,
  `service-views` import từ lõi; (b) và (c) giữ `nodeLinks` ở `service-views`; (b) UI giữ giá trị cũ và gọi lại `session.tree`
  khi một session chuyển sang trạng thái cuối; (c) UI hỏi `session.get` khi mở menu. Đề xuất (a): một nguồn sự thật,
  không thêm lượt gọi.
- **Q3 (đã chốt). Badge ⚠ cập nhật realtime.** Không có topic mang `health`. Đề xuất: Phase 2 chưa thêm topic; cây tải lại sau
  mọi lệnh `project.*` từ UI (thêm, gỡ, đổi tên, cập nhật, tin cậy, fetch; B4 của chạy thử Phase 1) và khi tạo session bị
  lỗi `trust_required`. Nếu Owner muốn realtime đủ (ví dụ tin
  cậy lại do CLI), cần thêm topic `projects` vào contracts ở M0. **Owner chốt 2026-12-17:** theo đề xuất (T-01-11).
- **Q4. Ai làm bridge `openExternal` / `openSessionFolder`.** Dùng chung cho F01 (AC-01-13), F03 (AC-03-14), F10 §5. Đề
  xuất: F01 làm (T-01-12, luồng U1), F03 và F10 phụ thuộc task này.
- **Q5 (đã chốt). Lọc khi có bộ lọc khác "Cần tôi".** AC-01-04 chỉ nói "Cần tôi". Đề xuất: mọi bộ lọc và ô tìm dùng cùng quy tắc
  (cha giữ ngữ cảnh, chỉ kèm con khớp), cho dễ đoán. **Owner chốt 2026-12-17:** theo đề xuất.
- **Q6 (đã chốt). Trạng thái hiện "Chạy lại".** R8 không giới hạn; F03 R1 chỉ có Chạy lại ở trạng thái cuối. Đề xuất: theo R8, hiện
  ở mọi trạng thái (chỉ mở hộp thoại, không có tác dụng phụ). "Mở thư mục worktree" chỉ hiện khi session có worktree;
  worktree đã dọn (F10 R9) → báo lỗi có lý do. **Owner chốt 2026-12-22:** theo đề xuất (T-01-14, #439).
