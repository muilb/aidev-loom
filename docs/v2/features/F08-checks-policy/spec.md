# F08 — Step `check` và `policy`
Trạng thái: approved (Owner duyệt 2026-12-09; AC-08-07 đổi nhãn Dừng → Huỷ, Owner duyệt 2026-12-10; R1c, §6 thêm lỗi `untrusted_command` → `failed: config_error` kèm diff, Owner chốt 2026-12-18, duyệt khi merge PR #282; §6 thêm `ctx.checks.prepare` (định nghĩa check đọc ở commit cấu hình qua engine), Owner chốt 2026-12-18, duyệt khi merge PR #287; §6 thêm `ctx.checks.policy` (`PolicyPort` của contracts, không đổi hành vi; T-08-18), duyệt khi merge PR #611; §4.3 (R12–R16), §5, §6, AC-08-12 đến AC-08-19 và dòng Theo phase (đề xuất `checks.yaml` từ repo, Phase 3), Owner chốt phase 2026-12-25, chốt việc ghi file và chạy thử 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R7, R15, §6 thêm nút Dừng (`project.cancelSelfTest`) và `configSha` trong `draft`, Owner chọn 2026-12-30 ở plan Phase 3 (Q-F08-5), duyệt câu chữ khi merge PR của T-08-24; R13 thêm `packageManager` và Bun cho repo Node, chờ Owner duyệt câu chữ khi merge PR của T-08-27; §4.4 (R17), R13, AC-08-07, AC-08-20 … AC-08-24 lệnh theo hệ điều hành, dọn tiến trình của lần chạy trước (ADR-049), Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR)   Phase: 2, 3, 5 (xem dòng Theo phase ở §7)   Liên quan: 02 §6, §8, INV-06, INV-07, INV-08, INV-10, INV-21, ADR-020, ADR-049, spike S6

## 1. Mục tiêu
Kiểm tra tự động **không thể bị agent làm giả**: check chạy trên cây sạch của commit; policy hậu kiểm diff quyết định có được tạo PR hay không.

## 2. Phạm vi
- Trong: step `check`, file `.aidev/checks.yaml`, step `policy` (tự chèn trước `git.pr`), file `.aidev/policy.yaml`, cache kết quả, tự kiểm (self-test) check, đề xuất `checks.yaml` cho repo chưa có (§4.3), lệnh theo hệ điều hành (§4.4).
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
- R6. Không có `.aidev/checks.yaml` → workflow có bước `check` báo lỗi rõ khi tạo session (`config_error`), không âm thầm bỏ qua. Đuôi `.yml` cũng được nhận (02 §3.9).
- R7. Self-test (màn Projects › tab Checks, F12 R23): chạy từng check trên HEAD hiện tại của repo (worktree tạm), hiển thị kết quả — để người dùng kiểm tra cấu hình trước khi giao cho agent. Đang chạy thì có nút "Dừng": dừng cả cây tiến trình, check đang chạy ghi "đã huỷ", check chưa chạy không chạy nữa.

### 4.2 `policy` (kernel tự chèn trước `git.pr`, INV-08)
- R8. Áp policy mặc định + `.aidev/policy.yaml` (chỉ thêm) trên diff `base..checkedSha` cuối cùng. Đuôi `.yml` cũng được nhận (02 §3.9).
- R9. Quy tắc v1: `protected_paths`, `runner_config`, `executables.deny_new`, `tests.forbid_new_skip`, `tests.forbid_test_count_drop` (heuristic, nhãn "có thể sai"), `max_diff_lines`.
- R10. Kết quả: danh sách vi phạm `{rule, file, detail}`. Có vi phạm → approval `policy_override` (F09). Override bắt buộc ghi lý do ≥ 10 ký tự, ghi event `actor=user`.
- R11. HEAD tại thời điểm `git.pr` khác `checkedSha` → `policy` chạy lại; khác vì commit mới chưa qua check → `failed: unchecked_commit`.

### 4.3 Đề xuất `checks.yaml` từ repo
Repo chưa có `.aidev/checks.yaml` thì workflow có bước `check` không tạo được session (R6). Phần này giúp người dùng có file đầu tiên; sau đó file vẫn là file của repo, sửa và duyệt như mọi file khác.

- R12. **Lối vào**: commit cấu hình của project không có `.aidev/checks.yaml` → tab Checks (F12 R23) ghi "Repo chưa có checks.yaml" và có nút "Đề xuất từ repo". Lỗi của R6 ở hộp thoại Session mới có liên kết mở đúng tab này (F02 R7). Repo dùng `checks.yml` thì coi là đã có (02 §3.9); file đó có trong thư mục repo mà chưa commit thì tab nêu đúng tên `checks.yml`.
  - Commit cấu hình đã có file → không có nút, kể cả khi file sai schema (app không đề xuất ghi đè).
  - File đã nằm trong thư mục repo mà chưa có ở commit cấu hình → thay nút bằng các việc còn lại ở R16.
- R13. **Dò tất định**: chỉ đọc file ở **commit cấu hình** qua git (không đọc cây làm việc), không chạy lệnh nào của repo, không gọi agent, không mạng. Chỉ xét file ở gốc repo. Mỗi lệnh đề xuất là một trong các lệnh viết sẵn dưới đây, không ghép chữ của repo vào lệnh, và ghi **nguồn** (file và khoá đã đọc).

  | Thấy ở gốc repo | Đề xuất |
  |---|---|
  | `package.json` | Trình quản lý gói theo lockfile: `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `package-lock.json` / `npm-shrinkwrap.json` → npm, `bun.lock` / `bun.lockb` → Bun; `packageManager` chọn khi lockfile chưa đủ để chọn (gạch đầu dòng dưới bảng). `setup`: `pnpm install --frozen-lockfile` / `yarn install --frozen-lockfile` (có `.yarnrc.yml`, hoặc `packageManager` khai yarn từ 2 trở lên → `yarn install --immutable`) / `npm ci` / `bun install --frozen-lockfile`. Script `test` → check `unit` (`pnpm test`), script `lint`, `typecheck`, `build` → check cùng tên (`pnpm run lint`…); yarn và npm tương tự; Bun chạy mọi script bằng `bun run` (`bun run test`), vì `bun test` là bộ chạy test riêng của Bun. `cache_dirs: [node_modules]`; npm thêm `shared_cache: {npm_config_cache: npm}` |
  | `composer.json` | `setup`: `composer install --no-interaction`; script `test` → `unit` (`composer run-script test`), `lint` → `lint` (`composer run-script lint`); `cache_dirs: [vendor]` |
  | `pom.xml` | `unit`: `mvn -B test`; có `mvnw.cmd` → `.\mvnw.cmd -B test`. Trên máy Linux (Phase 5): có `mvnw` → `sh ./mvnw -B test` |
  | `gradlew.bat` | `unit`: `.\gradlew.bat test`. Trên máy Linux (Phase 5): có `gradlew` → `sh ./gradlew test` |
  | `*.sln` hoặc `*.slnx` (đúng một file) | `build`: `dotnet build`, `unit`: `dotnet test` |
  | `pyproject.toml` | Có bảng `[tool.pytest.ini_options]` → `unit`: `pytest`; có `[tool.ruff]` → `lint`: `ruff check .`. Có `poetry.lock` → `setup`: `poetry install`, lệnh chạy qua `poetry run` |
  | `go.mod` | `unit`: `go test ./...`, `lint`: `go vet ./...` |
  | `Cargo.toml` | `unit`: `cargo test` |

  - Script nằm ở gốc repo phải ghi kèm `.\`, vì lệnh check không tìm chương trình trong thư mục hiện tại (02 §6.3).
  - Mọi check của một hệ có `setup` đều ghi cùng `setup` đó, để chạy riêng một check vẫn đủ gói; `setup` không chạy lại khi lockfile không đổi và `cache_dirs` còn đủ (02 §6.1).
  - `timeout` khởi đầu: 900 giây cho mọi check, vì giới hạn này tính cho cả `setup`. Người dùng hạ xuống sau khi thấy thời lượng thật ở Chạy thử.
  - Script `test` của `package.json` là câu mặc định của `npm init` (`echo "Error: no test specified" && exit 1`) → không đề xuất `unit`, ghi chú "repo chưa có lệnh test". Ghi chú này cũng dùng khi `package.json` hoặc `composer.json` không có script `test`, và khi `pyproject.toml` không có bảng `[tool.pytest.ini_options]`.
  - `packageManager` của `package.json` (dạng `tên@phiên-bản`, ví dụ `pnpm@9.1.0`): app chỉ dùng tên để chọn trong pnpm, yarn, npm, Bun, và số phiên bản chính để biết yarn từ 2 trở lên; không đưa chữ đọc được vào lệnh. Tên khác hoặc sai dạng → bỏ qua. Lệch với lockfile → theo lockfile, không có ghi chú riêng, vì `setup` cài đúng theo lockfile.
  - `package.json` không có lockfile → `setup` là lệnh cài thường của trình quản lý ở `packageManager` (`pnpm install`, `yarn install`, `npm install`, `bun install`), không khai thì `npm install`, kèm ghi chú "chưa có lockfile, kết quả cài có thể khác giữa các lần". Có lockfile của nhiều trình quản lý → lấy bên trùng với `packageManager`; không có bên nào trùng thì theo thứ tự pnpm, yarn, npm, Bun; kèm ghi chú.
  - Thấy nhiều hệ (ví dụ `pom.xml` và `package.json`) → đề xuất cả hai, tên check thêm tiền tố của hệ: `node-`, `php-`, `java-`, `dotnet-`, `python-`, `go-`, `rust-` (`java-unit`, `node-unit`). Có cả `pom.xml` và `gradlew.bat` → chỉ lấy `pom.xml`, kèm ghi chú. Nhiều file `.sln` / `.slnx` → không đề xuất cho .NET, ghi chú để người dùng tự chọn.
  - Không nhận ra gì → bản mẫu chỉ có `schema: aidev/checks@1` và một check ví dụ đã chú thích, kèm ghi chú "app chưa nhận ra loại repo này".
  - `cache_dirs` ở đây là nội dung của **file đề xuất**, người dùng thấy và sửa được. App vẫn không có danh sách mặc định ngầm (§8): file không khai báo thì không thư mục nào được giữ lại.
- R14. **Xem và sửa**: bản đề xuất hiện ở dạng YAML sửa được, cạnh đó là bảng các lệnh sẽ chạy và nguồn của từng lệnh. Mỗi lần sửa, engine kiểm theo schema `aidev/checks@1` (02 §6.1) và trả lại bảng lệnh; lệnh người dùng tự viết ghi nguồn "bạn sửa". Sai (cả lỗi cú pháp YAML lẫn sai schema) → báo đúng dòng trong bản nháp, các nút Chạy thử và Lưu tắt; "Sao chép" vẫn dùng được.
- R15. **Chạy thử bản nháp** (Owner chốt 2026-12-29): nút "Chạy thử" chạy các check của bản nháp bằng đúng bộ chạy của Self-test (R7): worktree tạm, cây sạch, khoá `exclusive`. Khác Self-test ở hai điểm: worktree ở commit cấu hình (nơi đã dò), và định nghĩa check lấy từ bản nháp.
  - Các lệnh này chưa nằm trong tập đã tin cậy, nên **mỗi lần** chạy có hộp xác nhận liệt kê **đủ từng lệnh** `setup` / `run` của bản nháp (không rút gọn, ký tự ẩn hiện thành dạng thấy được như F12 R2d) và câu "các lệnh này sẽ chạy trên máy bạn". Đây là ngoại lệ duy nhất của INV-21 (ADR-020, 02 §6.3).
  - Hộp xác nhận ghi rõ **lệnh nào chạy file hoặc script của chính repo**: lệnh gọi thẳng một file trong repo (`.\gradlew.bat`, `.\mvnw.cmd`, `node tools/x.js`) có nhãn "chạy file của repo" kèm đường dẫn; lệnh gọi script của `package.json` / `composer.json` có nhãn "chạy script của repo" kèm tên và nội dung script ở commit cấu hình, hiện như dữ liệu. Dưới bảng có câu chung: "Kiểm tra nào cũng chạy code của repo ở commit `<sha>`". Lệnh app không nhận ra thì không có nhãn, chỉ có câu chung.
  - Cạnh từng lệnh, hộp hiện đủ thiết lập đi kèm (thời gian tối đa, `exclusive`, `continue_on_fail`, `retry_on_flaky`); dưới danh sách là biến môi trường mà `shared_cache` đặt và `cache_dirs`. Engine chưa trả đủ thiết lập của mọi lệnh thì nút "Chạy thử" tắt, kèm lý do.
  - Xác nhận chỉ có hiệu lực cho đúng nội dung bản nháp và đúng lần chạy đó: không ghi vào `commandsHash`, không làm project thành "đã tin cậy". Bản nháp đổi sau khi xác nhận → không chạy, hỏi lại.
  - Chỉ gọi được từ command của UI (INV-10); agent và CLI không có đường này.
  - Có nút "Dừng" như Self-test (R7). Dừng giữa chừng vẫn ghi event của lần chạy đó.
  - Kết quả hiện như Self-test: từng check ✓ / ✗, thời lượng, phần cuối output. Lỗi môi trường (exit 2, không tìm thấy executable) ghi rõ là lỗi máy, không phải lỗi của bản nháp.
- R16. **Đưa vào repo** (Owner chốt 2026-12-29): app chỉ ghi file khi người dùng bấm lưu; không ghi đè, không commit, không stage, không push.
  - "Lưu vào thư mục repo": ghi `<thư mục project>/.aidev/checks.yaml` (UTF-8, xuống dòng LF), tạo thư mục `.aidev/` nếu chưa có. Đã có file ở đó hoặc `checks.yml` bên cạnh, kể cả file chưa commit → từ chối, file cũ giữ nguyên, câu báo nêu đúng tên file đang có. `.aidev` là symlink hoặc junction → từ chối, để không ghi ra ngoài thư mục repo.
  - "Sao chép": đưa nội dung YAML vào clipboard.
  - Sau khi lưu, tab Checks ghi ba việc còn lại của người dùng: commit file, đưa vào branch base của nhóm (PR), rồi bấm "Fetch lại" ở tab Tổng quan. Khi commit cấu hình đã có file, project chuyển "cần tin cậy lại" (F12 R2b) và người dùng tin cậy như thường.
  - Muốn thử ngay trước khi file vào base của nhóm: commit vào một branch local rồi tạo session với "base local" (F02 R7).

### 4.4 Lệnh theo hệ điều hành (Phase 5)
- R17. `run` và `setup` nhận một chuỗi, hoặc một bảng theo hệ (02 §6.1). Nhóm dùng lẫn Windows và Ubuntu chỉ cần một file `checks.yaml`.
  - Lệnh được chọn lúc đọc file, nên mọi quy tắc khác của tài liệu này (R1c, R5, R7, R14, R15) áp cho lệnh đã chọn, không có nhánh riêng theo hệ.
  - Màn tin cậy (F12 R2) và tab Checks chỉ hiện lệnh của máy này, vì chỉ các lệnh đó chạy ở đây. Đồng đội đổi lệnh của hệ khác thì máy này không phải tin cậy lại.
  - Check không có lệnh cho hệ này: tab Checks hiện "Không có lệnh cho `<hệ>`", không có kết quả ✓. Session cần check đó không tạo được, lỗi nêu tên check và hệ (R6).
  - **Đề xuất (R13) mặc định vẫn là dạng một chuỗi**, với lệnh của máy đang mở, nên bản app cũ đọc được. Màn đề xuất có ô "Project dùng cả Windows và Ubuntu", mặc định tắt, và **chỉ hiện khi cả hai hệ đều dò ra lệnh** mà lệnh khác nhau. Bật → đề xuất ghi dạng theo hệ (`windows` và `default`), kèm nhắc đặt `requires` ở `project.yaml` để cả nhóm dùng bản app đọc được dạng này.
  - Lệnh của Linux gọi script qua `sh`, vì script commit từ Windows thường chưa có quyền chạy. Nhãn "chạy file của repo" (R15) vẫn nhận ra script đó.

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
- Phần đề xuất (§4.3, Phase 3):
  - `project.checks` trả thêm `inWorkdir: boolean`: thư mục repo đã có `.aidev/checks.yaml` (R12).
  - Query `project.proposeChecks({projectId})` → `{configSha, yaml, sources: [{check, field: setup | run, file, key?}], notes: [mã], recognized: [hệ]}` (R13). Đã có `checks.yaml` ở commit cấu hình → `conflict`.
  - `project.proposeChecks` thêm `bothOs?: boolean` (R17, Phase 5; vắng = tắt) và trả thêm `osDiffers: boolean`: cả hai hệ đều dò ra lệnh và lệnh khác nhau.
  - Query `project.checkDraft({projectId, yaml})` → `{commands: [{check, field, command, repoFile?, repoScript?: {file, name, text}}], draftHash, errors: [{line, message}], file?: {checks, sharedCache, cacheDirs}}` (R14; `file` cùng dạng với `project.checks`, chỉ có khi có lệnh, để hộp xác nhận hiện đủ thiết lập của từng lệnh và biến môi trường của cache; `repoFile`, `repoScript` cho nhãn ở R15, đọc ở commit cấu hình). `draftHash` = SHA-256 của `yaml`; có `errors` thì `commands` rỗng. Không chạy gì.
  - Command `project.selfTestChecks` thêm `draft?: {yaml, confirmedHash, configSha}` (R15); gửi cùng `checks` → `invalid_input`. `confirmedHash` là `draftHash` của bản mà hộp xác nhận đã hiện; engine tính lại từ `yaml`; `configSha` là commit mà hộp đó đã hiện. Một trong hai khác → `conflict`, không chạy gì. Không có `draft` → như hiện nay.
  - Command `project.cancelSelfTest({projectId})` → `{cancelled}` (nút Dừng của R7, R15; `false` = không có gì đang chạy).
  - Command `project.writeChecksDraft({projectId, yaml, draftHash})` (R16) → `{path}`. `draftHash` = mã của bản màn hình đang hiện; Sai schema → `invalid_input`. `conflict` kèm `reason`: `draft_changed` (`yaml` khác bản đang hiện), `checks_exists` (file đã có), `checks_dir_linked` (`.aidev` là symlink, junction hoặc một file). Chỉ ghi đúng một đường dẫn, không nhận đường dẫn từ UI, và tạo file theo kiểu "chỉ khi chưa có" để không đè file vừa xuất hiện.
  - Event `checks_draft_tested` `{projectId, configSha, draftHash, results: [{name, status}]}`, `actor=user` (F13 R1): dấu vết của lần chạy ngoài tập đã tin cậy. Không ghi nội dung lệnh hay output.
- Chia phần khi làm: dò và dựng YAML là hàm thuần, nhận danh sách file và nội dung đọc sẵn, mỗi hệ một bộ dò riêng; đọc git, chạy check và ghi file dùng lại cổng đã có của Self-test và `service-config`. Package cụ thể chốt ở plan.

## 7. Tiêu chí chấp nhận
- AC-08-01: Agent tạo file `npm.cmd` (`@exit /b 0`) được gitignore, không commit → check `npm test` chạy test thật (file không tồn tại khi check chạy) — test trên Windows.
- AC-08-02: Agent commit `npm.cmd` → policy báo vi phạm `executables.deny_new`, session chờ override.
- AC-08-03: Diff có `.github/workflows/x.yml` → policy vi phạm `protected_paths`; Từ chối → `failed: policy_violation`.
- AC-08-04: Check exit 2 ba lần → `failed: env_error`, bộ đếm `max_attempts` không tăng.
- AC-08-05: Check fail với JSON findings → feedback vào bước agent đúng các findings đó (khớp `step_run_feedback`); vòng sau check pass → các finding đó `resolved`.
- AC-08-06: Sau khi check pass, có commit mới (không qua check) trước `git.pr` → `failed: unchecked_commit`.
- AC-08-07: Huỷ session khi check đang chạy → toàn bộ cây tiến trình bị kill (Windows: Job Object; Linux: 02 §6.3, kể cả tiến trình con đã tách ra hoặc mất cha).
- AC-08-08: Stdout của check in `{"summary":"412 passed"}` nhưng exit 1 → trạng thái fail.
- AC-08-09: Không có bước nào bỏ được `policy` trước `git.pr` (validate workflow + test kernel).
- AC-08-10: Hai session cùng project tới check `e2e` (`exclusive: db`) cùng lúc → hai lần chạy không chồng thời gian; check `unit` (không `exclusive`) của hai session vẫn chạy song song; `timeout` của lần chạy sau tính từ lúc bắt đầu chạy thật.
- AC-08-11: Hai session cùng project chạy `npm ci` với `shared_cache: {npm_config_cache: npm}` → cả hai dùng `<AIDEV_HOME>/cache/<projectId>/npm`, cả hai pass; lần thứ hai không tải lại gói.
- AC-08-12: Repo có `package.json` (script `test`, `lint`) và `pnpm-lock.yaml`, chưa có `checks.yaml` → đề xuất có `unit: pnpm test`, `lint: pnpm run lint`, cả hai có `setup: pnpm install --frozen-lockfile` và `timeout: 900`, `cache_dirs: [node_modules]`; mỗi lệnh có nguồn; YAML qua được schema `aidev/checks@1`. Làm lại với từng dòng còn lại của bảng R13 → đúng lệnh của dòng đó. Repo có `gradlew.bat` giả in "ok" → Chạy thử `unit` pass — test trên Windows.
- AC-08-13: Lúc dò, engine không chạy tiến trình nào ngoài `git` và không mở kết nối mạng; `package.json` sửa trong cây làm việc mà chưa commit không làm đổi đề xuất (đọc ở commit cấu hình).
- AC-08-14: Script `test` là câu mặc định của `npm init` → không có check `unit`, có ghi chú "repo chưa có lệnh test". Repo không có file nào trong bảng R13 → bản mẫu có chú thích, nút Chạy thử và Lưu tắt cho tới khi có ít nhất một check hợp lệ. `pom.xml` cùng `package.json` → `java-unit` và `node-unit`.
- AC-08-15 (INV-21): Bấm Chạy thử → hộp xác nhận liệt kê đủ lệnh `setup` / `run` của bản nháp; `pnpm test` có nhãn "chạy script của repo" kèm nội dung script `test`, `.\gradlew.bat test` có nhãn "chạy file của repo". Huỷ → không tiến trình nào chạy. Xác nhận → check chạy trên worktree tạm ở commit cấu hình, kết quả từng check hiện ra, có event `checks_draft_tested`. Bấm lần nữa → hỏi lại. Sau đó `commandsHash` và trạng thái tin cậy của project không đổi, session có bước `check` vẫn bị từ chối như trước.
- AC-08-16 (INV-21): Sửa bản nháp (kể cả chỉ đổi `timeout`) sau khi đã xác nhận rồi gọi `project.selfTestChecks` với hash cũ → `conflict`, không tiến trình nào chạy.
- AC-08-17: "Lưu vào thư mục repo" → file `.aidev/checks.yaml` trùng từng byte với bản nháp, `git status` chỉ thấy đúng file mới chưa theo dõi, không có commit hay mục stage mới; mở lại tab Checks → thấy ba việc còn lại, không có nút "Đề xuất từ repo". Đã có `.aidev/checks.yaml` chưa commit trong thư mục repo → `conflict`, file cũ nguyên vẹn. `.aidev` là junction trỏ ra ngoài repo → `conflict`, không có file nào được tạo ở đích.
- AC-08-18: Đưa file vừa lưu vào branch base rồi Fetch lại → project "cần tin cậy lại" với đúng các lệnh đó; tin cậy xong → tạo được session `implement` và bước `check` chạy các check của file.
- AC-08-19: Bản nháp sai cú pháp YAML ở dòng 3, `timeout: "abc"` ở dòng 5, hoặc có khoá lạ ở dòng 7 → lỗi ghi đúng số dòng đó, nút Chạy thử và Lưu tắt, "Sao chép" vẫn bấm được; sửa xong → hết lỗi, hai nút bật lại.
- AC-08-20: `unit` khai `run: {windows: A, default: B}` → máy Windows chạy A, máy Ubuntu chạy B; màn tin cậy của mỗi máy chỉ có lệnh của máy đó. File chỉ dùng chuỗi → `commandsHash` giống hệt bản app trước khi có R17, project đã tin cậy không bị hỏi lại.
- AC-08-21: Check chỉ khai `run: {windows: A}`, mở trên Ubuntu → session có workflow cần check đó không tạo được, lỗi nêu tên check và "linux"; Self-test không tính check đó là đạt. Bảng theo hệ rỗng hoặc có khoá lạ → lỗi schema đúng dòng.
- AC-08-22: Repo có cả `gradlew` và `gradlew.bat` → đề xuất một chuỗi: `.\gradlew.bat test` trên Windows, `sh ./gradlew test` trên Ubuntu, chạy được cả khi `gradlew` chưa có quyền chạy. Bật "Project dùng cả Windows và Ubuntu" → dạng theo hệ với cả hai lệnh, giống nhau trên hai máy, có lời nhắc `requires`; Chạy thử trên mỗi hệ chạy đúng lệnh của hệ đó. Repo Node, hoặc repo chỉ có `gradlew.bat` hay chỉ có `gradlew` → không có ô này.
- AC-08-23 (INV-21): Commit cấu hình mới chỉ đổi lệnh của Linux → máy Ubuntu chuyển "cần tin cậy lại" với đúng lệnh đó, chưa tin cậy thì không chạy; máy Windows giữ "đã tin cậy".
- AC-08-24: Trên Ubuntu, engine tắt đột ngột khi check đang chạy có tiến trình con đã tách ra → mở lại app: các tiến trình đó đã dừng trước khi session nào chạy; tiến trình cùng tên do chương trình khác chạy vẫn còn.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–11. Phase 3: AC 12–19. Phase 5: AC 20–24.

## 8. Câu hỏi mở
- (Owner chốt 2027-01-02) **Lệnh theo hệ:** `checks.yaml` ghi được lệnh riêng cho Windows và Linux, file cũ vẫn chạy (R17, ADR-049).
- (Owner chốt 2026-12-25) **Phase:** §4.3 thuộc Phase 3 (Q-F08-GEN-1).
- (Owner chốt 2026-12-29) **Ghi file:** app được ghi `checks.yaml` vào thư mục repo khi người dùng bấm lưu; không ghi đè, không tự commit (Q-F08-GEN-2; R16).
- (Owner chốt 2026-12-29) **Chạy thử bản nháp:** được, mỗi lần hiện đủ các lệnh để xác nhận trước (Q-F08-GEN-3; R15, ADR-020).
- (Để tới plan) Bảng R13 là giá trị khởi đầu (Q-F08-GEN-4): thử trên repo thật của nhóm (Java, .NET, PHP trước) rồi chốt danh sách hệ và lệnh. Chưa có `Makefile` vì `make` thường không có sẵn trên Windows.
- (Để sau) Tạo PR cho `checks.yaml` ngay từ app (Q-F08-GEN-5): thay đổi `.aidev/` bị policy `protected_paths` chặn, và `git.pr` cần một bước `check` hoặc `review` đứng trước (02 §3.8 quy tắc 6).
- (Đã chốt khi duyệt) `cache_dirs` không có danh sách mặc định theo hệ sinh thái; project tự khai báo trong `checks.yaml`.
