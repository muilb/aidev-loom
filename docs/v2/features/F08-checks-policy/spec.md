# F08 — Step `check` và `policy`
Trạng thái: approved (Owner duyệt 2026-12-09; AC-08-07 đổi nhãn Dừng → Huỷ, Owner duyệt 2026-12-10; R1c, §6 thêm lỗi `untrusted_command` → `failed: config_error` kèm diff, Owner chốt 2026-12-18, duyệt khi merge PR #282; §6 thêm `ctx.checks.prepare` (định nghĩa check đọc ở commit cấu hình qua engine), Owner chốt 2026-12-18, duyệt khi merge PR #287; §6 thêm `ctx.checks.policy` (`PolicyPort` của contracts, không đổi hành vi; T-08-18), duyệt khi merge PR #611)   Phase: 2   Liên quan: 02 §6, §8, INV-06, INV-07, INV-08, spike S6

## 1. Mục tiêu
Kiểm tra tự động **không thể bị agent làm giả**: check chạy trên cây sạch của commit; policy hậu kiểm diff quyết định có được tạo PR hay không.

## 2. Phạm vi
- Trong: step `check`, file `.aidev/checks.yaml`, step `policy` (tự chèn trước `git.pr`), file `.aidev/policy.yaml`, cache kết quả, tự kiểm (self-test) check.
- Ngoài: chạy check trong container (phase 5), thư viện check viết sẵn bằng ngôn ngữ khác ngoài Node.

## 3. User story
- Là người dùng, tôi muốn chắc rằng "test pass" là test thật của commit sẽ được push, không phải file agent để lại.
- Là trưởng nhóm, tôi muốn mọi thay đổi vào `.github/` phải qua tôi.

## 4. Hành vi

### 4.1 `check`
```yaml
uses: check
with: { checks: [lint, unit] }      # tên trong .aidev/checks.yaml
on_fail: { goto: gen, max_attempts: 3, feedback: findings }
```
- R1. Trước khi chạy: worktree phải sạch so với HEAD (nếu bẩn → bước `git.commit` thiếu → step `failed: dirty_tree`). Chạy `git clean -ffdx` kèm `-e` cho từng `cache_dirs` (cả trong submodule; 02 §6.4), rồi `setup` (nếu có, cache theo hash lockfile).
- R1b. **Cache dùng chung** (repo lớn): `checks.yaml` khai báo `shared_cache: { npm_config_cache: npm, PIP_CACHE_DIR: pip }` → biến env đó trỏ tới `<AIDEV_HOME>/cache/<projectId>/<tên>`, dùng chung giữa các worktree của project. Chỉ dành cho cache an toàn khi dùng đồng thời (cache gói theo nội dung), **không** dùng cho `node_modules` hay thư mục build. `cache_dirs` vẫn là thư mục giữ lại **trong** từng worktree.
- R1c. Lệnh `run` / `setup` chỉ chạy khi đã được tin cậy (INV-21, F12 R2b): ngay trước khi chạy, engine so với tập đã tin cậy trong snapshot của session; chưa tin cậy → `ChecksRunner` từ chối bằng lỗi `untrusted_command` kèm diff (02 §6.3, §13), không chạy gì, bước `failed: config_error` và ghi diff vào output (§6). Các check đã chạy trước đó vẫn ở `results`.
- R2. Chạy tuần tự từng check theo contract 02 §6; check đầu tiên fail → dừng các check sau (trừ `continue_on_fail: true`).
- R2b. Check khai báo `exclusive` (02 §6.1): trước khi chạy, lấy khoá theo (project, nhóm); đang có check cùng nhóm của session khác chạy → chờ, bước hiện "Chờ check `<tên>` của session #<seq>". Thời gian chờ không tính vào `timeout`. Huỷ session thì bỏ chờ và nhả khoá. Khoá chỉ nằm trong engine (không dùng file khoá trên đĩa), crash engine thì mất cùng lease.
- R3. Ghi `checkedSha = HEAD` vào step run (INV-06, INV-07).
- R3b. Findings của check (JSON stdout, hoặc 200 dòng cuối khi không có JSON) vào bảng `findings` với nguồn `check:<tên>` và cập nhật vòng đời (02 §10.3).
  - Check pass → finding `open` cũ của **chính check đó** chuyển `resolved` (`resolved_by: check`).
  - Check trượt vì lỗi môi trường (exit 2) hoặc bị huỷ → không đổi trạng thái finding nào.
  - Findings của `policy` cũng vào bảng này với nguồn `policy`.
- R4. Exit 2: chạy lại tối đa 2 lần, vẫn lỗi → `failed: env_error` (không tính lượt sửa của `on_fail`).
- R5. Cache: cùng `checkedSha` + cùng định nghĩa check + cùng hash lockfile → dùng lại kết quả pass (hiển thị "cache").
- R6. Không có `.aidev/checks.yaml` → workflow có bước `check` báo lỗi rõ khi tạo session (`config_error`), không âm thầm bỏ qua.
- R7. Self-test (màn Projects › tab Checks, F12 R23): chạy từng check trên HEAD hiện tại của repo (worktree tạm), hiển thị kết quả — để người dùng kiểm tra cấu hình trước khi giao cho agent.

### 4.2 `policy` (kernel tự chèn trước `git.pr`, INV-08)
- R8. Áp policy mặc định + `.aidev/policy.yaml` (chỉ thêm) trên diff `base..checkedSha` cuối cùng.
- R9. Quy tắc v1: `protected_paths`, `runner_config`, `executables.deny_new`, `tests.forbid_new_skip`, `tests.forbid_test_count_drop` (heuristic, nhãn "có thể sai"), `max_diff_lines`.
- R10. Kết quả: danh sách vi phạm `{rule, file, detail}`. Có vi phạm → approval `policy_override` (F09). Override bắt buộc ghi lý do ≥ 10 ký tự, ghi event `actor=user`.
- R11. HEAD tại thời điểm `git.pr` khác `checkedSha` → `policy` chạy lại; khác vì commit mới chưa qua check → `failed: unchecked_commit`.

## 5. Giao diện
- Tab Kiểm tra (F03): mỗi check một dòng (✓/✗/⟳ cache), thời lượng, summary, findings, output tail.
- Approval policy: bảng vi phạm, mỗi dòng bấm mở diff file.
- Projects › tab Checks: danh sách check đọc từ commit cấu hình, nút Self-test.

## 6. Dữ liệu và API
- `step_runs.output_json = {checkedSha, results: [{name, status, exitCode, durationMs, summary, findings, outputPath, cached}], untrustedCommand?}`; `untrustedCommand` = diff lệnh chưa tin cậy `{projectId, added, changed, removed: []}`, chỉ có khi bước `failed: config_error` theo R1c.
- `ctx.checks` của bước `check` = `CheckGateway` (`contracts/checks.ts`): `run(req, signal)` (`ChecksRunner`, đã bọc kiểm tin cậy R1c và cache R5) và `prepare(names)` → `{ok: true, defs, cacheDirs, sharedCache}` đọc `checks.yaml` ở commit cấu hình của session (02 §3.9, §6.1; không đọc cây làm việc), `defs` theo đúng thứ tự `with.checks`; file thiếu / sai schema, tên lạ (`check_unknown: <tên>`) → `{ok: false, message}` → bước `failed: config_error`.
- `ctx.checks` của bước `policy` = `CheckGateway` có `policy` (`PolicyPort`, `contracts/checks.ts`; R8, R11): `snapshotPolicy()` (khe `policy` của snapshot), `lastCheckedSha()` (`checkedSha` của `check` passed cuối, `null` = chưa có), `approvedMemory()` (`memory_commits`: sha → `contentHash`), `diff(from, to)` (`PolicyDiffEntry[]`), `show(sha, path)`, `isAncestor(a, sha)`, `commits(from, to)`; đọc git qua worktree đã ghim của session. Thiếu `policy` → bước `failed: internal_error`.
- Query `project.checks({projectId})`; command `project.selfTestChecks`.

## 7. Tiêu chí chấp nhận
- AC-08-01: Agent tạo file `npm.cmd` (`@exit /b 0`) được gitignore, không commit → check `npm test` chạy test thật (file không tồn tại khi check chạy) — test trên Windows.
- AC-08-02: Agent commit `npm.cmd` → policy báo vi phạm `executables.deny_new`, session chờ override.
- AC-08-03: Diff có `.github/workflows/x.yml` → policy vi phạm `protected_paths`; Từ chối → `failed: policy_violation`.
- AC-08-04: Check exit 2 ba lần → `failed: env_error`, bộ đếm `max_attempts` không tăng.
- AC-08-05: Check fail với JSON findings → feedback vào bước agent đúng các findings đó (khớp `step_run_feedback`); vòng sau check pass → các finding đó `resolved`.
- AC-08-06: Sau khi check pass, có commit mới (không qua check) trước `git.pr` → `failed: unchecked_commit`.
- AC-08-07: Huỷ session khi check đang chạy → toàn bộ cây tiến trình bị kill (Windows: Job Object).
- AC-08-08: Stdout của check in `{"summary":"412 passed"}` nhưng exit 1 → trạng thái fail.
- AC-08-09: Không có bước nào bỏ được `policy` trước `git.pr` (validate workflow + test kernel).
- AC-08-10: Hai session cùng project tới check `e2e` (`exclusive: db`) cùng lúc → hai lần chạy không chồng thời gian; check `unit` (không `exclusive`) của hai session vẫn chạy song song; `timeout` của lần chạy sau tính từ lúc bắt đầu chạy thật.
- AC-08-11: Hai session cùng project chạy `npm ci` với `shared_cache: {npm_config_cache: npm}` → cả hai dùng `<AIDEV_HOME>/cache/<projectId>/npm`, cả hai pass; lần thứ hai không tải lại gói.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) `cache_dirs` không có danh sách mặc định theo hệ sinh thái; project tự khai báo trong `checks.yaml`.
