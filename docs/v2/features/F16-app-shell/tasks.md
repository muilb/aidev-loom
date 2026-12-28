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
| T-16-14 | E2E tiêu chí thoát Phase 1 + ảnh chụp 6 màn VI/JA | AC-16-10, README §1 | M2 | Làn 2 | done |
| T-16-15 | `trace-check --phase 1`: strict cho AC Phase 1 (dòng "Theo phase" ở §7 của spec, F06 ở §4) + INV áp dụng (03 §2); bật trong CI | 03 §2 | M2 | Làn 2 | done |
| T-16-17 | Banner toàn app khi khoá audit `active_key_lost` + nút "Tạo khoá mới" (hộp xác nhận nói rõ hậu quả, nhận lý do → `resetKey`); `no_safe_storage` chỉ báo lỗi; lỗi `audit_unavailable` mở Settings › Bảo mật. Dùng bridge giả khi T-16-12 chưa xong | AC-13-11 (UI), F12 R12b, AC-12-42 | T-16-05 | C1 | done |
| T-16-18 | Desktop nạp bản build `apps/ui` thay trang giữ chỗ; kiểm CSP (`style-src` đủ cho UI, không nới `script-src`); E2E mở được màn đầu | NFR-03 | T-16-02, T-16-03 | E | done |

## Phase 2 — tasks (draft, chờ Owner duyệt)

