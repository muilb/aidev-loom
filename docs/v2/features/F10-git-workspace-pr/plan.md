# F10 — Workspace git, commit, PR: plan Phase 2

> Trạng thái: **approved** (Owner duyệt khi merge PR #148, 2026-12-15; plan chạm kernel / contracts, 03 §3 bước 3).

F10 thuộc trọn Phase 2 (spec không có dòng "Theo phase"): R1–R10 và AC-10-01 … AC-10-19
([spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Luồng **B** (kế hoạch Phase 2 §6): worktree, fetch `origin/<base>`, namespace
branch, danh tính + trailer, push đúng `checkedSha`, `git.commit`, `git.pr`, LFS / submodule, khoá repo INV-19. INV giao
cho F10: INV-19; INV-06 và INV-08 phần push / PR (phần policy / `checkedSha` ở F08). E2E `git.pr` dùng remote bare cục bộ +
`gh` giả, không cần mạng (Q8).

Nhiều dev trên một repo (README §5, kế hoạch §3), phần thuộc F10: base `origin/<base>` sau fetch (gộp fetch), namespace
`aidev/<user>/…` và chống trùng `seq` giữa hai bản app, danh tính dev + trailer, LFS / submodule, chỉ push / dọn trong
namespace của mình. Phần F12: hiện / đổi namespace (R3c), badge base cũ / thiếu danh tính (R22), tab Repo lớn (R3d), ràng
buộc nhóm (R2c); phần F02: tuỳ chọn "base local" (R7); phần F03: header branch / "base có thể cũ", nút Fork.

## 1. Module chạm tới

| Module | Việc | Mức dự kiến |
|---|---|---|
| `contracts` (N-b) | `WorkspaceInfo` (= `sessions.workspace_json`, F10 §6), `BaseStatus`, mở rộng `Workspace` (fetch / resolve base, tên branch, commit có danh tính + trailer, base status, PR, dọn dẹp), lý do `WorkspaceErrorReason` mới; `with` của `git.commit` (`message`) và `git.pr` (rỗng, `.strict()`); output `git.commit` (`{sha, empty}`) / `git.pr` (`{kind, url?, pushedSha, baseStatus?}`); payload event `workspace_created`, `pushed`, `pr_created`, `base_conflict`; `session.fork` (nếu chưa có); API dọn dẹp (Q-F10-2) | 2 |
| `adapters/git` | tên branch + namespace + chống trùng (R1); fetch base có gộp 60 s, timeout 120 s, trong khoá repo (R1c); worktree đủ (R1, R1d, R1e: LFS bắt buộc, submodule có timeout, `realpath.native` R10); commit (R4: danh tính, trailer, `--no-verify`, `baseSha` là tổ tiên HEAD); push + PR (R5, R6, R7: chỉ `refs/heads/aidev/<user>/`, không force, non-ff → lỗi kèm gợi ý, `gh` / compare / local); `merge-tree` base status (R5b); dọn worktree / branch remote trong namespace (R9) | 1 |
| `kernel` (lõi) | vòng đời workspace: tạo worktree khi session `running` lần đầu, ghi `workspace_json` + event `workspace_created` cùng transaction; gọi cổng tiền kiểm khi tạo session; `GitGateway` trong `StepContext` (commit kèm agent đã ghi file, dữ liệu mục nguồn gốc PR, base status); `session.fork` (R8) | 2 |
| `services/project` | tiền kiểm F10 khi tạo session, bổ sung cho cổng tạo session của F12 (danh tính do cổng đó kiểm): namespace, `git lfs`, base / fetch → `config_error` / `workspace_error`; cấu hình `.aidev/` (nếu cần) đọc qua `service-config`; sau mỗi lần fetch gọi tin cậy lại của `service-config`; lệnh dọn worktree / branch remote (R9) | 2 |
| `services/config` (`@aidev/service-config`, ADR-014 §2) | tin cậy lại sau fetch (F12 R2b): so lại tập lệnh `.aidev/` của bản nhóm mới bằng phép so của T-12-15 → `needs_retrust`. F10 không thêm code ở đây, chỉ gọi; `service-project` phụ thuộc `service-config` | — (chỉ gọi) |
| `steps/git-commit`, `steps/git-pr` | message theo template, `head_before` / `head_after`; `git.pr`: HEAD == `checkedSha` (INV-06), base status + event `base_conflict` + mục "Xung đột với base", mục nguồn gốc (R6), push đúng sha + PR | 1 |
| `engine-host` | nối adapter (`RepoMutex` dùng chung, `gh` resolve tuyệt đối, thư mục `<AIDEV_HOME>/worktrees/`) vào runtime | 2 |

Dùng chung: migration 003 (T-06-08) thêm cột `sessions.workspace_json`; snapshot (T-06-45, khe do T-08-12 điền) ghi `teamConfigSha`; runner
(T-06-11). Cổng INV-08 (`git.pr` chỉ nhận `checkedSha` từ `policy` passed ngay trước) ở T-08-08. Namespace do dev đổi lưu ở
project (T-12-14); trường base của `session.create` (T-02-05, T-02-06).

## 2. Interface (rút gọn)

```ts
// contracts — sessions.workspace_json (F10 §6)
interface WorkspaceInfo {
  path: string; branch: string; baseSha: string; baseBranch: string; baseRef: string;   // 'origin/<b>' | '<b>'
  fetchedAt?: number; fetchStale?: boolean; teamConfigSha?: string; sparse?: string[]; lfs: boolean; submodules: boolean;
}
interface BaseStatus { aheadBy: number; conflicts: string[] }

// contracts/process.ts — mở rộng Workspace (cài đặt ở adapters/git)
interface Workspace /* phần thêm */ {
  resolveBase(req: { repo: string; baseBranch: string; mode: 'remote' | 'local' | { forkSha: string } }):
    Promise<{ baseSha: string; baseRef: string; fetchedAt?: number; stale: boolean }>;      // gộp fetch 60 s (R1c)
  branchName(req: { repo: string; user: string; seq: number; title: string; workflowId: string }): Promise<string>;  // R1, -2, -3…
  commit(req: { worktree: string; message: string; identity: GitIdentity; trailers: Trailer[]; baseSha: string;
                sign: boolean; signal?: AbortSignalLike }): Promise<{ sha: string | null }>;   // R4
  baseStatus(req: { worktree: string; baseRef: string; baseSha: string; sha: string }): Promise<BaseStatus | null>;  // R5b
  createPr(req: { worktree: string; branch: string; baseBranch: string; body: string; user: string }):
    Promise<{ kind: 'pr' | 'compare' | 'local'; url?: string }>;                              // R6
}
// pushChecked (đã có từ S6) thêm: chỉ refs/heads/aidev/<user>/…, non-ff → `non_fast_forward` (R5, R7)

// kernel — StepContext.git (02 §4)
interface GitGateway {
  commit(message: string): Promise<{ sha: string | null }>;  // danh tính + trailer Aidev-Session / Aidev-Workflow / AI-Agent
  baseStatus(): Promise<BaseStatus | null>;
  pushAndPr(): Promise<GitPrOutput>;                          // checkedSha chỉ từ policy passed ngay trước (T-08-08)
}
```

## 3. Dữ liệu / migration

- Không migration riêng. Cột `sessions.workspace_json` (F10 §6) xin đưa vào migration 003 (T-06-08, "cột mới của bảng cũ").
- `step_runs.head_before` / `head_after` (đã có) cho `git.commit`; `step_runs.output_json` của `git.pr` theo F10 §6.
- Trailer `AI-Agent` lấy từ `agent_turns` của các step run có ghi file kể từ commit trước (provider / model); `Aidev-Workflow`
  dùng 8 ký tự đầu hash snapshot.
- Mục nguồn gốc PR đọc từ dữ liệu sẵn có: `step_runs` (check, `checkedSha`), `approvals` / event `policy_override`, `findings`
  `dismissed` kèm lý do, `decisions`, snapshot (provider / model từng vai trò); verdict review và commit memory thêm vào khi
  F07 / F15 có (Phase 3).

## 4. Ngân sách LOC

- **Lõi `kernel`: khoảng 230 dòng** — vòng đời workspace + gọi tiền kiểm (≈ 90), `GitGateway` (commit, nguồn gốc PR, base
  status; ≈ 90), `session.fork` (≈ 50). Lõi chỉ giữ phần cần transaction / `StepContext`; tiền kiểm và dọn dẹp ở `service-project`,
  fetch / gộp fetch ở adapter. Trần lõi 6 000 dòng cố định (ADR-014 §1); 230 dòng này đã nằm trong tổng lõi cuối Phase 2 dự kiến
  ~5 100 (ADR-014 §3).
- `service-project`: khoảng 150 dòng (tiền kiểm 60, gọi tin cậy lại của `service-config` sau fetch 10, dọn dẹp 80).
- `service-config`: 0 dòng của F10 (phép so tin cậy lại là của F12 T-12-15 / F08 T-08-12).
- `adapters/git`: khoảng 900 dòng mới, chia file ≤ 400 dòng (`branch.ts`, `fetch.ts`, `commit.ts`, `push.ts`, `pr.ts`,
  `base-status.ts`, `cleanup.ts`).
- `steps`: `git.commit` ≈ 60, `git.pr` ≈ 200.

## 5. Test

- Adapter (git thật trong thư mục tạm + remote bare cục bộ): slug / namespace / hậu tố (AC-10-10, 13, 14), fetch gộp và fetch
  lỗi (AC-10-18), base `origin` / local (AC-10-15), danh tính + trailer (AC-10-16), `reset --hard` (AC-10-04), `.lock` giả
  (AC-10-11), push tới `main` / namespace khác bị từ chối kể cả gọi trực tiếp (AC-10-07, 14), hook `pre-push` giả (AC-10-01),
  không remote → `local` (AC-10-06), LFS (AC-10-17), `merge-tree` (AC-10-12), dọn chỉ trong namespace (AC-10-19).
- `gh` giả (Q8): script `.ts` trong testkit; shim `.cmd` / `.sh` sinh vào thư mục tạm lúc chạy test, không commit (file `.cmd` / `.sh` mới vào repo là mức 2 theo `scripts/risk-level`) ghi lại đối số + stdin, trả URL PR; có / không có label
  `aidev`, chưa đăng nhập → compare.
- Kịch bản engine (`engine-host/test`, `provider-fake`): `commit → check → policy → pr` tới remote bare (AC-10-02, 03, 12),
  fork (AC-10-08); song song + nhiều dev theo 02 §17: 4 session × 5 commit + push, chạy lặp 20 lần, `git fsck` sạch
  (AC-10-09, INV-19), hai `AIDEV_HOME` cùng `seq` (AC-10-13).
- Windows: AC-10-05 (khoảng trắng + Unicode + TEMP 8.3) chạy trong CI `windows-latest`; ổ đĩa của runner có thể tắt tên 8.3
  (test tự `skip` có lý do như `paths.test.ts`), nên thêm một task `local` chạy trên máy Windows của Owner và ghi kết quả.

## 6. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Bộ test song song chậm / chập chờn (20 lần) | Cấu hình `vitest.slow` sẵn có của `adapters/git`; chạy trong CI riêng, cách ly kèm issue nếu chập chờn (03 §5) |
| Fetch giữ khoá repo lâu | Chỉ branch base, `--no-tags`, timeout 120 s, gộp 60 s (02 §14.1) |
| `gh` khác phiên bản / chưa đăng nhập | Chỉ dùng `gh pr create`, `gh label list`, `gh api user`; lỗi → compare link, không fail PR |
| Push nhầm branch người khác | Kiểm namespace trong adapter (R7), test gọi trực tiếp (AC-10-07, 14); không bao giờ force |
| LFS im lặng không đẩy | Thứ tự `lfs push` trước ref (ADR-006), test clone mới lấy nội dung thật (AC-10-17) |
| `service-project` gần trần cùng F12 | Đọc `.aidev/` đã sang `service-config` (ADR-014 §2); `service-project` dự kiến ≈ 1 040 / trần 1 600 (ADR-014 §4, đã duyệt). Phiên điều phối cộng dự kiến; dọn dẹp có thể dời sang `engine-host` nếu vượt |

## 7. Câu hỏi mở cho Owner

- **Q-F10-1** — Thời điểm fetch và chốt base: F10 R1 ghi "tạo worktree khi session chuyển `running` lần đầu … base mặc
  định `origin/<baseBranch>` ngay sau khi fetch", còn 02 §3.9 / §3.10 coi commit base là commit cấu hình và snapshot được băm
  **lúc tạo session**. Đề xuất: fetch (có gộp 60 s) và chốt `baseSha` lúc tạo session, snapshot đọc `.aidev/` từ `baseSha`;
  worktree tạo khi `running` lần đầu từ `baseSha` đã chốt. T-10-08 chờ câu trả lời.
  **Đã chốt (Owner, 2026-12-17):** theo đề xuất; giữ INV-04, chỉ sửa câu đầu của F10 R1.
- **Q-F10-2** — Dọn worktree và dọn branch trên remote (F10 R9, F12 R3d) chưa có tên lệnh ở 02 §11 / F12 §6. Đề xuất
  `project.cleanupWorktrees({projectId, olderThanDays, dryRun})`, `project.remoteBranches({projectId})`,
  `project.deleteRemoteBranches({projectId, branches})`; hoặc để plan F12 đặt tên (T-12-32).
  **Đã chốt (Owner, 2026-12-17):** dùng ba tên đề xuất, ghi vào F12 §6; contract thêm bằng PR contracts riêng mức 2 vào `main`.
- **Q-F10-3** — R4 "không gpg trừ khi project bật" nhưng F12 chưa có cài đặt nào bật ký commit. Đề xuất Phase 2 luôn
  `--no-gpg-sign`, thêm cài đặt khi có yêu cầu (ghi `ideas.md`).

---

# Plan Phase 3: tạo PR ở GitLab và host khác (R6b–R6e)

> Trạng thái: **approved** (Owner duyệt khi gộp plan, 2026-12-30; chạm `contracts`, lõi và package dịch vụ mức 2, 03 §3 bước 3). Lựa chọn ở P3.5.

Phạm vi: [spec R6, R6b–R6e](spec.md#4-hành-vi), AC-10-20 … AC-10-28. Số đo lấy ngày 2026-12-30 trên `int/p3-board` @ `6f447cd6`.

## P3.1 Tóm tắt

- **12 task**, mỗi task một PR dưới 400 dòng. Không thêm thư viện, không migration, không ADR, không nâng trần.
- Lõi thêm khoảng 40 dòng (7 867 / 9 000 hiện nay).
- Chia hai nửa dùng được riêng. **Nửa đầu** (T-10-22 … T-10-26, T-10-29): khai báo loại host, link đúng, sao chép nội dung PR. **Nửa sau** (T-10-27, T-10-28,
  T-10-30 … T-10-32): project tự khai báo lệnh tạo PR, ví dụ `glab`.
- **Phụ thuộc F08.** `service-config` đang 1 199 / 1 200. T-08-23 (package `service-project-checks`, Q-F08-8) lấy ra khoảng 55 dòng;
  T-10-25 (~40 dòng) và T-10-33 (~8 dòng) dùng chỗ đó. Owner đã chọn Q-F08-8 cùng ngày.

## P3.2 Module chạm tới

| Module | Việc | Dòng | Mức |
|---|---|---|---|
| `contracts` | file mới `pr-config.ts`: khối `pr` của `project.yaml`, quy tắc chỗ thế; file mới `pr-host.ts`: đoán host và dựng link (hàm thuần, chuyển từ `adapters/git`); output `git.pr`, event, `TrustCommand.kind` thêm `pr.create`, `project.config.pr`, query `session.prContent` | ~220 | 2 |
| `adapters/git` | `pr.ts` (105 dòng) chỉ còn thứ tự ba cách của R6; `gh` sang `pr-gh.ts`; `compare` không có `url` thay cho `local` khi đã push | ~60 | 1 |
| `adapters/process` | file mới `pr-command.ts`: thế đối số, file body tạm, chạy 120 giây, lấy URL ở dòng cuối, 2 KB cuối của stderr | ~120 | 2 |
| `services/config` | `pr.create` vào tập lệnh phải tin cậy; `project.config` trả `pr` | ~40 | 2 |
| `kernel` | khối `pr` vào snapshot; `git-gateway` ghi các khoá mới; `session.prContent` ở `session/git-view.ts` | ~40 | 2 |
| `engine-host` | file mới `pr-command.ts`: so tin cậy, làm sạch cây, rồi chạy | ~70 | 2 |
| `apps/ui` | header session, màn tin cậy, tab Tổng quan | ~200 | 1 |

`session.prContent` ở lõi, không ở `service-views`: gói đó còn 7 dòng, và lõi đã có chỗ đọc output `git.pr`.

## P3.3 Cách làm

- **Hàm thuần ở `contracts`.** `service-config` cần loại host để hiện ở tab Tổng quan nhưng không được import `adapters`; đặt ở `contracts` thì hai bên dùng
  chung một cách đoán.
- **Snapshot.** Khoá `pr` chỉ có khi project khai báo, nên session của project không khai báo giữ nguyên hash như hôm nay. `commandsHash` cũng vậy.
- **Thứ tự tạo PR (R6).** Mỗi cách là một hàm trả `{url}` hoặc lý do không ra được PR. Một chỗ duy nhất chọn thứ tự và ghi `via`, `fallbackReason`.
  `gh` chưa đăng nhập không phải lỗi, nên không ghi lý do.
- **Lệnh của project (R6e).** Đọc từ snapshot, so tin cậy, làm sạch cây như bước check, thế bốn chỗ thế, chạy qua `ProcessRunner`. Thế giá trị
  **chỉ một lượt** trên mẫu gốc: chữ trông như chỗ thế nằm trong giá trị vừa thế (tiêu đề có `{body_file}`) giữ nguyên; T-10-27 có ca kiểm cho việc này. Mỗi lỗi có một mã riêng và
  rơi về link; bước không hỏng vì branch đã ở trên remote. File body nằm ngoài worktree và luôn được xoá.
- **App cũ gặp khoá mới** (02 §12.1). Hôm nay file được kiểm schema trước khi đọc `requires`, nên app cũ báo "sai schema". T-10-33 đọc `schema` và `requires` trước:
  bản app không thoả thì báo cần cập nhật. Bản đã cài trước đó không đổi được, nên làm task này sớm.
- **Dữ liệu cũ.** Output `local` đã lưu vẫn đọc được. Schema mới chỉ nới: `compare` được vắng `url`.

## P3.4 Thứ tự

| Lượt | Task | Chờ |
|---|---|---|
| 1 | T-10-22, T-10-23 `contracts` | duyệt plan |
| 1 | T-10-33 `requires` đọc trước schema | T-08-23 |
| 2 | T-10-24 host, link, thứ tự · T-10-25 tin cậy · T-10-27 chạy lệnh | lượt 1; T-10-25 làm sau T-10-33, vì `service-config` sát trần |
| 3 | T-10-26 lõi · T-10-30 giao diện tin cậy, tổng quan | T-10-24; T-10-25 |
| 4 | T-10-28 nối engine · T-10-29 giao diện kết quả | lượt 2, 3 |
| 5 | T-10-31 kịch bản, rồi T-10-32 thử GitLab thật | lượt 4 |

## P3.5 Các câu đã chốt

- **Q-F10-4 — Thử trên GitLab thật.** **Chưa chọn, hỏi khi tới lúc thử.** Test tự động dùng chương trình giả, không cần mạng. Muốn chắc `glab` chạy đúng thì cần một project GitLab thử.
  - **A (đề xuất):** Owner chọn một project thử, máy Windows đã đăng nhập `glab`, chạy tay một lần ở T-10-32. Các task khác không chờ việc này.
  - B: bỏ bước thử tay, chỉ dựa vào test tự động, ghi rõ là chưa thử với `glab` thật.
- **Q-F10-6 — Làm nửa đầu trước rồi dừng xem?** **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **làm liền cả hai nửa**, nửa đầu vào `int` trước. Nửa đầu đã đủ để dùng với GitLab: link đúng và
  sao chép nội dung; nửa sau bớt cho người dùng bước mở trang và dán.

## P3.6 Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Đối số chứa tiêu đề do người dùng gõ | Không qua shell; mỗi chỗ thế nằm trong một đối số, sau phần chữ cố định; AC-10-24 thử ký tự đặc biệt trên Windows |
| Nhiều test đang chờ `local` khi remote là thư mục | Sửa trong T-10-24 theo danh sách ở spec §6; PR liệt kê từng test đổi kỳ vọng |
| Chạy lại bước tạo hai PR | `gh` đã có kiểm PR đang mở; lệnh của project phải tự trả URL cũ (R6e), hướng dẫn có ví dụ cho `glab` |
| Trùng file với F08 ở `service-config` | T-10-25 chờ T-08-23; cùng một máy giữ cả hai |

# Plan Phase 3: review rồi sửa trên PR (R8b, R11–R16)

> Trạng thái: đã duyệt cùng đặc tả và [ADR-030](../../../adr/ADR-030-pr-review-feedback.md) (Owner, 2026-12-30, PR #854).

Phạm vi: F10 R8b, R11–R16 (AC-10-29 … 44); F03 R1e, R16 (AC-03-29 … 31); F17 R17, R23, R23c (AC-17-13, 42 … 45). Đo ngày 2026-12-30 trên `int/p3-board` @ `6f447cd6`.

## P4.1 Tóm tắt

- **11 task**, mỗi task một PR dưới 400 dòng. Một package mới, một migration (**011**), không thêm thư viện, không nâng trần nào. Trạm không đổi.
- Làm ngay sau F17, trước F07. F17 dùng migration **012**, F07 lấy số kế tiếp lúc gộp (dự kiến 013).
- Thứ tự: T-10-34 trước. Sau đó ba nhánh song song: đọc PR (35 → 36 → 37), đẩy vào PR cũ (38, rồi 43), và khung màn hình (40, dùng dữ liệu giả). T-10-39 nối chúng lại,
  rồi 41, 45 và 42.

## P4.2 Module chạm tới

| Module | Việc | Dòng | Mức |
|---|---|---|---|
| `contracts` | `pr-feedback.ts` (kiểu góp ý, lệnh, topic), `pr-feedback-request.ts` (soạn yêu cầu, hàm thuần), `continues`, output `git.pr`, hai event, `session.resume.newPr` | ~230 | 2 |
| `adapters/git` | `pr-read.ts` (truy vấn, đọc kết quả), `pr-body.ts` (thay khối của app khi còn nguyên), `push.ts` nhận branch đích và commit mong đợi, hỏi commit nối tiếp và người viết | ~270 | 2 |
| `adapters/store` | migration 011: `pr_watch`, `pr_feedback_given`, cột `board_accept.pr_target` | ~40 | 2 |
| `services/pr-feedback` (mới) | lưu lần đọc, lịch đọc, điều kiện sửa tiếp, chọn và giao | ~420 / 600 | 2 |
| `kernel` | `continues` lúc tách session; `git-gateway` đẩy tiếp; `session.resume` bỏ `continues` | ~70 (7 867 / 9 000) | 2 |
| `engine-host` | nối cổng đọc PR, đồng hồ, cổng cho `service-board` | ~80 | 2 |
| `services/board` | nơi sửa ở màn nhận, session trước lấy theo PR, lý do chờ | ~70 (1 268 / 1 600) | 2 |
| `services/board-take` (sát trần: đo lại trước T-10-45, thiếu chỗ thì tách gói, không nâng trần) | một lý do chờ mới; "Dừng hết" hỏi thêm session sửa theo góp ý qua cổng do `engine-host` nối | ~25 (461 / 500) | 2 |
| `apps/ui` | dòng ở header, màn chọn, dòng trên thẻ, màn nhận | ~450 | 1 |

`service-views` (1 393 / 1 400) và `service-review` (598 / 600) không đổi: màn hình hỏi thẳng `pr.feedback`.

## P4.3 Điểm thiết kế

- **Nơi đẩy lên tách khỏi branch của worktree.** Worktree cũ có thể còn giữ branch của PR, và git không cho hai worktree cùng một branch. Vì vậy session sửa có branch riêng, chỉ
  refspec lúc đẩy trỏ sang branch của PR.
- **Commit nối tiếp (điều kiện 3).** Fetch branch của PR, rồi hỏi git commit app đẩy lần trước có phải tổ tiên của commit cuối không. Danh sách commit lấy bằng
  `git rev-list <commit cuối> --not <commit của app> origin/<base>`, cho ra số lượng, người viết. File đổi lấy theo từng commit đó; commit gộp chỉ tính file khác với mọi cha,
  nên "Update branch" không kéo file của base vào.
  Màn chọn gửi kèm commit cuối đã hiện; khác lúc giao thì `feedback_changed`.
- **Khối trong mô tả PR.** `git.pr` lưu mã băm của khối vừa viết trong output. Lần sau chỉ thay khối có mã băm đúng như vậy, nên chữ người khác viết vào khối hay khối giả không bị app đè hay nhận là của mình.
- **Biết session nào là session sửa.** `pr_feedback_given` luôn có ít nhất một dòng cho mỗi lần giao; "Dừng hết" và `fix_running` cùng dựa vào đó.
- **Kiểm trước khi đẩy không dùng force.** Đọc commit cuối trên remote, bằng `continues.sha` mới đẩy; bằng `checkedSha` thì coi là đã đẩy. Có người chen vào giữa hai lệnh thì git tự
  từ chối vì non-fast-forward.
- **Session trước của thẻ tìm theo link PR, không theo `board_link`.** Session sửa theo góp ý không giữ thẻ nên không có dòng ở `board_link`. `previousSession` lấy session mới nhất đã đẩy
  lên đúng PR đó, miễn là chuỗi tách session bắt đầu từ một session của thẻ.
- **Góp ý lưu một chỗ.** `pr_watch.snapshot_json` là cả lần đọc; không tách bảng từng góp ý vì mỗi lần đọc thay toàn bộ và luôn hiện cùng nhau.
- **Dọn dữ liệu session** (F13 R9) xoá luôn dòng của session ở hai bảng mới.

## P4.4 Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Lượt gọi GitHub tốn hơn ước tính | T-10-35 đo trên PR thật và ghi số vào PR; T-10-37 chỉ làm sau khi có số |
| `gh` trên Windows đổi định dạng hay nằm ở file `.cmd` | Dùng lại client `gh` đang có; T-10-42 thử `gh` thật trên Windows |
| Hai lần sửa chồng lên một PR | Một PR chỉ có một session sửa chưa kết thúc (`fix_running`); thẻ chờ theo R23c |
| Người dùng sửa mô tả PR trong lúc app cập nhật | Đọc ngay trước khi ghi, chỉ thay khối của app; khoảng hở vài giây còn lại chấp nhận |
| `gh` không có quyền sửa mô tả | Bước vẫn đạt, màn session ghi "mô tả PR chưa cập nhật" |

# Plan Phase 3: AI review một PR đang mở (R17–R24)

> Trạng thái: chờ Owner duyệt khi gộp PR đặc tả. Quyết định ở [ADR-036](../../../adr/ADR-036-review-open-pr.md).

## P5.1 Tóm tắt
- **Phần A:** bắt đầu session từ một PR, workflow `review-pr`, kết quả nằm trong app. Dùng được ngay khi A xong.
- **Phần B:** chọn nhận xét và đăng lên PR; máy người viết đọc lại có nhãn "AI".
- Không thêm loại bước, không thêm cú pháp workflow. Code bắt đầu sau khi bước `review` (T-07-09), đính kèm theo yêu cầu (T-18-06) và phần nối đính kèm vào bước `review` có ở `int/p3-board`. Phần giao diện chờ thêm T-07-13, T-07-14 và T-18-10, vì sửa cùng màn.

## P5.2 Module chạm tới

| Module | Phần thêm |
|---|---|
| `contracts` | `pr-source.ts` (mục, trần, hàm soạn file), `pr-review-post.ts` (hàm soạn bản đăng, xếp dòng), `WorkspacePin.fromPr`, API, event |
| `adapters/git` | Đọc PR để review, lấy commit của PR vào ref riêng, gửi bản review, tìm mã đã đăng |
| `kernel` | Worktree từ `headSha`, commit cấu hình riêng, từ chối tách session; chỉ là vài nhánh ở chỗ đọc `workspace_pin_json` |
| `services/pr-review` (mới, trần 600) | Soạn nguồn, luật chọn workflow, trạng thái đăng |
| `services/pr-feedback` | Nhận ra dòng mã, cờ `ai` của góp ý |
| `apps/ui` | Phần "Bắt đầu từ" và "Nội dung từ PR" ở hộp Session mới; màn chọn để đăng; nút trên thẻ |

## P5.3 Điểm thiết kế
- **Một hàm soạn, hai nơi gọi.** Cửa sổ dùng để hiện, engine dùng để gửi. Cửa sổ chỉ gửi mã các mục bị bỏ, không gửi chữ của PR.
- **Dòng nào GitHub nhận** tính từ chính diff "điểm rẽ → commit đã review" trên máy, trước khi xem trước, nên bản xem trước đã đúng chỗ.
- **Provider nào dùng được** là một thuộc tính provider tự khai (`capabilities.prSource`, vắng = chưa). Engine và màn hình không xét tên provider; sau này mở thêm chỉ đổi một dòng khai báo.
- **Luật chọn workflow** đọc từ khai báo bước (có ghi file hay không), không theo tên workflow.

## P5.4 Rủi ro
- **Lấy nhầm cấu hình từ PR.** Mọi chỗ đọc `.aidev/` của session phải đi qua một hàm lấy commit cấu hình; AC-10-46 kiểm đủ từng loại file.
- **Đăng trùng hoặc đăng nhầm chỗ.** AC-10-57, AC-10-58; thử thật một lần ở repo thử trước khi đóng phần B.
- **Sót một đường vẫn chọn Codex.** Chọn agent, dự phòng lúc chạy và lúc mở lượt cùng hỏi một hàm; AC-10-63 kiểm từng đường.
- **PR rất lớn:** diff bị cắt ở 200 000 ký tự (F07 R1). Bản đầu chỉ báo phần chưa xem, không tự chia PR.

## P5.5 Đã đo, chưa đo
- Đã thử: `git fetch origin refs/pull/<số>/head` ở repo này trả đúng commit cuối của PR.
- Chưa thử: gửi bản review có nhận xét ở dòng ngoài phần thay đổi; thời gian với repo lớn; độ dài thật của góp ý trên PR nhiều vòng.
