# Spike S6 — Process và git trên Windows

Quyết định: [ADR-006](../adr/ADR-006-windows-process-git.md) (proposed).
Code:
- `packages/contracts/src/process.ts`
- `packages/adapters/process`
- `packages/adapters/git`

## Câu hỏi (01 §9)
1. Kill cây tiến trình: dùng Job Object hay `taskkill`? Cần native addon không? NFR-05 (dừng hẳn ≤ 10 s) có đạt không?
2. Chặn tìm lệnh ở cwd: `NoDefaultCurrentDirectoryInExePath` và resolve tuyệt đối có chặn được shim `git.cmd`/`npm.cmd` không? Chạy `.cmd` thế nào cho an toàn (BatBadBut)?
3. Env allowlist có chặn secret không, và có làm hỏng công cụ không?
4. Chuẩn hoá đường dẫn (`realpath.native`): tên 8.3, junction, symlink, `\\?\`, khoảng trắng, Unicode.
5. Git:
   - `git lfs push` có đẩy đúng sha khi tắt hook không?
   - worktree kết hợp với submodule và sparse-checkout;
   - cây sạch (`clean`);
   - khoá repo (INV-19).

## Đã làm
- Thử nghiệm rời bằng script trong thư mục tạm, không commit: cây node 4 tầng, đo 3 cách kill; đo khe hở khi gán job; thử shim trong cwd; chạy với env tối thiểu; `realpath`; thứ tự LFS; `clean`.
- Thư viện và test:
  - `createProcessRunner()`: Job Object qua koffi, resolve tuyệt đối, cmd.exe an toàn, env allowlist, output ra file tạm;
  - `canonicalPath`;
  - `createDefaultGit()`: `GitClient` cộng `Workspace`, gồm `addWorktree` (sparse, submodule), `commitAll`, `pushChecked` (có LFS), `cleanTree`;
  - `RepoMutex` và `withLockRetry`.
- Chạy test:
  - `pnpm test`: 86 test, khoảng 17 s toàn repo;
  - `pnpm --filter @aidev/adapter-git test:slow`: LFS, và INV-19 với 4 session × 5 commit cộng push, lặp 3 lần (`AIDEV_S6_REPEAT=20` cho đủ AC-10-09);
  - `pnpm --filter @aidev/adapter-git bench`: repo tổng hợp 20 000 file.
- Môi trường đo: Windows 10 22H2, 4 CPU, Node 22.20, Git 2.45.2, git-lfs 3.5.1. **CPU đang 100 % do tiến trình khác chạy song song**, nên các số thời gian là cận trên.

## Số đo
**Kill cây** (node 4 tầng; "survivors" là số process còn sống sau 3 s):

| Cách | cây thường | cháu mất cha (orphan) | con `detached` |
|---|---|---|---|
| `taskkill /T /F` | 0 sống, 124–131 ms | **2/4 sống** (lặp lại ổn định) | 0 sống, 116–222 ms |
| Job Object, gán sau spawn | 0 sống, 2 ms | 0 sống, 3 ms | 0 sống, 11 ms |
| Job Object qua shim | 0 sống, 5 ms | 0 sống, 4 ms | 0 sống, 22 ms |

- **Khe hở khi gán job sau spawn** (`cmd.exe → ping.exe`): 160 lần, **0 lần lọt**. Từ lúc `spawn` trả về tới lúc gán xong: p50 2,4–2,7 ms, max 10,5–12 ms. `conhost.exe` đôi khi được tạo trước khi gán, không đáng kể vì nó tự thoát cùng console.
- **Test NFR-05**: abort hoặc timeout → cả cây chết, `stopMs` < 10 s, cụ thể vài chục ms. Engine bị kill → OS đóng handle job → cả cây chết (`KILL_ON_JOB_CLOSE`).
- **Chi phí**:

  | Hạng mục | Số đo |
  |---|---|
  | koffi | 1,9 MB JS + 1,1 MB prebuilt `@koromix/koffi-win32-x64`; chạy được với `--ignore-scripts` |
  | Nạp koffi | +22 ms (node + koffi 97 ms, node trần 75 ms) |
  | PowerShell `Add-Type` (phương án thay) | 281 ms biên dịch, 460 ms mỗi lần gọi |
  | `git rev-parse` qua runner | ~70 ms/lệnh |
  | `git rev-parse` bằng `spawnSync` với env allowlist | ~43 ms/lệnh |

**Tìm lệnh ở cwd** (cwd chứa `git.cmd`, `npm.cmd`, và `hostname.exe` là bản sao của whoami):

| Đường gọi | Không có biến | `NoDefault…=1` |
|---|---|---|
| `cmd.exe /c git --version` | chạy **shim** | git thật |
| Node/libuv `spawn('hostname')`, biến chỉ đặt cho process con | chạy **shim** | **vẫn chạy shim** |
| Node/libuv `spawn('hostname')`, biến đặt trong env của chính engine | — | thật |
| `resolveExecutable` của adapter | thật (không bao giờ xét cwd, bỏ `.` trong PATH) | thật |

- Spawn `.cmd` không qua shell → `EINVAL` (Node đã vá CVE-2024-27980).
- Gọi qua `cmd.exe /d /v:off /s /c` với đối số quote: các ký tự `& | < > ^ ( )`, Unicode và `\` cuối tới nguyên vẹn, không bị injection. Đối số chứa `" % !` bị từ chối.

