# F08 — Step `check` và `policy`: plan Phase 2

> Trạng thái: **approved** (Owner duyệt khi merge PR #148, 2026-12-15; plan chạm kernel / contracts, 03 §3 bước 3).

F08 thuộc trọn Phase 2 (spec không có dòng "Theo phase"): R1–R11 và AC-08-01 … AC-08-11
([spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Luồng **C** (kế hoạch Phase 2 §6), gồm phía engine của INV-21 (không chạy lệnh
`.aidev/` chưa tin cậy). Phần lệnh / UI tin cậy lại (F12 R2b: diff lệnh kèm tác giả, màn tin cậy lại) là của F12,
ghi mã task F12 (T-12-15, T-12-27). INV giao cho F08: INV-07, INV-21 (engine), INV-06 và INV-08 (phần policy / `checkedSha`; phần push / PR
ở F10); thêm test INV-12 cho output check.

Nhiều dev trên một repo (kế hoạch §3), phần thuộc F08: policy áp **hợp** của bản nhóm (`origin/<base>`) và bản ở commit
cấu hình (02 §3.9, §8.2); phiên bản schema của `checks.yaml` / `policy.yaml` (02 §3.9b); tin cậy theo **nội dung** lệnh
ở commit cấu hình của từng session (base local, fork). `project.yaml` (`requires`, `restrict`) là F12 R2c.

## 1. Module chạm tới

| Module | Việc | Mức dự kiến |
|---|---|---|
| `contracts` (N-b) | schema `aidev/checks@1`, `aidev/policy@1` (`.strict()`), `DEFAULT_POLICY` + `mergePolicy` (hàm thuần, chỉ thêm), `with` của `check`, output `check` / `policy`, interface `CheckRunner`, query `project.checks`, command `project.selfTestChecks`, lý do step `dirty_tree`, `unchecked_commit` | 2 |
| `adapters/process` | `createCheckRunner`: cmd.exe theo ADR-006, env allowlist + `shared_cache` (R1b), `setup` theo hash lockfile, exit 0 / 2 / khác, JSON dòng cuối, 200 dòng cuối, output 10 MB → `output_limit`, exit 2 chạy lại ≤ 2 (R4), kill cả cây khi huỷ; khoá `exclusive` theo (project, nhóm) trong engine (R2b) | 2 |
| `adapters/git` | cây sạch đủ (02 §6.4: `clean -ffdx -e` cả trong submodule, `dirty_tree`); đọc diff cho policy (`diff --raw -z` có mode / rename / gitlink, numstat, `show <sha>:<path>`, commit trong `checkedSha..HEAD`) | 1 |
| `steps/check` | R1, R1c (cổng tin cậy từng lệnh), R2, R3, R3b (chỉ báo finding; kernel đổi trạng thái — 02 §3.7), R4, R5 (cache trong engine) | 1 |
| `steps/policy` | quy tắc v1 (R9) thuần trên dữ liệu diff; bước `policy`: R8, R10, R11, approval `policy_override` qua `ctx.human` (F09) | 2 (đường dẫn có `policy`) |
| `kernel` (lõi) | tự chèn `policy` ngay trước mỗi `git.pr` khi dựng snapshot (INV-08, AC-08-09); `git.pr` chỉ nhận `checkedSha` từ step run `policy` passed / override ngay trước (INV-08); ghi `step_runs.checked_sha`; snapshot mang policy đã hợp + tập lệnh đã tin cậy (INV-04, INV-21); tạo session gọi cổng cấu hình (R6) | 2 |
| `services/config` (`@aidev/service-config`, mới theo ADR-014 §2) | đọc `checks.yaml` / `policy.yaml` ở commit cấu hình + bản nhóm `origin/<base>` (đọc git qua port do `engine-host` nối — `service-config` không import `adapters`), kiểm major (02 §3.9b), hợp policy; R6; query `project.checks`; INV-21 phía engine lúc chạy: `assertCommandsTrusted(projectId, commands)` theo nội dung từng lệnh, dùng phép so tin cậy của F12 (T-12-15) | 2 |
| `services/project` (`@aidev/service-project`) | `project.selfTestChecks` (R7): điều phối worktree tạm + `CheckRunner`; đọc `checks.yaml` và kiểm tin cậy ở HEAD qua `service-config` (`service-project` phụ thuộc `service-config`, ADR-014 §2). Self-test ở lại đây vì nó chạy lệnh trong worktree, không chỉ đọc cấu hình | 2 |
| `engine-host` | nối `CheckRunner` (cache dùng chung `<AIDEV_HOME>/cache/<projectId>/`), port đọc git của `service-config` (cài bằng `adapters/git`, T-10-03), cổng cấu hình / tin cậy của `service-config` vào runtime | 2 |

Dùng chung của luồng A (F06): vòng đời finding + `step_run_feedback` (T-06-12), `goto` / `loop_counters` / `on_fail.feedback`
(T-06-11), snapshot (T-06-45), khung đăng ký step type (T-06-09), validate khung chung (T-06-10). Cổng tin cậy cũng dùng cho cổng tạo session của F12 (T-12-18).
Feedback vào prompt agent là F06 R1 (T-06-18). Guard script (`guards.yaml` `run`) dùng cùng cổng tin
cậy (T-06-23). UI tab Kiểm tra là F03, tab Checks + nút Self-test là F12 R23.

## 2. Interface (rút gọn)

```ts
// contracts/process.ts — kernel / steps chỉ biết interface (01 §3.1)
interface CheckDef { name: string; run: string; setup?: string; timeoutSec: number; exclusive?: string; continueOnFail: boolean }
interface CheckRunRequest {
  projectId: string; sessionSeq: number; worktree: string; def: CheckDef;
  cacheDirs: readonly string[]; sharedCache: Readonly<Record<string, string>>;   // tên biến env → tên thư mục cache dùng chung
  signal: AbortSignalLike; onWait?(holder: { sessionSeq: number; check: string }): void;   // R2b
}
interface CheckRunResult {
  name: string; status: 'passed' | 'failed' | 'env_error' | 'cancelled'; exitCode: number | null; durationMs: number;
  summary: string | null; findings: CheckFinding[]; outputPath: string; reason?: 'output_limit' | 'timeout'; cached: boolean;
}
interface CheckRunner { run(req: CheckRunRequest): Promise<CheckRunResult> }   // cây sạch + setup + chạy + chạy lại exit 2

// contracts — output bước (F08 §6) và policy
interface CheckStepOutput { checkedSha: string; results: CheckRunResult[] }
interface PolicyViolation { rule: PolicyRule; file: string | null; detail: string; heuristic: boolean }  // heuristic → "có thể sai"
interface PolicyStepOutput { checkedSha: string; violations: PolicyViolation[]; overridden: boolean }
function mergePolicy(base: PolicyFile, ...adds: PolicyFile[]): PolicyFile   // mặc định ∪ nhóm ∪ commit cấu hình

// service-config — cổng do engine-host nối vào runtime (ADR-014 §2)
interface ConfigGitPort { show(projectId: string, sha: string, path: string): Promise<string | null>; teamSha(projectId: string): Promise<string | null> }  // engine-host cài bằng adapters/git
interface ProjectConfigPort {
  checks(projectId: string, configSha: string): Promise<ChecksFile | null>;                  // major lạ → null + lý do (02 §3.9b)
  policy(projectId: string, configSha: string, teamSha: string | null): Promise<PolicyFile>;  // major lạ → config_error
  assertCommandsTrusted(projectId: string, commands: readonly TrustCommand[]): void;         // cổng tạo session: lệch → trust_required + diff
  isTrusted(snapshotHash: string, command: TrustCommand): boolean;                           // lúc chạy (T-08-12): lệch → bước failed: config_error + diff
}
// kernel — port do T-08-12 khai cùng chỗ ghi snapshot; engine-host nối tới teamConstraints(projectId) của T-12-16 (service-config)
interface TeamConstraintsPort { constraints(projectId: string): Promise<TeamConstraints> }
```

Kernel (lõi): `StepContext` thêm `checks` (gói `CheckRunner` + `ProjectConfigPort` theo session), `lastChecked` (step run
`check` passed gần nhất: `checkedSha`) và `human` (F09). Không step type nào ghi DB hay đổi trạng thái finding (02 §3.7).

## 3. Dữ liệu / migration

- Không migration riêng. Dùng bảng của migration 003 (T-06-08): `findings`, `finding_occurrences`, `step_run_feedback`,
  `approvals` (loại `policy_override`), `loop_counters`, `memory_commits`; cột `step_runs.checked_sha` đã có từ 001.
- `step_runs.output_json` của `check` theo F08 §6; của `policy` = `PolicyStepOutput`.
- Snapshot (`workflow_snapshots.policy_json`): policy đã hợp + ràng buộc nhóm đã áp (`restrict.*`, nguồn từng mục, đọc qua port lõi
  `TeamConstraintsPort` do T-08-12 khai; `engine-host` nối tới `teamConstraints(projectId)` mà T-12-16 export ở `service-config`) + `teamConfigSha`, chỉ T-08-12 ghi phần lõi này; tập lệnh đã tin cậy của session nằm trong
  `workflow_json` đã resolve (INV-04: tin cậy lại giữa chừng không làm hỏng session đang chạy, F12 R2b).
- Cache kết quả check (R5) giữ trong bộ nhớ engine (LRU theo `projectId + checkedSha + hash định nghĩa + hash lockfile`), mất
  khi engine khởi động lại (chỉ làm chạy lại check, không sai). Không thêm bảng.
- Ngoại lệ memory của `protected_paths` (02 §8.2) đọc `memory_commits`; ở Phase 2 bảng này rỗng (commit memory là F15
  Phase 3) nên mọi thay đổi `.aidev/memory/**` là vi phạm.

## 4. Ngân sách LOC

- **Lõi `kernel`: khoảng 90 dòng** — chèn `policy` trước `git.pr` khi resolve (≈ 25), cổng INV-08 cho `git.pr` (≈ 30), ghi
  `checked_sha` + trường snapshot (≈ 15), móc kiểm cấu hình / tin cậy khi tạo session (≈ 20; nếu gộp vào luồng tạo session của F02 thì tính ở plan F02).
  Trần lõi 6 000 dòng cố định (ADR-014 §1); 90 dòng này đã nằm trong tổng lõi cuối Phase 2 dự kiến ~5 100 (ADR-014 §3).
- `service-config` (package mới): khoảng 200 dòng (cổng tin cậy lúc chạy 60, đọc + kiểm major + hợp policy 110, `project.checks`
  30), khung package do T-06-44 tạo. Trần 1 200 (ADR-014 §4, đã duyệt), cùng phần F12 (R2b, R2c, vai trò) và plugin snapshot (F06).
- `service-project`: khoảng 50 dòng (self-test). Phần đọc `.aidev/` không còn ở đây (ADR-014 §4: `service-project` dự kiến
  ≈ 1 040, trần 1 600).
- `adapters/process`: khoảng 380 dòng (check runner 300, khoá `exclusive` 80). `adapters/git`: khoảng 120 dòng.
- `steps`: `check` ≈ 230, `policy` ≈ 280 (quy tắc 200 + bước 80) — dưới trần 300 dòng / step type (01 §3.2) nhờ tách
  `rules.ts`.

## 5. Test

- Unit / contract: `CheckRunner` (exit 0 / 2 / 1, timeout, JSON dòng cuối vs exit 1 — AC-08-08, 10 MB → `output_limit`,
  chạy lại exit 2 — AC-08-04, bộ che secret trên output và finding — INV-12); quy tắc policy trên diff mẫu (mỗi quy tắc
  một nhóm, gitlink, rename, `package.json#scripts`, `pyproject.toml#tool.pytest`); `mergePolicy` chỉ thêm; schema major lạ.
- Bộ test contract step type (02 §4: abort ≤ 5 s, timeout, output đúng schema, không ghi ngoài workspace) cho `check`,
  `policy`.
- Kịch bản engine (`engine-host/test`, `provider-fake` + git thật trong thư mục tạm): AC-08-01 (`npm.cmd` bị ignore,
  CI `windows-latest`), AC-08-02, 03, 04, 05 (findings ↔ `step_run_feedback`, vòng sau `resolved`), 06, 07 (Job Object, CI
  Windows), 09, 10 (hai session, `exclusive: db`), 11 (`npm ci` với gói tarball cục bộ, không cần mạng); INV-06, INV-07,
  INV-08, INV-21 (tên test chứa ID).
- Không có task `local`: mọi AC chạy được trong CI `windows-latest`. Test kill-tree chập chờn trên CI (kế hoạch §10.3)
  thì agent local tái hiện theo quy trình chung, không cần task riêng.

## 6. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Heuristic `tests.*` báo sai | Nhãn "có thể sai" trên vi phạm (`heuristic: true`); chỉ dẫn tới approval, không tự fail |
| `pyproject.toml#tool.pytest` cần parse TOML | So văn bản các bảng `[tool.pytest…]` (không thêm dependency); ghi rõ giới hạn trong code |
| Glob cho `protected_paths` / `executables` | Dùng `picomatch` (đã có trong lockfile qua dependency gián tiếp) — xin thêm dependency trực tiếp ở T-06-09 |
| Lõi vượt trần 6 000 (ADR-014) | F08 chỉ thêm ~90 dòng lõi (chèn bước, cổng INV-08, trường snapshot); phần cài đặt ở `steps` / `service-config` / adapter. Phiên điều phối giữ tổng dự kiến (~5 100, ADR-014 §3) |
| Ranh giới `service-config` / `service-project` lệch với task F12 (nhóm UI) | Theo bảng ADR-014 §2: đọc `.aidev/` và tin cậy lệnh ở `service-config`, self-test và cổng tạo session (T-12-18) ở `service-project`; phiên điều phối đối chiếu khi chuyển task (T-12-15, T-12-16, T-12-17) |
| Khoá `exclusive` chỉ trong bộ nhớ | Đúng spec (R2b: crash engine mất cùng lease); test huỷ khi đang chờ |
| Check chạy lệnh tuỳ ý trên máy dev | INV-21 kiểm ở ba chỗ: tạo session, trước từng `run` / `setup`, self-test |

## 7. Câu hỏi mở cho Owner

- **Q-F08-1 (đã chốt)** — Chi tiết `checks.yaml` mà 02 §6.1 / F08 chưa nêu. **Owner chốt 2026-12-16** theo đề xuất:
  (a) `cache_dirs` ở cấp file (cạnh `shared_cache`); (b) `continue_on_fail` ở cấp từng check; (c) `retry_on_flaky: n` —
  exit khác 0 / 2 thì chạy lại tối đa n lần, pass ở lần sau → pass kèm nhãn "flaky"; (d) "hash lockfile" của `setup` là
  SHA-256 các lockfile đã biết ở gốc worktree (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`,
  `npm-shrinkwrap.json`, `poetry.lock`, `Pipfile.lock`, `Cargo.lock`, `go.sum`), không thêm trường `lockfiles`. 02 §6.1
  đã ghi theo. T-08-01 không còn chờ câu này. T-08-27 thêm `bun.lock`, `bun.lockb`, `composer.lock` vào danh sách, để
  `setup` của Bun và Composer chạy lại khi các file này đổi.
- **Q-F08-2 (đã chốt)** — Diễn giải R11: làm trong bước `policy` (luôn đứng ngay trước `git.pr`). Commit sau `checkedSha` của check
  cuối mà chỉ gồm commit memory đã duyệt (`memory_commits`) → policy chạy trên HEAD mới; có commit khác → `failed:
  unchecked_commit`. HEAD đổi giữa `policy` và `git.pr` → `git.pr` không push, `failed: workspace_error` (`head_mismatch`,
  INV-06), không tự chạy lại policy. **Owner chốt 2026-12-24**: giữ cách đang chạy từ #307, sau check chỉ có commit memory đã
  duyệt thì đi tiếp, có commit khác thì dừng, không tạo PR. Ý cuối (HEAD đổi sau `policy`) là hành vi có sẵn theo INV-06 từ #296,
  không nằm trong câu Owner trả lời.
- **Q-F08-3** — Hợp `executables.allow` (T-08-01, PR #169). **Owner chốt 2026-12-16: phương án B**, `allow` hợp qua
  mọi tầng như 02 §8.2 (mặc định ∪ nhóm ∪ commit cấu hình); tầng nào cũng thêm được ngoại lệ, không phải sửa 02. Agent
  không tự nới được: policy đọc từ commit cấu hình, `.aidev/**` nằm trong `protected_paths`, ngoại lệ chỉ vào qua PR có
  người review. Việc kèm theo, không thuộc T-08-01: cảnh báo (không chặn) khi mục `allow` là `**/*` hoặc trùng nguyên một
  mục `deny_new`, hiện ở tab Policy của project và ở `aidev-cli verify`. Phương án C (ngoại lệ project không thắng mục cấm
  của tầng nhóm) để lại tới khi có nhu cầu.

---

# Plan Phase 3: đề xuất `checks.yaml` từ repo (§4.3)

> Trạng thái: **approved** (Owner duyệt khi gộp plan, 2026-12-30; chạm `contracts` và package dịch vụ mức 2, 03 §3 bước 3). Lựa chọn ở P3.6.

Phạm vi: [spec §4.3](spec.md#43-đề-xuất-checksyaml-từ-repo) (R12–R16), AC-08-12 … AC-08-19,
[ADR-020](../../../adr/ADR-020-checks-draft-trial-run.md). Số đo lấy ngày 2026-12-30 trên `int/p3-board` @ `6f447cd6`.

## P3.1 Tóm tắt

- **13 task**, mỗi task một PR dưới 400 dòng. Không thêm thư viện, không migration, không chạm lõi `kernel`.
- **Tách một package mới** thay vì nâng trần: `service-config` đang ở 1 199 / 1 200 dòng, không thêm được gì.
- Package mới đọc YAML, dò và kiểm lỗi, chạy trong engine. Giao diện chỉ gửi chữ và hiện kết quả, nên bundle không phải mang thư viện YAML.
- Mốc thử được đầu tiên: sau T-08-31, bấm "Đề xuất từ repo", sửa, sao chép được. Chạy thử và lưu file tới ở hai task sau.

## P3.2 Package mới `@aidev/service-project-checks`

Thư mục `packages/services/project-checks`, trần **800** dòng, ghi ở **ADR-029** (cùng PR T-08-23). Một nhiệm vụ: mọi thứ của tab Checks.

| | Dòng |
|---|---|
| Chuyển từ `service-config`: `project.checks`, kiểm tên check của workflow (R6) | ~55 |
| Chuyển từ `service-project`: Self-test (R7) | ~45 |
| Mới: các bộ dò và dựng YAML (R13) | ~260 |
| Mới: kiểm bản nháp, bảng lệnh, nhãn (R14, R15) | ~150 |
| Mới: chạy thử, lưu file, nối lệnh | ~130 |
| **Tổng dự kiến** | **~640 / 800** |

- Chiều phụ thuộc: `service-project` → `service-project-checks` → `service-config`. Không có vòng. `service-project` vẫn là nơi nối lệnh, vì
  chỉ nó biết bản ghi project.
- Sau khi chuyển: `service-config` ~1 145 / 1 200, `service-project` ~1 390 / 1 600. Chỗ trống ở `service-config` là phần F10 R6b, R6e cần.
- Đã cân nhắc: để phần mới trong `service-project` (còn 191 dòng, không đủ); tách riêng phần bản nháp mà giữ `project.checks` ở
  `service-config` (không thêm được `inWorkdir` vào `project.checks`, vì chỉ còn 1 dòng).

## P3.3 Module chạm tới

| Module | Việc | Mức |
|---|---|---|
| `contracts` | file mới `api/checks-draft.ts`: `project.proposeChecks`, `project.checkDraft`, `project.writeChecksDraft`; `project.checks` thêm `inWorkdir`; `project.selfTestChecks` thêm `draft`; event `checks_draft_tested` | 2 |
| `adapters/git` | liệt kê file ở gốc của một commit; đọc một file văn bản ở commit, có trần cỡ | 1 |
| `services/project-checks` | mới, xem P3.2 | 2 |
| `services/config`, `services/project` | bớt phần đã chuyển; `service-project` nối bốn lệnh | 2 |
| `engine-host` | file mới `checks-draft.ts`: nối cổng đọc git và cổng ghi file | 2 |
| `apps/ui` | thư mục mới `screens/projects/checks-draft/`; `ChecksTab.tsx` (244 dòng) chỉ thêm chỗ gắn; hộp thoại Session mới thêm liên kết | 1 |

## P3.4 Cách làm

- **Dò (R13).** Mỗi hệ một file `<hệ>.ts` ở package riêng `services/checks-detect` (trần 400, ADR-029, T-08-27), hàm thuần nhận danh sách tên file ở gốc và nội dung đã đọc, trả check, `setup`, `cache_dirs`,
  nguồn và mã ghi chú. Một chỗ gộp lo tiền tố tên khi có nhiều hệ. Lệnh chỉ lấy từ bảng viết sẵn, không ghép chữ của repo.
- **`pyproject.toml`:** chỉ tìm dòng tiêu đề bảng (`[tool.pytest.ini_options]`, `[tool.ruff]`), như policy đang làm, không thêm thư viện TOML.
- **Ai đọc YAML.** `service-project-checks` tự đọc bản nháp, thêm phụ thuộc `yaml` 2.8.1 (repo đã có, `service-memory` đang dùng như vậy): báo lỗi theo dòng cần
  chữ gốc, cổng của engine chỉ trả dữ liệu đã đọc nên mất số dòng. File ở commit vẫn đọc qua cổng như hiện nay, cùng thư viện.
- **Bản nháp không có check nào** (bản mẫu của AC-08-14): `commands` rỗng thì Chạy thử và Lưu đều tắt, dù schema có nhận hay không; engine cũng từ chối hai
  lệnh đó với `invalid_input`.
- **Kiểm bản nháp (R14).** Dùng `parseDocument` và `LineCounter` của `yaml` để có số dòng, rồi kiểm bằng đúng schema `aidev/checks@1`. Khoá lạ báo ở
  dòng của khoá đó. Bản nháp tối đa 64 KB, bằng trần khi app đọc file thật ở commit. Chạy thử dùng đúng kết quả của lần kiểm này, không đọc theo cách thứ hai.
- **Chạy thử (R15).** Engine kiểm lại đủ các điều kiện của ADR-020 trước khi tạo worktree: commit cấu hình vẫn chưa có file, bản nháp hợp lệ, hash khớp,
  và commit cấu hình vẫn là commit hộp xác nhận đã hiện: `draft` mang thêm `configSha`, khác thì `conflict` và hỏi lại. R15 chỉ cho chạy đúng thứ người dùng đã
  xem; spec §6 thêm trường này trong PR của T-08-24. Rồi dùng `withWorktree` và bộ chạy của Self-test. Chạy cả bản nháp; gửi `draft` cùng `checks` → `invalid_input`.
- **Ghi file (R16).** Cổng `create(repo, text)` nhận chữ, không nhận đường dẫn. Kiểm `.aidev` không phải symlink hay junction, tạo file bằng cờ
  "chỉ khi chưa có", rồi kiểm lại đường dẫn thật. Lưu không xong ở bước nào cũng phải xoá phần chính lần này vừa tạo (file viết dở, thư mục `.aidev/` còn rỗng),
  không đụng tới thứ có sẵn.
- **Giao diện.** Bản nháp đang sửa giữ bằng kho bản nháp có sẵn (`shell/drafts.ts`), nên đổi tab không mất và tab có dấu "chưa lưu". Ô sửa là `textarea`
  thường, có số dòng khi báo lỗi. Hàng kết quả dùng lại `CheckRow`.
- **AC-08-13** (không chạy gì ngoài `git`): test đếm tiến trình qua `ProcessRunner` giả, và luật phụ thuộc hiện có đã cấm package dịch vụ gọi mạng.

## P3.5 Thứ tự

| Lượt | Task | Chờ |
|---|---|---|
| 1 | T-08-23 tách package · T-08-24 `contracts` | duyệt plan |
| 1 | T-08-25 đọc git (mức 1, không chạm `contracts`) | làm trước được (#842, nháp), gộp sau khi plan được duyệt |
| 2 | T-08-26 dò Node · T-08-28 kiểm bản nháp | lượt 1 |
| 3 | T-08-27 dò hệ khác · T-08-29 chạy thử · T-08-30 ghi file · T-08-31 giao diện đề xuất | lượt 2 |
| 4 | T-08-32 giao diện chạy thử · T-08-33 giao diện lưu · T-08-34 kịch bản | lượt 3 |
| 5 | T-08-35 thử repo thật | T-08-33 |

Các task cùng lượt làm song song được. T-08-24 vào `main`, rồi `main` vào nhánh `int`.

## P3.6 Lựa chọn của Owner (2026-12-30)

- **Q-F08-5 — Nút "Dừng" khi đang chạy thử.** **Owner chọn 2026-12-30:** **A**, có nút Dừng. Lúc hỏi, spec chưa nói. Một lệnh có thể chạy tới 15 phút (`timeout` khởi đầu 900 giây), và bản nháp là lúc dễ gặp
  lệnh treo nhất.
  - **A (đề xuất):** thêm nút Dừng cho cả Chạy thử và Self-test, dừng cả cây tiến trình. Thêm một lệnh `project.cancelSelfTest` và một câu vào R7, R15.
  - B: không có nút, chờ hết giờ hoặc thoát app.
- **Q-F08-7 — Thử bảng R13 trên repo thật** (Q-F08-GEN-4). **Chưa chọn, hỏi khi tới lúc thử.** Cần repo Java, .NET và PHP của nhóm; máy cloud không có.
  - **A (đề xuất):** code theo bảng hiện có, rồi Owner chọn 3 repo để thử tay ở T-08-35. Sai dòng nào thì sửa bảng bằng một PR nhỏ.
  - B: thử tay trước rồi mới code phần dò. Chậm hơn, vì chưa có app để thử.
- **Q-F08-8 — Package mới, trần 800 dòng** (ADR-029, P3.2). **Owner chọn 2026-12-30:** đồng ý. Không nâng trần nào; hai package cũ nhẹ đi.

## P3.7 Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Lệnh ngoài tập đã tin cậy chạy được từ đường khác | Chỉ một hàm trong engine nhận bản nháp; test mang tên INV-21 cho từng điều kiện của ADR-020; test là trạng thái tin cậy không đổi sau khi chạy |
| Số dòng lỗi lệch với thứ người dùng thấy (xuống dòng CRLF, tab, chữ nhiều byte) | Test riêng ba trường hợp; số dòng tính trên đúng chuỗi trong ô sửa |
| Repo lớn hoặc file cấu hình lớn làm bước dò chậm | Chỉ liệt kê gốc repo; mỗi file đọc tối đa 256 KB, quá thì bỏ qua kèm ghi chú |
| Junction trên Windows khó tạo trong test Linux | Ca junction chạy ở CI Windows, ca symlink chạy ở cả hai |
| Đổi chỗ code làm hỏng cổng tạo session (R6) | T-08-23 chỉ chuyển code; bộ test hiện có của `service-project` và `service-config` phải xanh mà không sửa kỳ vọng |