Plan: [plan.md, phần Phase 2](plan.md#phase-2--plan-draft-chờ-owner-duyệt). AC Phase 2: AC-16-03, 04, 05, 13, 14, 15
([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Bảng Phase 1 ở trên giữ nguyên; mã nối tiếp từ T-16-19 (T-16-16 và T-16-27 bỏ
trống, không dùng lại).

### 1. Bảng task

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-16-32 | `contracts` UI của F16: `UiSettingsSchema` thêm `workflows {projectId, workflow}` (F05), `memory {projectId}`, `audit {projectId}` (khuôn chung: `null` = theo project đang chọn); `SessionNode.pauseReason` (cùng giá trị với `SessionDetail.pauseReason`) để banner R20 không gọi `session.get` từng session. `session.pause({reason})` và `SessionDetail.pauseReason` thuộc T-03-05; `projectId`, `sessionTitle` và thứ tự cũ nhất trước của `approvals.pending` thuộc T-09-01 | AC-16-03 (một phần: contract), AC-16-13 (một phần: contract) | G2, T-03-05 | N-b | duet | 2 | done |
| T-16-33 | Desktop: thông báo OS cho việc chờ người (F09 R1) ở main process, nguồn là event `approval_requested` qua kết nối subscribe sẵn có: chỉ approval và input của workflow, chat không gửi (F04 R2b), theo cài đặt bật / tắt; bấm thông báo → đưa app lên trước, mở đúng session ở màn Sessions kèm đích `approval` để thẻ cuộn tới (F16 R11, dùng chung lệnh mở của T-16-22); hook E2E ghi lại thông báo thay vì gửi thật (T-04-27, T-16-28 đếm qua hook); logic thuần + unit test; chuỗi VI / JA | F16 R11, F09 R1 (thông báo OS), AC-04-06 (một phần: không thông báo cho chat) | M0, T-16-22 | U1 | duet | 2 | todo |
| T-16-34 | Thanh trạng thái mục Jev Phase 2 (thay bản tĩnh "Jev tắt" của T-16-07): `Jev tắt` / `Jev bật · N lần hôm nay` / `Jev shadow` theo `decisions.status` (T-14-11), làm mới theo topic như các mục khác; bấm → Settings › Jev, hoặc Projects › tab Agent khi project đang chọn ghi đè; hẹp cửa sổ theo quy tắc AC-16-09; chuỗi VI / JA | F16 R7 (mục Jev) | M0, T-14-11, T-12-39 | U2 | duet | 1 | todo |
| T-16-19 | Khung: project riêng của màn (`useScreenProject`, ô đổi project) cho Workflows, Memory, Audit; mặc định theo project đang chọn, đổi ở màn không đổi project đang chọn và thanh trạng thái; lưu `ui.<màn>.projectId`; không có project → trang trống có nút "Thêm project" (R5); test component với một màn giả | AC-16-03 (khung) | M0 | U1 | duet | 1 | todo |
| T-16-20 | Badge Cần bạn trên icon của thanh icon từ topic `approvals`, cập nhật ≤ 1 s (gộp như thanh trạng thái), có nhãn cho trình đọc màn hình; số 0 → không hiện badge | AC-16-04 (badge) | M0 | U1 | duet | 1 | todo |
| T-16-21 | Desktop: overlay icon taskbar cùng số Cần bạn (`setOverlayIcon`, ảnh số tạo trong main, không thêm dependency; số 0 → bỏ overlay; mô tả overlay VI / JA); móc E2E đọc số overlay đang đặt; chuỗi JA menu khay theo glossary nếu Owner chọn (câu hỏi mở 7) | AC-16-04 (overlay) | M0 | U1 | duet | 2 | todo |
| T-16-22 | `Ctrl+Shift+N` (lệnh `needsYou.openOldest`): lấy approval cũ nhất từ `approvals.pending`, mở session ở màn Sessions kèm đích `approval` để thẻ cuộn tới và nhận focus; không có việc chờ → mở màn Cần bạn; đích tạm của khung `useScreenTarget()` (không lưu `ui.*`, không vào lịch sử R9) | AC-16-04 (phím) | M0, T-09-08 | U1 | duet | 1 | todo |
| T-16-23 | Màn Cần bạn (thay trang giữ chỗ): danh sách `approvals.pending` cũ nhất trước, phân trang bằng cursor; mỗi dòng loại, session, project, thời gian chờ, hạn; bấm → mở session kèm đích approval; cập nhật theo topic `approvals`; trống → "Không có việc chờ bạn" | F16 R6 | T-16-22, M0 | U1 | duet | 1 | todo |
| T-16-24 | Thanh trạng thái: mỗi provider một mục bấm riêng (`claude ok`, `codex chưa đăng nhập`); bấm → Settings › Agent kèm đích `provider:<id>`; chế độ rút gọn < 800 px giữ nguyên (R15). Settings › Agent cuộn tới provider theo đích là việc của T-12-34 (sóng 2b) | AC-16-05 (UI) | T-16-22 | U1 | duet | 1 | todo |
| T-16-25 | Desktop: hộp Thoát 3 nút (Dừng ở ranh giới bước rồi thoát / Thoát ngay / Huỷ, R18); chọn Dừng → `session.pause({reason: 'app_quit'})` cho mọi session `running` / `queued` (`queued` → `paused` ngay, hợp đồng chung với T-03-06), hộp chờ "Đang chờ N bước kết thúc…" vẫn có Thoát ngay, push `slots` báo hết bước đang chạy → `shutdown`; logic thuần trong `lifecycle.ts` + unit test; chuỗi VI / JA; móc E2E tiến độ chờ | AC-16-13 (desktop) | M0, T-03-06 | U1 | duet | 2 | todo |
| T-16-26 | Banner R20 Phase 2: "Chạy tiếp tất cả" (`session.resume` từng session `interrupted` từ bước đang dở, qua scheduler); session `paused` do thoát app (`pauseReason = app_quit`) hiện trong cùng banner với "Tiếp tục tất cả"; lỗi của một session hiện tại dòng, không chặn session khác | AC-16-13 (UI), AC-16-14 (UI) | M0, T-06-13 | U1 | duet | 1 | todo |
| T-16-28 | E2E bản đóng gói: session có bước `approval` → badge Cần bạn tăng 1 trong ≤ 1 s, overlay cùng số (qua móc), `Ctrl+Shift+N` mở đúng thẻ của approval cũ nhất; chỉ còn session `waiting` → đóng cửa sổ chính thoát app không hỏi, mở lại session vẫn `waiting`, approval còn nguyên | AC-16-04, AC-16-15 | T-16-20, T-16-21, T-16-22, T-09-02, T-09-06, T-16-33 | Làn 2 | duet | 1 | todo |
| T-16-29 | E2E bản đóng gói trong `lifecycle.e2e.ts`: hai session `running` (`provider-fake` chậm) → Thoát › Dừng ở ranh giới bước → mỗi session `paused` sau bước hiện tại, app thoát; mở lại → banner "Tiếp tục tất cả". Session có check đang chạy (check giả chạy lâu) → Thoát ngay → app thoát ≤ 10 s, không còn tiến trình con; mở lại → `failed` reason `interrupted`, `resumable`, banner "1 session bị gián đoạn", "Chạy tiếp tất cả" chạy lại từ đầu bước đang dở | AC-16-13, AC-16-14 | T-16-25, T-16-26, T-03-06, T-03-07, T-06-13, T-08-02 | Làn 2 | duet | 1 | todo |
| T-16-30 | Test tích hợp với màn Memory thật (engine giả): chọn session của `web-shop` rồi mở Memory → hiện kho của `web-shop`; đổi project trong màn Memory → thanh trạng thái vẫn là `web-shop` | AC-16-03 | T-16-19, T-15-17 | Làn 2 | duet | 0 | todo |
| T-16-31 | Kiểm trên Windows thật với bản đóng gói: overlay taskbar cùng số Cần bạn (AC-16-04); bấm `codex chưa đăng nhập` khi máy có Codex chưa đăng nhập (AC-16-05); Thoát › Dừng ở ranh giới bước với session thật (AC-16-13); Thoát ngay khi check thật đang chạy, kiểm tiến trình con bằng công cụ của Windows (AC-16-14); chỉ session `waiting` (AC-16-15); ghi kết quả vào `docs/plans/phase2/` | AC-16-04, AC-16-05, AC-16-13, AC-16-14, AC-16-15 | T-16-24, T-16-28, T-16-29, T-04-28, T-06-31 | Làn 2 | local | 0 | todo |

### 2. Ghi chú

- Ready (03 §9) cần đóng câu hỏi mở của [plan](plan.md#10-câu-hỏi-mở-cho-owner) liên quan: T-16-21, T-16-25 (câu 1),
  T-16-23 (câu 2), T-16-26 (câu 3), T-16-25 (câu 4), T-16-24 (câu 5), T-16-21 (câu 6, 7), T-16-19 (câu 8).
- Task `U1` chạy trên engine giả ở sóng 2a; task làn 2 chạy với engine thật sau khi các phụ thuộc engine xong (M1 / M2).
- Phụ thuộc chéo ghi bằng mã task của nhóm engine (PR #148); nếu PR #148 đổi mã, sửa theo.

## Phase 3 — giao diện theo issue #447 (draft, chờ Owner duyệt)

Plan: [plan F16, phần Phase 3](../F16-app-shell/plan.md#phase-3--giao-diện-theo-issue-447-draft-chờ-owner-duyệt) (thứ tự, component dùng chung) và phần Phase 3 của [plan.md](plan.md). Mỗi task một PR dưới 400 dòng. Luồng và môi trường chưa xếp; chưa làm code cho tới khi demo Phase 2 đạt, `int/p2-2a` đã vào `main` và Owner giao.

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-16-48 | **E2.** Hỏi khi bản nháp sắp mất (F12 R25, R18): renderer đẩy số bản nháp của cửa sổ lên main (preload `window.aidev`, kênh mới ở `shared/ipc.ts`, kiểu ở `AidevBridge`); main giữ theo cửa sổ; `lifecycle.ts` hỏi "Bỏ thay đổi / Ở lại" trước hộp session khi thoát, "Huỷ" ở hộp session giữ bản nháp; đóng hẳn cửa sổ project còn bản nháp → hỏi (`work-windows.ts`); thu xuống khay, ẩn cửa sổ, tắt máy → không hỏi; gỡ project → dòng cảnh báo trong hộp gỡ có sẵn (câu hỏi mở 2 của plan). Windows thật: ghi bước thử vào mô tả PR | AC-12-43 (một phần: thoát app) | T-12-52 | — | — | 2 | todo |
| T-16-49 | **G.** Bề rộng nội dung (R31): biến `--w-two-col`, `--w-row`, `--w-steps`, `--w-number` ở `theme/base.css`, bỏ `max-width` viết cứng ở Audit, Cần bạn, Settings, Workflows, Memory; Projects 1 000 px sát danh mục; Settings hai cột bằng `@container` từ khung chính 1 200 px, cùng mép trái; chụp lại ảnh chuẩn `phase1-exit` (`vi`, `ja`); E2E ở 1 920, 1 280, 2 560 px và quanh mốc 1 200 px | AC-16-28 | T-13-25, T-03-34, T-12-53, T-16-48 | — | — | 1 | todo |