**Env**:
- Process con không thấy `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY`, `GH_TOKEN`, `GIT_DIR` của engine. `neverPassEnv` thắng cả `passEnv`.
- Với **đúng** danh sách 02 §5 (PATH, HOME/USERPROFILE, LANG, TEMP/TMP): npm, git, PowerShell 5, node vẫn chạy được, nhưng `npm config get cache` chuyển từ `%LOCALAPPDATA%\npm-cache` sang `%USERPROFILE%\npm-cache`. Thiếu `LOCALAPPDATA` làm cache bị đổi chỗ mà không báo.

**Đường dẫn**:
- `realpathSync.native`:
  - tên 8.3 → tên dài;
  - junction → đường dẫn đích;
  - bỏ tiền tố `\\?\`;
  - trả về đúng hoa thường như trên đĩa;
  - path không tồn tại → `ENOENT` (`canonicalPath` resolve tổ tiên rồi nối lại phần đuôi).
- `realpathSync` bản JS **giữ nguyên tên 8.3**, kể cả khi đã đi qua junction.
- Máy này không tạo được symlink (`EPERM`, chưa bật Developer Mode), nên test symlink tự skip có lý do.

**Git**:
- Hook pre-push do agent cài: không chạy với `-c core.hooksPath=<rỗng>`. Đối chứng bằng git trần thì hook chạy và chặn push.
- Push dùng refspec `sha:refs/heads/b`; `ls-remote` khớp sha; HEAD lệch `checkedSha` → không push; non-fast-forward → `push_rejected`, không force.
- **LFS với remote là bare repo cục bộ** (git-lfs tự dùng `lfs-standalone-file`):
  - `git lfs push origin <sha>` **trước** khi push ref → 1 object lên remote; clone mới có nội dung thật (AC-10-17).
  - Push ref **trước** rồi mới `lfs push` → exit 0 nhưng **0 object**, vì remote-tracking ref đã chứa commit. `--object-id` mới đẩy được.
- **Submodule trong worktree**: `submodule update --init --recursive` chạy được. gitdir của submodule nằm ở `.git/worktrees/<id>/modules/<path>`, tách khỏi các worktree khác. Submodule trỏ tới path cục bộ cần `protocol.file.allow=always` (chỉ dùng trong test).
- **Sparse cone trong worktree**: `worktree add --no-checkout` → `sparse-checkout set --cone` → `checkout`. Chỉ cone cộng file ở gốc được checkout; `status` sạch; commit không làm mất file ngoài cone. Repo chính vẫn đầy đủ, nhưng git ghi `extensions.worktreeConfig=true` vào config chung.
- **`git clean`**: `-xfd` (như 02 §6.4) **bỏ qua repo git lồng**: agent tạo `evil/.git` thì file trong đó còn nguyên. `-ffdx` xoá được. `-e node_modules` giữ cả `node_modules` lồng.
- **`.lock`**: `index.lock` giả → thử lại 3 lần → `lock_busy`, file `.lock` còn nguyên.
- **INV-19**: 2 worktree song song (bộ test nhanh) và 4 × 5 commit cộng push (`test:slow`) → không lỗi, `fsck` sạch. Lặp 20 lần: xem dòng cuối mục này.
- **Repo tổng hợp 20 000 file / 200 thư mục** (2 lần chạy, CPU bận):

  | Bước | Lần 1 | Lần 2 (`checkout.workers=0`) |
  |---|---|---|
  | fast-import | 1,8 s | 1,5 s |
  | worktree add đầy đủ (20 000 file) | 56 s | 42 s |
  | worktree add sparse cone 2 thư mục (200 file) | 3,2 s | 5,1 s |
  | `status` đầy đủ (lần đầu / lần 2) | 1,1 s / 0,3 s | 1,3 s / 0,6 s |
  | `status` sparse | 1,2 s | 0,6 s |
  | `cleanTree`, không có gì để xoá | 0,5 s | 0,5 s |
  | `cleanTree`, xoá 2 000 file, giữ 2 000 file `node_modules` | 19 s | 40 s |
  | `worktree remove --force` | 50 s | 39 s |

- INV-19 lặp 20 lần (`AIDEV_S6_REPEAT=20`, 4 session × 5 commit + push, không thử lại khi gặp `.lock`): **20/20 đạt**, không lỗi `.lock`, `fsck` sạch. Tổng 212 s, khoảng 10,6 s mỗi vòng.

## Kết luận
1. **Job Object qua koffi, gán ngay sau spawn** (ADR-006):
   - kill đủ cả cây trong vài ms, đạt NFR-05 với dư địa lớn;
   - engine crash thì cây cũng chết;
   - `taskkill` bỏ sót cháu mất cha nên chỉ dùng làm dự phòng.
   - Chi phí đóng gói nhỏ: khoảng 3 MB, N-API, không build. Cần `asarUnpack`, chuyển sang S1.
2. **Chống shim trong cwd cần cả hai lớp**:
   - Adapter tự resolve đường dẫn tuyệt đối, vì libuv bỏ qua biến đặt cho process con.
   - Đặt `NoDefaultCurrentDirectoryInExePath=1` cho process con, vì cmd.exe trong check có tìm theo cwd.
   - `.cmd` gọi qua `cmd.exe /d /v:off /s /c` và từ chối ký tự nguy hiểm.
3. Env allowlist chặn được secret. Danh sách trong 02 §5 thiếu biến hệ thống Windows: xem đề xuất 1.
4. Đường dẫn luôn chuẩn hoá bằng `realpathSync.native`, không dùng bản JS.
5. Git:
   - Dùng `-c core.hooksPath=<rỗng>` cho mọi lệnh.
   - `git lfs push <sha>` phải chạy **trước** push ref; nếu ngược thứ tự thì mất object mà không báo lỗi.
   - Worktree chạy được với cả submodule lẫn sparse cone.
   - Repo lớn nên dùng sparse: nhanh hơn 8–17 lần ở bước tạo worktree. Worktree đầy đủ của repo 20 000 file mất 40–60 s trên máy bận.
   - Cây sạch phải dùng `clean -ffdx`.

## Việc còn mở
- `engine-host` (Phase 1): đặt `process.env.NoDefaultCurrentDirectoryInExePath = '1'` cho chính engine lúc khởi động.
- S1: `asarUnpack` cho `koffi/**/*.node` và `@koromix/koffi-win32-x64`; thử koffi trong Electron `utilityProcess` bản đóng gói.
- CI: thêm job `pnpm --filter @aidev/adapter-git test:slow` (cần git-lfs trên runner; `windows-latest` có sẵn). File `ci.yml` chưa sửa trong spike này.
- Chưa làm (thuộc F10/F08):
  - namespace branch `aidev/<user>/` (R7);
  - trailer, fetch hoặc gộp fetch, `merge-tree`, PR;
  - tin cậy lệnh (INV-21);
  - che secret trong output (INV-12; output trả về **chưa** che);
  - `clean` bên trong submodule (`submodule foreach --recursive git clean -ffdx`).
- Đo lại bảng repo lớn trên máy rảnh hoặc CI. Thử `checkout.workers` và loại trừ thư mục worktree khỏi Defender.
- Khe hở gán job (A2): chưa thấy lần nào lọt. Nếu cần đảm bảo tuyệt đối thì chuyển sang shim A3 (+~100 ms mỗi lệnh).
- Output vượt giới hạn: adapter đang kill và trả `output_limit`. Cần spec chốt (đề xuất 4).

## Đề xuất đổi spec
| # | Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|---|
| 1 | 02-framework-spec | §5 (env agent), §6.3 (env check) | Allowlist cơ bản thêm các biến hệ thống Windows không chứa secret: `SystemRoot`, `SystemDrive`, `windir`, `ComSpec`, `PATHEXT`, `APPDATA`, `LOCALAPPDATA`, `ProgramData`, `ProgramFiles*`, `CommonProgramFiles*`, `HOMEDRIVE`/`HOMEPATH`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`, `OS`. Ghi rõ engine luôn ép `NoDefaultCurrentDirectoryInExePath=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_CONFIG_*`. | Với đúng danh sách 02 §5, npm chuyển cache sang `%USERPROFILE%\npm-cache` mà không báo (đo ở S6). `BASE_ENV_ALLOWLIST` trong `adapters/process/src/env.ts`; test `lookup-env.test.ts`. |
| 2 | 02-framework-spec (và 01 §6.3) | §6.3 | Thay "Windows: `NoDefaultCurrentDirectoryInExePath=1`" bằng ba ý: (a) adapter luôn resolve executable tuyệt đối qua PATH đã lọc (bỏ cwd, `.` và mục tương đối); (b) đặt biến đó cho **cả process engine** lẫn process con; (c) "shell của hệ điều hành" là `%SystemRoot%\System32\cmd.exe /d /v:off /s /c` (không lấy từ `ComSpec`). | libuv chạy `hostname.exe` trong cwd dù process con có biến; chỉ khi biến nằm trong env của engine mới không chạy. cmd.exe chạy `git.cmd` trong cwd khi thiếu biến. Test `lookup-env.test.ts`. |
| 3 | 02-framework-spec (và F08 R1, draft) | §6.4 | `git clean -xfd` → `git clean -ffdx` (thêm `-f` thứ hai), kèm `-e <cache_dir>` cho từng `cache_dirs`. Có submodule thì clean cả bên trong. | `-xfd` để nguyên file trong repo git lồng (`evil/.git`), tức agent giấu được file khỏi "cây sạch" (INV-07). `-ffdx` xoá được. Test `workspace.test.ts › INV-07`. |
| 4 | 02-framework-spec | §6.2 | Chốt hành vi khi output vượt 10 MB: dừng check (kill cả cây), kết quả fail với lý do `output_limit`, giữ 10 MB cuối để hiển thị. | Spec chỉ ghi "giới hạn 10 MB"; ghi file không chặn được process ghi tiếp làm đầy đĩa. Adapter đã làm theo đề xuất này (`kill-tree.test.ts › output_limit`). |
| 5 | F10-git-workspace-pr (draft, session duyệt F03–F15) | R2, R5 | R2: "`-c core.hooksPath=<rỗng>` trên **mọi** lệnh git của engine", **không** ghi vào config worktree, vì config theo worktree buộc bật `extensions.worktreeConfig` ở config chung. R5: ghi rõ `lfs push` sau khi ref đã lên remote sẽ im lặng không đẩy gì; khôi phục bằng `git lfs push --object-id`. R1d: nêu hệ quả là sparse trong worktree bật `extensions.worktreeConfig=true` ở repo của dev. | Test `submodule-sparse.test.ts` (kiểm `extensions.worktreeConfig`), `slow/lfs.slow.ts › bẫy thứ tự`. |
