# ADR-006 — Chạy process và git trên Windows: Job Object qua koffi, resolve lệnh tuyệt đối, git qua ProcessRunner
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
- NFR-05: Stop phải dừng hẳn cả cây tiến trình trong ≤ 10 s. Check và agent sinh process con, cháu (npm → node → esbuild…), có process `detached` hoặc mất cha.
- 01 §6.3: lệnh có thể bị chiếm qua thư mục hiện tại (shim `git.cmd`, `npm.cmd` do agent đặt trong worktree).
- 02 §5, §6.2–6.4: env allowlist; output ra file tạm có giới hạn; check chạy trên cây sạch.
- 02 §14.1, INV-06, INV-19, L4 (01 §6.2): git không tự gc, khoá theo repo, không xoá `.lock`, push đúng sha với hook tắt.
- Node không có API Job Object. Node chặn spawn trực tiếp `.cmd/.bat` (CVE-2024-27980), nên phải tự gọi qua cmd.exe (rủi ro BatBadBut).
- Số đo ở `docs/spikes/S6-windows-process-git.md`.

## Phương án

### A. Kill cây tiến trình
| Phương án | Ưu | Nhược |
|---|---|---|
| A1. `taskkill /T /F` (PoC) | Không có phụ thuộc. | Đi theo PID cha nên **bỏ sót cháu đã mất cha**: 2/4 process còn sống, đo lặp lại. Không dọn được hậu duệ sau khi process gốc đã thoát. Engine crash thì cây mồ côi. Mỗi lần kill tốn ~110–220 ms vì phải spawn `taskkill`. |
| A2. **Job Object qua koffi (FFI)**, gán ngay sau `spawn` | Kill đủ 4/4 cả khi cháu mất cha hoặc `detached`, mất 2–22 ms. `KILL_ON_JOB_CLOSE`: engine crash thì OS kill cả cây. `DIE_ON_UNHANDLED_EXCEPTION`: process crash không treo hộp thoại WER. Không cần build native. | Thêm phụ thuộc native: koffi ~1,9 MB JS + 1,1 MB prebuilt win32-x64, N-API. Script cài đặt phải tắt (`allowBuilds: koffi: false`). Phải `asarUnpack` khi đóng gói (S1). Còn khe hở lý thuyết giữa `spawn` và `AssignProcessToJobObject` (đo p50 2,4 ms, 0/160 lần lọt). |
| A3. Job Object qua shim (node + koffi tự vào job rồi mới spawn lệnh) | Không có khe hở. | Thêm một process node cho mỗi lệnh (~+75–100 ms, ~30 MB RAM). Trong Electron cần `ELECTRON_RUN_AS_NODE`. |
| A4. PowerShell `Add-Type` / helper C# biên dịch sẵn | Không cần koffi. | Add-Type mất ~280 ms biên dịch + ~460 ms mỗi lần gọi. Helper exe phải build, ký, và dễ bị AV báo nhầm. |

### B. Tìm lệnh
| Phương án | Ưu | Nhược |
|---|---|---|
| B1. Chỉ đặt `NoDefaultCurrentDirectoryInExePath=1` trong env của process con | Đơn giản. | Chỉ có tác dụng với **cmd.exe trong process con**. libuv của engine vẫn chạy `hostname.exe` trong cwd: đo được, trừ khi biến này nằm trong env của chính engine. |
| B2. **Tự resolve đường dẫn tuyệt đối** theo PATH đã lọc (bỏ `.`, mục rỗng và mục tương đối; chỉ `.com/.exe/.bat/.cmd`) **và** đặt biến trên cho process con | Đóng cả hai đường: libuv và cmd.exe. Gọi `.cmd` qua `cmd.exe /d /v:off /s /c`, từ chối đối số chứa `" % !` hoặc xuống dòng. | Đối số hợp lệ nhưng có `%` hoặc `"` thì không chạy được qua `.cmd`. Phải dùng `.exe` hoặc truyền qua stdin/file. |

