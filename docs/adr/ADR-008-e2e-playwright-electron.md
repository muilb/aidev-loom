# ADR-008 — E2E: Playwright `_electron` trên biến thể đóng gói `--dir`, CI `windows-latest`
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
- 03 §5: cổng E2E là Playwright `_electron`, phải pass trên runner `windows-latest`.
- 02 §17: E2E chạy trên **bản đóng gói**, chỉ Windows.
- 01 §6.4 yêu cầu hardening Electron. ADR-001 đề xuất bật Electron fuses cho bản phát hành, trong đó có tắt `EnableNodeCliInspectArguments`.
- Spike S8 (`docs/spikes/S8-playwright-electron-ci.md`) đo trên app mẫu S1, với Electron 45.6.1, electron-builder 26.18.0, `@playwright/test` 1.65.2:
  - Playwright `_electron.launch` truyền `--inspect=0`. Khi fuse inspect tắt, launch treo tới timeout.
  - Khi fuse bật, test pass trong ≈ 2,5 s.

## Phương án

### A. E2E trên biến thể đóng gói `--dir` có fuse inspect bật (chọn)
**Ưu**
- Chạy đúng `app.asar`, `app.asar.unpacked`, binary SDK, preload và hardening của bản phát hành; chỉ khác một fuse.
- `--dir` không phải nén NSIS, nên build nhanh (≈ 35 s khi có cache).

**Nhược**
- Không phải đúng từng byte của bản phát hành. Phần khác (fuse inspect) được bù bằng smoke test riêng cho bản phát hành.

### B. E2E trên đúng bản phát hành (fuse inspect tắt), điều khiển bằng CDP (`--remote-debugging-port`) thay cho `_electron`
**Ưu**
- Đúng từng byte bản phát hành.

**Nhược**
- Mất API main-process của Playwright (`electronApp.evaluate`, đợi cửa sổ).
- Phải để ngỏ cổng debug ở bản phát hành, hoặc đọc cờ đó từ biến môi trường. Điều này trái 01 §6.4 ("không mở cổng").

### C. E2E trên `electron .` (chưa đóng gói)
**Ưu**
- Nhanh nhất, không cần build.

**Nhược**
- Không bắt được lỗi đóng gói, như đường dẫn binary SDK trong asar hay `asarUnpack`. Đây là rủi ro chính README §7 nêu ("Electron + SDK đóng gói"), và trái 02 §17.

## Quyết định
Chọn **A**.
- CI chạy `pack:dir` với `-c.electronFuses.enableNodeCliInspectArguments=true`, rồi `playwright test` với `executablePath` trỏ vào exe đóng gói.
- App ở mode `smoke`: không gọi model, không cần secret.
- Thêm smoke test cho bản phát hành (fuse đầy đủ): khởi động exe với `--exit-when-done`, đọc log JSON. Phase 1 đưa vào workflow.
- Workflow nằm ở file riêng `.github/workflows/e2e.yml`:
  - cache `ELECTRON_CACHE` / `ELECTRON_BUILDER_CACHE`;
  - upload trace/screenshot khi fail;
  - `retries: 1` trên CI;
  - không cần `playwright install`.
- Bản cài NSIS chỉ build trong job thủ công (`workflow_dispatch`).

## Hệ quả
- Cổng E2E của 03 §5 đã sẵn file nhưng **chưa chạy được trên GitHub**, vì chưa có remote.
- Mỗi PR tốn thêm một job Windows (ước tính vài phút; chưa đo trên runner).
- Mất đi: E2E không chạy đúng từng byte bản phát hành (khác một fuse), và không kiểm trình cài NSIS ở mỗi PR.
- Cần sửa 02 §17 / 03 §5 cho rõ điều này (đề xuất trong ghi chú S8).
- Phase 1 chuyển test và workflow từ `spikes/s1-electron-packaging` sang `apps/desktop`.
