# F08 — Step `check` và `policy`
Trạng thái: approved (Owner duyệt 2026-12-09; AC-08-07 đổi nhãn Dừng → Huỷ, Owner duyệt 2026-12-10; R1c, §6 thêm lỗi `untrusted_command` → `failed: config_error` kèm diff, Owner chốt 2026-12-18, duyệt khi merge PR #282; §6 thêm `ctx.checks.prepare` (định nghĩa check đọc ở commit cấu hình qua engine), Owner chốt 2026-12-18, duyệt khi merge PR #287; §6 thêm `ctx.checks.policy` (`PolicyPort` của contracts, không đổi hành vi; T-08-18), duyệt khi merge PR #611; §4.3 (R12–R16), AC-08-12 đến AC-08-18 và dòng Theo phase (đề xuất `checks.yaml` từ repo): **bản nháp, chờ Owner duyệt**)   Phase: 2   Liên quan: 02 §6, §8, INV-06, INV-07, INV-08, spike S6

## 1. Mục tiêu
Kiểm tra tự động **không thể bị agent làm giả**: check chạy trên cây sạch của commit; policy hậu kiểm diff quyết định có được tạo PR hay không.

## 2. Phạm vi
- Trong: step `check`, file `.aidev/checks.yaml`, step `policy` (tự chèn trước `git.pr`), file `.aidev/policy.yaml`, cache kết quả, tự kiểm (self-test) check, đề xuất `checks.yaml` cho repo chưa có (§4.3).
- Ngoài: chạy check trong container (phase 5), thư viện check viết sẵn bằng ngôn ngữ khác ngoài Node; app tự commit hay push `checks.yaml`; dùng agent để đoán lệnh; dò trong thư mục con của monorepo.

## 3. User story
- Là người dùng, tôi muốn chắc rằng "test pass" là test thật của commit sẽ được push, không phải file agent để lại.
- Là trưởng nhóm, tôi muốn mọi thay đổi vào `.github/` phải qua tôi.
- Là người đưa một repo mới vào app, tôi muốn app đọc repo và đưa sẵn bản `checks.yaml` để tôi sửa và chạy thử, không phải viết từ trang trắng.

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

### 4.3 Đề xuất `checks.yaml` từ repo
Repo chưa có `.aidev/checks.yaml` thì workflow có bước `check` không tạo được session (R6). Phần này giúp người dùng có file đầu tiên; sau đó file vẫn là file của repo, sửa và duyệt như mọi file khác.

- R12. **Lối vào**: commit cấu hình của project không có `.aidev/checks.yaml` → tab Checks (F12 R23) ghi "Repo chưa có checks.yaml" và nút "Đề xuất từ repo"; lỗi `config_error` của R6 ở hộp thoại Session mới có liên kết mở đúng tab này. Đã có file → không có nút (app không đề xuất ghi đè).
- R13. **Dò tất định**: chỉ đọc file ở **commit cấu hình** qua git (không đọc cây làm việc), không chạy lệnh nào của repo, không gọi agent, không mạng. Chỉ xét file ở gốc repo. Mỗi dòng đề xuất ghi **nguồn** (file và khoá đã đọc).

  | Thấy ở gốc repo | Đề xuất |
  |---|---|
  | `package.json` | Trình quản lý gói theo lockfile: `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `package-lock.json` / `npm-shrinkwrap.json` → npm. `setup`: `pnpm install --frozen-lockfile` / `yarn install --frozen-lockfile` (có `.yarnrc.yml` → `--immutable`) / `npm ci`. Script `test` → check `unit`, `lint` → `lint`, `typecheck` → `typecheck`, `build` → `build`. `cache_dirs: [node_modules]`; npm thêm `shared_cache: {npm_config_cache: npm}` |
  | `composer.json` | `setup`: `composer install --no-interaction`; script `test` → `unit`, `lint` → `lint`; `cache_dirs: [vendor]` |
  | `pom.xml` | `unit`: `mvn -B test` |
  | `gradlew.bat` | `unit`: `gradlew.bat test` |
  | `*.sln` (đúng một file) | `build`: `dotnet build`, `unit`: `dotnet test` |
  | `pyproject.toml` có bảng `[tool.pytest.ini_options]` | `unit`: `pytest`; có `[tool.ruff]` → `lint`: `ruff check .`; có `poetry.lock` → `setup`: `poetry install`, lệnh chạy qua `poetry run` |
  | `go.mod` | `unit`: `go test ./...`, `lint`: `go vet ./...` |
  | `Cargo.toml` | `unit`: `cargo test` |

  - `timeout` khởi đầu: `unit` 900, `lint` và `typecheck` 120, `build` 900 (giây).
  - Script `test` của `package.json` là câu mặc định của `npm init` (`echo "Error: no test specified" && exit 1`) → không đề xuất `unit`, ghi chú "repo chưa có lệnh test".
  - `package.json` không có lockfile → `setup: npm install` kèm ghi chú "chưa có lockfile, kết quả cài có thể khác giữa các lần".
  - Thấy nhiều hệ (ví dụ `pom.xml` và `package.json`) → đề xuất cả hai, tên check thêm tiền tố (`java-unit`, `node-unit`).
  - Không nhận ra gì → bản mẫu chỉ có `schema: aidev/checks@1` và một check ví dụ đã chú thích, kèm ghi chú "app chưa nhận ra loại repo này".
  - `cache_dirs` ở đây là nội dung của **file đề xuất**, người dùng thấy và sửa được. App vẫn không có danh sách mặc định ngầm (§8): file không khai báo thì không thư mục nào được giữ lại.
- R14. **Xem và sửa**: bản đề xuất hiện ở dạng YAML sửa được, cạnh đó là bảng các lệnh sẽ chạy và nguồn của từng lệnh. Mỗi lần sửa, app kiểm theo schema `aidev/checks@1` (02 §6.1); sai → báo đúng dòng, các nút Chạy thử và Lưu tắt.
- R15. **Chạy thử bản nháp**: nút "Chạy thử" chạy các check của bản nháp theo cách của Self-test (R7: worktree tạm ở commit cấu hình, cây sạch, khoá `exclusive`).
  - Các lệnh này chưa nằm trong tập đã tin cậy (INV-21), nên trước mỗi lần chạy có hộp xác nhận liệt kê **đủ từng lệnh** `setup` / `run` và câu "các lệnh này sẽ chạy trên máy bạn"; bản nháp đổi sau khi xác nhận → hỏi lại.
  - Xác nhận này chỉ có hiệu lực cho lần chạy đó: không ghi vào `commandsHash`, không làm project thành "đã tin cậy" cho session.
  - Kết quả hiện như Self-test: từng check ✓ / ✗, thời lượng, phần cuối output. Lỗi môi trường (exit 2, không tìm thấy executable) ghi rõ là lỗi máy, không phải lỗi của bản nháp.
- R16. **Đưa vào repo**: app không commit, không stage, không push.
  - "Lưu vào thư mục repo": ghi `<thư mục project>/.aidev/checks.yaml` (UTF-8, xuống dòng LF). Đã có file ở đó, kể cả file chưa commit → từ chối, không ghi đè.
  - "Sao chép": đưa nội dung YAML vào clipboard.
  - Sau khi lưu, màn hình ghi ba việc còn lại của người dùng: commit file, đưa vào branch base của nhóm (PR), rồi bấm "Fetch lại" ở tab Tổng quan. Khi commit cấu hình đã có file, project chuyển "cần tin cậy lại" (F12 R2b) và người dùng tin cậy như thường.
  - Muốn thử ngay trước khi file vào base của nhóm: commit vào một branch local rồi tạo session với "base local" (F02 R7).

## 5. Giao diện
- Tab Kiểm tra (F03): mỗi check một dòng (✓/✗/⟳ cache), thời lượng, summary, findings, output tail.
- Approval policy: bảng vi phạm, mỗi dòng bấm mở diff file.
- Projects › tab Checks: danh sách check đọc từ commit cấu hình, nút Self-test.
- Tab Checks khi repo chưa có `checks.yaml` (§4.3):
```
┌ Checks ───────────────────────────────────────────────────────────┐
│ Repo chưa có .aidev/checks.yaml            [Đề xuất từ repo]       │
├───────────────────────────────────────────────────────────────────┤
│ schema: aidev/checks@1          │ Lệnh sẽ chạy          Nguồn      │
│ checks:                         │ pnpm install --frozen… lockfile  │
│   unit: { run: "pnpm test", … } │ pnpm test       package.json#test│
│   lint: { run: "pnpm run lint"… │ pnpm run lint   package.json#lint│
│ cache_dirs: [node_modules]      │                                  │
├───────────────────────────────────────────────────────────────────┤
│ unit ✓ 42 s   lint ✗ 3 s  [xem output]                            │
│ [Chạy thử]  [Lưu vào thư mục repo]  [Sao chép]                    │
└───────────────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- `step_runs.output_json = {checkedSha, results: [{name, status, exitCode, durationMs, summary, findings, outputPath, cached}], untrustedCommand?}`; `untrustedCommand` = diff lệnh chưa tin cậy `{projectId, added, changed, removed: []}`, chỉ có khi bước `failed: config_error` theo R1c.
- `ctx.checks` của bước `check` = `CheckGateway` (`contracts/checks.ts`): `run(req, signal)` (`ChecksRunner`, đã bọc kiểm tin cậy R1c và cache R5) và `prepare(names)` → `{ok: true, defs, cacheDirs, sharedCache}` đọc `checks.yaml` ở commit cấu hình của session (02 §3.9, §6.1; không đọc cây làm việc), `defs` theo đúng thứ tự `with.checks`; file thiếu / sai schema, tên lạ (`check_unknown: <tên>`) → `{ok: false, message}` → bước `failed: config_error`.
- `ctx.checks` của bước `policy` = `CheckGateway` có `policy` (`PolicyPort`, `contracts/checks.ts`; R8, R11): `snapshotPolicy()` (khe `policy` của snapshot), `lastCheckedSha()` (`checkedSha` của `check` passed cuối, `null` = chưa có), `approvedMemory()` (`memory_commits`: sha → `contentHash`), `diff(from, to)` (`PolicyDiffEntry[]`), `show(sha, path)`, `isAncestor(a, sha)`, `commits(from, to)`; đọc git qua worktree đã ghim của session. Thiếu `policy` → bước `failed: internal_error`.
- Query `project.checks({projectId})`; command `project.selfTestChecks`.
- Query `project.proposeChecks({projectId})` → `{yaml, items: [{check, setup?, run, source}], notes: [mã], recognized: [hệ]}` (R13); đã có `checks.yaml` ở commit cấu hình → `conflict`.
- Command `project.selfTestChecks` thêm `draft?: {yaml, confirmedCommandsHash}` (R15): engine tự tính hash tập lệnh của `yaml`, khác `confirmedCommandsHash` → `conflict` (bản nháp đã đổi sau khi xác nhận), không chạy gì.
- Command `project.writeChecksDraft({projectId, yaml})` (R16) → `{path}`; `yaml` sai schema → `invalid_input`; file đã có → `conflict`. Chỉ ghi đúng một đường dẫn `.aidev/checks.yaml` dưới gốc repo của project (không nhận đường dẫn từ UI).
- Event `checks_draft_tested {projectId, commandsHash, results: [{name, status}]}` và `checks_draft_written {projectId, path}`, `actor=user` (F13 R1), để nhật ký có dấu vết lệnh đã chạy ngoài tập tin cậy.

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
- AC-08-12: Repo có `package.json` (script `test`, `lint`) và `pnpm-lock.yaml`, chưa có `checks.yaml` → đề xuất có `unit: pnpm test`, `lint: pnpm run lint`, `setup: pnpm install --frozen-lockfile`, `cache_dirs: [node_modules]`; mỗi lệnh có nguồn; YAML qua được schema `aidev/checks@1`. Làm lại với `pom.xml`, `*.sln`, `composer.json`, `go.mod` → đúng dòng tương ứng của bảng R13.
- AC-08-13: Lúc dò, engine không chạy tiến trình nào ngoài `git` và không mở kết nối mạng; `package.json` sửa trong cây làm việc mà chưa commit không làm đổi đề xuất (đọc ở commit cấu hình).
- AC-08-14: Script `test` là câu mặc định của `npm init` → không có check `unit`, có ghi chú "repo chưa có lệnh test". Repo không có file nào trong bảng R13 → bản mẫu có chú thích, nút Chạy thử tắt cho tới khi có ít nhất một check hợp lệ.
- AC-08-15 (INV-21): Bấm Chạy thử → hộp xác nhận liệt kê đủ lệnh `setup` / `run` của bản nháp; Huỷ → không tiến trình nào chạy. Xác nhận → check chạy trên worktree tạm, kết quả từng check hiện ra, có event `checks_draft_tested`. Sau đó `commandsHash` của project không đổi và session có bước `check` vẫn bị từ chối như trước.
- AC-08-16: Sửa bản nháp sau khi đã xác nhận rồi gọi `project.selfTestChecks` với hash cũ → `conflict`, không tiến trình nào chạy.
- AC-08-17: "Lưu vào thư mục repo" → file `.aidev/checks.yaml` trùng từng byte với bản nháp, `git status` chỉ thấy một file chưa theo dõi, không có commit hay mục stage mới. Đã có `.aidev/checks.yaml` chưa commit trong thư mục repo → `conflict`, file cũ nguyên vẹn.
- AC-08-18: Đưa file vừa lưu vào branch base rồi Fetch lại → project "cần tin cậy lại" với đúng các lệnh đó; tin cậy xong → tạo được session `implement` và bước `check` chạy các check của file.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–11. Phase 3: AC 12–18.

## 8. Câu hỏi mở
- Q-F08-GEN-1 (chờ Owner): phase của §4.3. Bản nháp ghi Phase 3 vì phạm vi Phase 2 đã đóng băng (03 §6). Kéo vào Phase 2 thì tính là một change request của Phase 2.
- Q-F08-GEN-2 (chờ Owner): app có được ghi file vào thư mục repo của người dùng không (R16 "Lưu vào thư mục repo"). Hiện app chỉ ghi vào worktree của session. Phương án chặt hơn: chỉ có "Sao chép" và "Lưu thành file…" qua hộp thoại của OS.
- Q-F08-GEN-3 (chờ Owner): chạy thử lệnh ngoài tập đã tin cậy (R15) bằng một lần xác nhận. Phương án chặt hơn: bỏ Chạy thử, người dùng commit file rồi dùng Self-test sẵn có sau khi tin cậy.
- Q-F08-GEN-4: bảng R13 là giá trị khởi đầu; danh sách hệ và lệnh chốt ở plan sau khi thử trên repo thật của nhóm (Java, .NET, PHP là các hệ cần xem trước). Chưa có `Makefile` vì `make` thường không có sẵn trên Windows.
- Q-F08-GEN-5: tạo PR cho `checks.yaml` ngay từ app (một workflow built-in nhỏ). Chưa đưa vào vì thay đổi `.aidev/` bị policy `protected_paths` chặn và `git.pr` cần một bước `check` đứng trước (02 §3.8 quy tắc 6).
- Tài liệu phải sửa cùng khi Owner đồng ý hướng này (chưa sửa trong bản nháp): F12 R23 (tab Checks), F02 (liên kết từ lỗi `config_error`), F13 R1 (hai event mới), 02 §11 (query và command mới), glossary (chữ VI / JA).
- (Đã chốt khi duyệt) `cache_dirs` không có danh sách mặc định theo hệ sinh thái; project tự khai báo trong `checks.yaml`.