### C. Gọi git
| Phương án | Ưu | Nhược |
|---|---|---|
| C1. `execFile('git')` trực tiếp (PoC) | Nhanh hơn ~25 ms mỗi lệnh. | Không kill được cây (git-remote-*, git-lfs, ssh) khi timeout hoặc huỷ. Env phải tự lọc ở chỗ khác. |
| C2. **git qua `ProcessRunner`** (A2 + B2): git.exe tuyệt đối, `-c gc.auto=0 -c maintenance.auto=false -c core.hooksPath=<rỗng>` cho **mọi** lệnh | Dùng một đường cho timeout, kill cây, env allowlist và giới hạn output. Hook không chạy trong mọi lệnh của engine, không cần ghi config. | Mỗi lệnh tốn ~70 ms thay vì ~45 ms: thêm file tạm và tạo job. |

## Quyết định
1. `adapters/process` dùng **A2 + B2**, mặc định cho cả agent lẫn check:
   - **Job Object** qua koffi với `KILL_ON_JOB_CLOSE | DIE_ON_UNHANDLED_EXCEPTION`, gán ngay sau `spawn` trong cùng tick. Đóng job (kill phần còn sót) cả khi process gốc tự thoát.
   - Nạp koffi lỗi thì tự rơi về `taskkill`. Kết quả ghi `treeKill: 'taskkill'` để engine cảnh báo.
   - A3 (shim) giữ làm phương án dự phòng nếu khe hở của A2 thành vấn đề thật.
2. Executable luôn được resolve tuyệt đối. Không bao giờ tìm theo cwd.
   - `NoDefaultCurrentDirectoryInExePath=1` đặt cho **cả engine** (lúc khởi động, trước khi spawn bất cứ gì — việc của `engine-host`, chưa làm trong S6) lẫn mọi process con (đề xuất A8). Chỉ đặt cho process con thì libuv của engine vẫn chạy `hostname.exe` trong cwd (đo được ở S6).
   - `.cmd/.bat` chạy qua `%SystemRoot%\System32\cmd.exe /d /v:off /s /c` với đối số đã quote. **Không** lấy đường dẫn shell từ `ComSpec` (biến env, agent đổi được). Từ chối `" % !`, CR, LF và NUL.
   - Check `run` (đã được tin cậy, INV-21) chạy qua cùng dòng cmd.exe đó.
3. Env là allowlist: allowlist cơ bản (02 §5 cộng biến hệ thống Windows không chứa secret, xem đề xuất đổi spec), cộng `passEnv`, cộng `setEnv`.
   - `neverPassEnv` thắng tất cả.
   - Luôn ép `GIT_CONFIG_*` (gc.auto=0, maintenance.auto=false) và `GIT_TERMINAL_PROMPT=0`.
4. Output đi ra file tạm, không qua pipe. Mặc định 10 MB mỗi luồng; vượt thì kill cả cây, `outcome: 'output_limit'`.
5. Đường dẫn được chuẩn hoá bằng `fs.realpathSync.native` (không dùng bản JS), bỏ `\\?\`, nối lại phần đuôi chưa tồn tại. So sánh không phân biệt hoa thường.
6. `adapters/git` dùng **C2**.
   - `RepoMutex` theo đường dẫn chuẩn của `.git` chung (INV-19).
   - Gặp lỗi `.lock` thì thử lại từng lệnh ghi sau 1, 2, 4 s, không bao giờ xoá `.lock`.
   - Push chỉ khi `HEAD == checkedSha`, thứ tự: `git lfs push <remote> <sha>` → `push --no-verify <sha>:refs/heads/<b>` (không `+`) → kiểm `ls-remote`.
   - Cây sạch (đề xuất A7, INV-07): `clean -ffdx -e <cache_dir>` cho từng `cache_dirs`, và chạy tương tự trong mọi submodule. `-f` kép là bắt buộc: `clean -xfd` để nguyên repo lồng (`evil/.git`), nên agent giấu được file khỏi cây sạch (test S6 ở `adapters/git`).
7. Interface `ProcessRunner` và `Workspace` (tối thiểu) nằm ở `contracts/src/process.ts`. Dùng `AbortSignalLike` vì `contracts` không có lib DOM hay @types/node.

## Hệ quả
- Được:
  - kill cả cây trong vài ms, kể cả cháu mất cha và khi engine crash;
  - shim trong cwd không chạy được qua cả libuv lẫn cmd.exe;
  - secret của engine không lọt sang process con;
  - hook do agent cài không chạy trong lệnh git của engine;
  - LFS lên remote đúng sha khi tắt hook.
- **Mất đi / chi phí:**
  - Thêm một phụ thuộc native (koffi). Phải theo dõi bản phát hành và tắt script cài đặt. Đóng gói phải `asarUnpack` file `.node` (ràng buộc cho S1).
  - Còn khe hở vài ms giữa `spawn` và gán job. Không có shim A3 thì không đảm bảo tuyệt đối.
  - Mỗi lệnh chậm hơn ~25 ms so với `execFile` trần.
  - Đối số chứa `%` hoặc `"` không truyền được cho file `.cmd/.bat`.
  - Không chạy được trên non-Windows hoặc ARM64 với Job Object: tự rơi về `taskkill`, và v1 chỉ hỗ trợ Windows x64 (NFR-07).
  - Sparse-checkout trong worktree làm git bật `extensions.worktreeConfig=true` trong config **chung** của repo người dùng. Công cụ git cũ hoặc thư viện git khác (bản trước 2.20, một số bản libgit2/JGit) có thể từ chối mở repo đó.
  - `git lfs push` **sau** khi đã push ref thì im lặng không đẩy gì (exit 0). Thứ tự trong adapter là bắt buộc. Cần khôi phục thì dùng `--object-id`.

