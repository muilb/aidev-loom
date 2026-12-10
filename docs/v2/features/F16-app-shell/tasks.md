# F16 — Khung ứng dụng: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-16-01 | Chuyển spike S1 sang `apps/desktop` (main hardening, utilityProcess, đóng gói ADR-001, E2E ADR-008); CI `e2e.yml` trỏ về `apps/desktop`; xoá spike khi xong | — | — | N-c | done |
| T-16-02 | Preload bridge `window.aidev` (`call`, `subscribe`, `dialog.pickFolder`); main nối renderer ↔ engine-host, một kết nối subscribe | NFR-03 | T-16-01, T-04-07 | N-c | done |
| T-16-03 | `apps/ui` nền: Vite + React + TanStack Query + Radix + i18next, theme sáng / tối, `screens/registry.ts` 7 màn rỗng, engine giả `dev/fake-engine.ts`; `size-check` thêm bundle renderer ≤ 1 MB | NFR-10 | — | N-d | done |
| T-16-04 | `contracts/shortcuts.ts`: phím toàn cục R13 + phím theo vùng (F01 cây, F02 hộp thoại, F03/F04 ô nhập); test không trùng | AC-16-08 | T-04-01 | N-a | done |
| T-16-05 | Bố cục 4 vùng, thanh icon + tooltip VI/JA, sidebar kéo rộng / ẩn nhớ theo màn, nhớ vị trí từng màn | AC-16-01 | T-16-03 | C1 | done |
| T-16-06 | Phím tắt toàn cục, vòng focus `F6` / `Shift+F6`, lùi / tiến 50 mục | AC-16-02 | T-16-05, T-16-04 | C1 | done |
| T-16-07 | Thanh trạng thái Phase 1: Slot, Provider, Jev (tĩnh "Jev tắt"), Mức A, project đang chọn; bấm mở đúng nơi; gộp ≤ 10 lần/s | F16 R7, R8 | T-16-05 | C1 | done |
| T-16-08 | Cửa sổ hẹp: < 1 100 px sidebar lớp phủ; < 800 px thanh trạng thái rút gọn; tối thiểu 720 × 480 | AC-16-09 | T-16-05 | C1 | done |
| T-16-09 | Lưu / khôi phục bố cục `ui.*` (màn, project đang chọn, session đang mở); session đã xoá → trang trống | AC-16-07 | T-16-05, T-12-03 | C1 | done |
| T-16-10 | Desktop: đóng cửa sổ khi còn `running`/`queued` → khay + thông báo một lần; menu khay (dòng đầu + tooltip "N đang chạy · M đang chờ", R17); Thoát (hộp xác nhận: Thoát ngay / Huỷ; "Dừng ở ranh giới bước" từ Phase 2); `session-end` = Thoát ngay | AC-16-12, AC-16-16 | T-16-02, T-04-13 | E | done |
| T-16-11 | Desktop + UI: "Mở trong cửa sổ mới" cho một session (chỉ khung chính + thanh trạng thái), dùng chung kết nối subscribe | AC-16-11 | T-16-02, T-03-01 | E | done |
| T-16-12 | Desktop: keyring HMAC `audit-keys.json` bằng `safeStorage` (API async), chuyển cho engine lúc khởi động; lần đầu tạo khoá (ADR-007, spike S7); bridge `window.aidev.audit` (`state` / `rotateKey` / `resetKey`, 01 §4); kênh điều khiển main ⇄ engine dùng bộ tên `AuditKeyStatus` | INV-03 (phần MAC), AC-12-35, AC-12-36, AC-13-15 | T-16-02, T-04-06 | E | done |
| T-16-13 | Banner "N session bị gián đoạn" khi mở app (R20), đếm từ `session.tree` (`SessionNode.stateReason`, `resumable`), không gọi `session.get` từng session; Phase 1 chỉ có nút Xem (Chạy tiếp từ Phase 2 cùng F03 R1) | F16 R20 | T-04-14, T-16-05 | C1 | done |
| T-16-14 | E2E tiêu chí thoát Phase 1 + ảnh chụp 6 màn VI/JA | AC-16-10, README §1 | M2 | Làn 2 | todo |
| T-16-15 | `trace-check --phase 1`: strict cho AC Phase 1 (dòng "Theo phase" ở §7 của spec, F06 ở §4) + INV áp dụng (03 §2); bật trong CI | 03 §2 | M2 | Làn 2 | todo |
| T-16-17 | Banner toàn app khi khoá audit `active_key_lost` + nút "Tạo khoá mới" (hộp xác nhận nói rõ hậu quả, nhận lý do → `resetKey`); `no_safe_storage` chỉ báo lỗi; lỗi `audit_unavailable` mở Settings › Bảo mật. Dùng bridge giả khi T-16-12 chưa xong | AC-13-11 (UI), F12 R12b, AC-12-42 | T-16-05 | C1 | done |
| T-16-18 | Desktop nạp bản build `apps/ui` thay trang giữ chỗ; kiểm CSP (`style-src` đủ cho UI, không nới `script-src`); E2E mở được màn đầu | NFR-03 | T-16-02, T-16-03 | E | done |
