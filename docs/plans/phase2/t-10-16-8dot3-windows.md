# T-10-16: AC-10-05 / AC-10-17 trên máy Windows của Owner (tên 8.3 bật)

> Chạy 2026-12-22 bởi phiên điều phối local ("Ra Soat") trên máy Owner. Mã: `int/p2-2a` @ `c18b70a1`.

## Máy

- Windows 10 Pro 10.0.19045, 4 CPU, git 2.45.2.windows.1, git-lfs 3.5.1, Node 22.20.0.
- Thư mục tạm (`TEMP`) trên ổ `C:` (SSD), ổ này có tên 8.3: `C:\Program Files` → `C:\PROGRA~1`. Repo nằm trên ổ `D:` (HDD).
  Test tự lấy đường dẫn dạng ngắn (`%~sI`) của thư mục tạm, nên chạy trên `C:`.

## Lệnh

```
cd packages/adapters/git && npx vitest run test/workspace.test.ts -t "AC-10-05" --pool=threads --maxWorkers=1
cd packages/engine-host  && npx vitest run test/git-pr-flow.test.ts -t "AC-10-05|AC-10-17" --pool=threads --maxWorkers=1
```

## Kết quả

| Test | Kết quả | Thời gian |
|---|---|---|
| `adapter-git` `workspace.test.ts` AC-10-05: repo ở đường dẫn 8.3 (TEMP dạng ngắn) + khoảng trắng + Unicode → worktree, commit, push | **đạt** (chạy thật, không skip) | 2,2 s |
| `engine-host` `git-pr-flow.test.ts` AC-10-05: project đăng ký bằng đường dẫn 8.3 + khoảng trắng + Unicode, `AIDEV_HOME` và `TEMP` dạng 8.3 → worktree, commit, check, push, PR | **đạt** (chạy thật, không skip) | 8,5 s |
| `engine-host` `git-pr-flow.test.ts` AC-10-17: repo LFS, agent thêm `art/thiết kế.psd` → commit là con trỏ, sau `git.pr` clone mới từ remote có nội dung thật | **đạt** (có `git lfs` thật) | 19,3 s |

Các test khác trong hai file bị lọc bởi `-t` (không chạy ở lượt này); chúng chạy trong CI `gates (windows-latest)`.

## Chưa kiểm

- Ổ `D:` (nơi đặt repo thật của Owner): không kiểm được trạng thái 8.3 bằng `fsutil` (cần quyền admin); `D:\Work\Projects\000.BRC-AI`
  không có tên ngắn (`000.BRC-AI` không hợp dạng 8.3 nên lẽ ra phải có), nên nhiều khả năng ổ `D:` tắt tên 8.3: project trên `D:` không gặp đường dẫn ngắn.
- Bản đóng gói (app cài NSIS) với `AIDEV_HOME` dạng 8.3: chỉ kiểm qua engine-host trong test.