## Bổ sung 2026-12-25 — cách dự phòng `taskkill` (T-08-19)
Quyết định 1 không đổi. Phần này ghi cách dự phòng chạy thế nào và còn thiếu gì.

**Vì sao trước đây sót cả cây khi thoát app** (#610, AC-16-14): engine gọi `taskkill` rồi thoát ngay. libuv gắn mọi process con
trực tiếp của Node vào một job `KILL_ON_JOB_CLOSE`, con cháu của chúng thì được tách ra. Engine thoát thì Windows giết luôn
`taskkill` vừa gọi và `cmd.exe` gốc của check, còn script và con của nó sống tiếp. Đo trên `windows-latest`, Node 22, mỗi cách
4 lần, cây `cmd.exe → node → node`:

| Engine làm gì | `cmd.exe` | script + con |
|---|---|---|
| gọi `taskkill`, thoát ngay (cách cũ) | chết | **sống 4/4** |
| thoát ngay, không gọi `taskkill` | chết | **sống 4/4** |
| gọi `taskkill` dạng `detached`, thoát ngay | chết | **sống 4/4** (gốc đã chết nên không tìm ra cây) |
| gọi `taskkill`, chờ xong rồi thoát | chết | chết 4/4 |

**Cách sửa:** lúc engine đóng, và ở sự kiện `exit` của process, `finishTreeKills()` kill mọi cây còn lại rồi chờ đồng bộ
`taskkill` xong, tối đa 2 s (app chờ engine 3 s). Lúc engine đang chạy thì không chờ. Có Job Object thì không có gì để chờ.

**Báo cho người dùng:** engine ghi một dòng log mỗi lần chạy, kèm lý do: `koffi_unavailable` (không nạp được koffi) hoặc
`job_rejected` (Windows từ chối gán job). Hiện trên giao diện: T-08-21.

**Giới hạn còn lại, chỉ khi đang dùng cách dự phòng:**
- Cháu đã mất cha không bị giết, vì `taskkill` đi theo PID cha.
- Lệnh tự kết thúc mà để lại process nền thì process nền đó sống tiếp.
- Engine crash hoặc bị kill từ ngoài thì chỉ process gốc của cây chết.
- `taskkill` chạy lâu hơn 2 s lúc thoát thì có thể còn sót; engine ghi log khi gặp.

Muốn hết các giới hạn này thì phải có Job Object mà không qua koffi, tức phương án A4 (PowerShell hoặc helper tự biên dịch).
Chưa làm: A4 dễ bị phần mềm diệt virus báo nhầm, mà diệt virus lại là nguyên nhân dễ gặp nhất khiến koffi không nạp được.
