# Spike S8 — Playwright điều khiển Electron đóng gói trong GitHub Actions `windows-latest`

Ngày: 2026-12-09 · Code: `spikes/s1-electron-packaging/` (`e2e/`, `playwright.config.ts`) (đã xoá sau khi chuyển sang `apps/desktop` (T-16-01); bản cuối ở commit `1f8302d`) · Workflow: `.github/workflows/e2e.yml` · ADR: `docs/adr/ADR-008-e2e-playwright-electron.md`

## Câu hỏi
01 §9 S8, 03 §5 (cổng E2E "Pass trên Windows, runner `windows-latest`"), 02 §17 (E2E chạy trên bản đóng gói):
Playwright `_electron` có điều khiển được exe đã đóng gói (electron-builder) không, mất bao lâu, CI cần gì?

## Đã làm
- Dùng app mẫu của S1 (cửa sổ trống, preload `window.aidevSpike.{ping,status}`, engine `utilityProcess`).
- `e2e/packaged.e2e.ts` (`@playwright/test` 1.65.2):
  - `_electron.launch({ executablePath: release/win-unpacked/aidev-spike-s1.exe })`;
  - kiểm tiêu đề cửa sổ;
  - gọi API preload (`ping` → `pong`);
  - renderer không có `require` / `process`;
  - chờ engine trả `done` qua MessagePort;
  - binary Claude Code và Codex trong `app.asar.unpacked` chạy `--version`;
  - `app.isPackaged === true`;
  - đóng app.
- Mode `smoke`: không gọi model, nên chạy được trên CI không có secret.
- Không cần `playwright install`, vì `_electron` không dùng browser của Playwright.
- `playwright.config.ts`:
  - `trace: retain-on-failure`, `screenshot: only-on-failure`, `workers: 1`;
  - trên CI: `retries: 1` + HTML report.
- `.github/workflows/e2e.yml` (file riêng, **không** sửa `ci.yml`):
  - `windows-latest`, pnpm, Node 22;
  - `actions/cache` cho `ELECTRON_CACHE` / `electron_config_cache` / `ELECTRON_BUILDER_CACHE`;
  - `pack:dir:e2e`, rồi `e2e`;
  - khi fail: upload `test-results/` (trace.zip, screenshot) và `playwright-report/`;
  - job `nsis` chỉ chạy khi `workflow_dispatch` với `nsis: true`.

## Số đo (máy dev Windows 10, local)
| Hạng mục | Kết quả |
|---|---|
| `pack:dir:e2e` (bundle + chép vendor + electron-builder `--dir`) | 35 s (cache Electron đã có); lần đầu 1 phút 47 s (tải Electron zip) |
| Một lần chạy test (Playwright) | 2,4 s / 2,7 s / 17,1 s (lần 3 chậm, chưa rõ nguyên nhân — nghi Defender quét hoặc máy bận do các agent khác chạy song song) |
| `launch → firstWindow` | 482 – 941 ms |
| Engine `fork → ready` (MessagePort) | 462 – 544 ms |
| `launch → engine done` (gồm 2 lần `--version`) | 962 – 1 760 ms |

## Phát hiện chính
1. **Fuse `EnableNodeCliInspectArguments` chặn Playwright.**
   - `_electron.launch` truyền `--inspect=0 --remote-debugging-port=0`, rồi nối vào main qua inspector.
   - Với bản phát hành, fuse này nên tắt (hardening). Khi tắt, `launch` treo tới timeout (90 s, đã thử).
   - Bật fuse lại cho bản E2E thì test pass.
   - Vì vậy E2E chạy trên **biến thể đóng gói cho E2E**: khác bản phát hành đúng một fuse, bật bằng `-c.electronFuses.enableNodeCliInspectArguments=true` (script `pack:dir:e2e`).
2. Hàm truyền vào `page.evaluate` chạy trong renderer: không dùng được biến hay hàm của file test (lỗi `api is not defined`). Phải truy cập trực tiếp `window.aidevSpike`.
3. Từ Electron 45, gói npm `electron` **tải binary lười**: không còn postinstall, binary được tải ở lần `require('electron')` đầu tiên.
   - Hệ quả tốt: CI không phải tải Electron vào `node_modules`.
   - electron-builder tự tải Electron zip, dùng `ELECTRON_CACHE`.
   - Playwright dùng `executablePath` nên không cần `node_modules/electron/dist`.
4. `--dir` đủ cho E2E. NSIS chỉ cần khi đo kích thước bản cài hoặc phát hành (job thủ công).

## Kết luận
- Playwright `_electron` điều khiển được bản đóng gói trên Windows, nhanh (≈ 2,5 s/test khi máy rảnh).
- Workflow CI đã viết sẵn, nhưng **chưa chạy trên GitHub vì chưa có remote**. Cổng "E2E pass trên `windows-latest`" của 03 §5 còn chờ repo GitHub.
- Đề xuất trong ADR-008: E2E chạy trên biến thể đóng gói có fuse inspect bật; thêm smoke test bản phát hành không cần Playwright (`scripts/run-packaged.ts`, kiểm log JSON).

## Việc còn mở
- Chạy `e2e.yml` lần đầu trên GitHub; đo thời gian job thật và hiệu quả cache. Đang chờ: repo GitHub.
- Phase 1: chuyển test và workflow sang `apps/desktop`; thêm step chạy `scripts/run-packaged.ts` (smoke bản phát hành, fuse inspect tắt).
- Windows Defender quét exe lớn ở lần chạy đầu, có thể làm test đầu chậm hoặc flaky trên runner. Đã đặt `retries: 1` trên CI; cần theo dõi.

## Đề xuất đổi spec
| Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|
| 02-framework-spec | §17 (tầng E2E: "chạy trên bản đóng gói") và 03 §5 (cổng E2E) | Ghi rõ: E2E chạy trên **biến thể đóng gói cho E2E**, khác bản phát hành duy nhất ở fuse `EnableNodeCliInspectArguments` (bật). Bản phát hành có thêm một smoke test không dùng Playwright (khởi động exe, đọc log JSON, kiểm engine + binary). | Fuse tắt → `_electron.launch` timeout 90 s; fuse bật → pass 2,4 s. Xem mục "Phát hiện chính" 1. |
