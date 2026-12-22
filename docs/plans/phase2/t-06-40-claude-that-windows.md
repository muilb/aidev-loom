# T-06-40: rule deny và hook guard với Claude thật trên máy Windows của Owner

> Chạy 2026-12-22 bởi phiên điều phối local ("Ra Soat") trên máy Owner. Mã: `int/p2-2a` @ `7b949ecf`.
> Không commit transcript, log hay fixture thật; chỉ ghi kết quả.

## Máy

- Windows 10 Pro 10.0.19045, 4 CPU, Node 22.20.0, git 2.45.2.windows.1.
- Claude Code CLI 2.1.332, `@anthropic-ai/claude-agent-sdk` 0.3.337, model `haiku` (mặc định của test), đăng nhập sẵn của máy.
- Thư mục tạm (`TEMP`) trên ổ `C:`; link trong worktree là **junction** (Windows).

## Lệnh

```
cd packages/providers/provider-claude
AIDEV_REAL=1 npx vitest run test/real.test.ts --pool=threads --maxWorkers=1 --reporter=verbose
```

Chạy hai lượt song song (một lượt lọc `-t "T-06-40|AC-06-30|AC-06-29"`, một lượt đủ file).

## Kết quả

| Ca | Kết quả |
|---|---|
| Hợp đồng provider (manifest, listModels, authStatus, lượt thường + usage, abort, map lỗi, tool profile, maxTurns, toolGuard → `tool_blocked`, outputSchema) | **đạt** 14/14 |
| Tool + hook guard thật: Read được; guard chặn → `tool_blocked`, không có `tool_result` | **đạt** |
| `done.contextTokens` có mặt; resume cộng dồn usage | **đạt** |
| AC-06-30: Grep chuỗi có trong `.env`, `key.pem` trên cả worktree, chỉ lớp rule deny (không toolGuard) → kết quả không chứa nội dung | **đạt** (2 lượt) |
| T-06-40: `.env.example` đọc được nhờ luật `!`; `.ENV.LOCAL`, `KEY.PEM` (tên viết hoa) vẫn bị chặn | **đạt** (2 lượt) |
| T-06-40: rule đường dẫn tuyệt đối `//c/…` (dạng kernel sinh cho `~/.ssh`) chặn Read theo đường dẫn tuyệt đối | **đạt** (2 lượt) |
| T-06-40: junction trong worktree (`ssh-link`) trỏ vào thư mục bị chặn → Read qua link **không** lấy được nội dung | **đạt** (2 lượt): lớp rule của Claude Code khớp cả khi đọc qua junction |
| AC-06-29: `.claude/settings.json` của repo (hook, env, `permissions.allow`) không có hiệu lực | **đạt** |
| listModels thật (`supportedModels`) | **đạt** |

Tổng: lượt đủ file 21/21 đạt; lượt lọc 4/4 đạt (17 bỏ qua do lọc).

## Ghi chú

- Trên Windows, test link không dọn được thư mục tạm (`EBUSY` ở `wt`, junction còn bị process giữ lúc `cleanup`). Phiên local đã xoá tay sau
  khi chạy (gỡ junction bằng `rmdir` trước, không đi theo link). Nên sửa `cleanup` của test: gỡ junction trước rồi thử lại vài lần.
- Lượt này không tốn nhiều: mỗi ca một lượt ngắn với `haiku`.

## Chưa kiểm bằng Claude thật

- INV-13 với **guard thật của kernel** nối vào provider (Read / Grep / Glob ngoài worktree; Grep duyệt thư mục chứa mục nhạy cảm): test thật
  chỉ dùng một `toolGuard` giả luôn chặn để chứng minh đường hook → `tool_blocked`. Quyết định của guard kernel được kiểm ở
  `packages/kernel/test/guard-chain.test.ts` và `guard-paths.win.test.ts` (NTFS thật: junction, 8.3, `\\?\`, ADS), không qua SDK thật.
  Muốn đóng hẳn phần này: thêm một ca thật dùng guard của kernel (`readScope` worktree) và gọi Grep / Glob ở thư mục cha.
