# F16 — Khung ứng dụng: plan Phase 1 (Owner duyệt 2026-12-09)

AC Phase 1: AC-16-01, 02, 07, 08, 09, 10, 11, 12, 16 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `apps/desktop/src/main/` | chuyển từ spike S1: hardening (01 §6.4), mở engine bằng `utilityProcess`, nối MessagePort; cửa sổ chính + cửa sổ phụ (R12); khay (R21); đóng / thoát (R17–R19); overlay badge taskbar (R6, Phase 1 luôn 0); `session-end`; giải mã keyring HMAC bằng `safeStorage` rồi chuyển cho engine (ADR-007, spike S7) |
| `apps/desktop/src/preload/` | `window.aidev = {call, subscribe, dialog.pickFolder, shell.openPath, audit.{state, rotateKey, resetKey}}` qua `contextBridge`; **một** kết nối subscribe cho mọi cửa sổ (main gộp, NFR-03) |
| `apps/desktop/build/` | electron-builder (ADR-001: chỉ `claude.exe` ở Phase 1), bản E2E bật fuse inspect (ADR-008) |
| `apps/desktop/e2e/` | chuyển `spikes/s1-electron-packaging/e2e` sang; `.github/workflows/e2e.yml` trỏ về đây |
| `contracts/shortcuts.ts` | bảng phím toàn cục R13 + phím theo vùng của F01 / F02 / F04 / F03; test trùng (R14) |
| `apps/ui/src/shell/` | 4 vùng (R1), thanh icon (R2), sidebar 200–480 px nhớ theo màn (R3, R4), thanh trạng thái (R7, R8), lịch sử lùi / tiến 50 mục (R9), phím tắt + vòng `F6`, cửa sổ hẹp (R15), banner `interrupted` (R20) |
| `apps/ui/src/screens/registry.ts` | 7 màn; Workflows (danh sách built-in), Memory, Audit là trang "có ở phase sau" |

## 2. Interface
```ts
// preload (desktop) — ngoài EngineApi, chỉ việc của main
interface AidevBridge {
  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>>;
  subscribe(topic: Topic, cb: (events: TopicEvent[]) => void): () => void;
  dialog: { pickFolder(): Promise<string | null> };   // README §8 Q7
  audit: {                                           // 01 §4, F12 R12b; main xử lý safeStorage (T-16-12)
    // AuditKeyStatus = {status: 'ok' | 'no_safe_storage' | 'active_key_lost', activeKeyId?, createdAt?, keyCount};
    // kênh điều khiển main ⇄ engine dùng cùng bộ tên status này (01 §4), không ánh xạ.
    state(): Promise<AuditKeyStatus>;                  // không chứa vật liệu khoá
    rotateKey(): Promise<AuditKeyStatus>;
    resetKey(reason: string): Promise<AuditKeyStatus>; // chỉ hợp lệ khi status = 'active_key_lost'
  };
  window: { openSession(sessionId: string): void };    // R12
}
```
Trạng thái bố cục lưu bằng `settings.update` nhóm `ui.*` (F16 §6).

## 3. Test
- Unit: bảng phím (AC-16-08), reducer lịch sử điều hướng, tính bố cục theo độ rộng (AC-16-09).
- Component (Vitest + Testing Library, engine giả): thanh icon + tooltip VI/JA (AC-16-01), phím (AC-16-02).
- E2E (bản đóng gói): khôi phục vị trí (AC-16-07), cửa sổ phụ + một kết nối (AC-16-11), khay (AC-16-12), `session-end` (AC-16-16), ảnh chụp 6 màn VI/JA (AC-16-10).

## 4. Rủi ro
- Ảnh chụp so sánh phụ thuộc font Windows của runner → chụp trên `windows-latest`, ngưỡng sai khác có cấu hình, chỉ so ảnh cùng runner.
- Đóng cửa sổ khi engine đang ghi → `recover()` lo phần không kịp ghi (R19).

## Phase 2 — plan (draft, chờ Owner duyệt)

Liên quan: [kế hoạch Phase 2](../../../plans/phase2/README.md) §4 (F16 dời từ Phase 1), §6 (luồng `U1`, sóng 2a), §10.
Phần Phase 1 ở trên giữ nguyên. Chạm `apps/desktop` (mức 2) và cần thêm `contracts` ở M0 → Owner duyệt (03 §3).

### 1. AC Phase 2

AC-16-03, 04, 05, 13, 14, 15 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Mỗi AC có phần của feature khác
(thread khác); F16 làm khung UI, desktop và E2E.

| AC | F16 làm | Phần của feature khác |
|---|---|---|
| AC-16-03 | Khung: project riêng của màn (Workflows, Memory, Audit) mặc định theo project đang chọn; đổi ở màn không đổi project đang chọn, thanh trạng thái giữ nguyên (R5) | F15: màn Memory hiện kho của project được truyền vào |
| AC-16-04 | Badge Cần bạn trên thanh icon (≤ 1 s), overlay icon taskbar cùng số (desktop), `Ctrl+Shift+N` mở thẻ approval cũ nhất; màn Cần bạn (R6) | F09: phía engine của Cần bạn (`approvals`, topic, `approvals.pending`), thẻ duyệt nhận đích cuộn tới |
| AC-16-05 | Thanh trạng thái: mỗi provider một mục bấm riêng; bấm → Settings › Agent kèm đích "provider codex" | F12: Settings › Agent cuộn tới provider theo đích; luồng F: provider Codex có trong `providers.status`. UI test được với engine giả |
| AC-16-13 | Desktop: hộp Thoát có nút "Dừng ở ranh giới bước rồi thoát", chờ, rồi thoát; UI: banner có "Tiếp tục tất cả" | F03 / luồng A: `session.pause` dừng ở ranh giới bước, session `queued` → `paused` ngay |
| AC-16-14 | UI: banner "Chạy tiếp tất cả"; E2E thoát ≤ 10 s, không còn tiến trình con | F08 / luồng C: check chạy trong cây tiến trình, huỷ cả cây; F03: resume từ bước đang dở |
| AC-16-15 | E2E: chỉ session `waiting` → đóng cửa sổ thoát không hỏi (logic R17 đã có từ Phase 1, chỉ đếm `running` / `queued`) | F09: step `approval` tạo session `waiting(approval)`, approval còn nguyên sau khi mở lại |

### 2. Module chạm tới

| Module | Việc |
|---|---|
| `apps/ui/src/shell/` | hook `useScreenProject()` + ô đổi project của màn (R5), lưu `ui.<màn>.projectId`; badge Cần bạn trên `IconBar` từ topic `approvals` (gộp như thanh trạng thái); lệnh `needsYou.openOldest` (thay mặc định Phase 1 "mở màn Cần bạn"); đích tạm khi điều hướng (`useScreenTarget()`, không lưu `ui.*`); thanh trạng thái tách mục từng provider (R7); `InterruptedBanner` thêm "Chạy tiếp tất cả" và nhóm `paused` do thoát app với "Tiếp tục tất cả" (R20) |
| `apps/ui/src/screens/needs-you/` | màn Cần bạn (R6): danh sách `approvals.pending` cũ nhất trước, bấm → mở session cuộn tới thẻ (thay trang giữ chỗ) |
| `apps/ui/src/locales/{vi,ja}/f16.json` | chuỗi mới của các phần trên |
| `apps/desktop/src/main/` | thông báo OS cho approval / input của workflow, bấm → mở đúng session và thẻ (F09 R1, R11, T-16-33); overlay icon taskbar cùng số Cần bạn (`setOverlayIcon`, số 0 → bỏ overlay; R6); hộp Thoát 3 nút và luồng "Dừng ở ranh giới bước" trong `lifecycle.ts` (logic thuần) + `shell-controls.ts` (nối Electron), chuỗi VI / JA trong `strings.ts` (R18); móc E2E mới trong `e2e-hooks.ts` (overlay, tiến độ chờ) |
| `apps/desktop/e2e/` | `lifecycle.e2e.ts`: AC-16-13, 14, 15, ổn định AC-16-12; E2E AC-16-04 |

Không chạm `kernel`, package dịch vụ hay `steps`.

### 3. Interface mới (rút gọn)

```ts
// apps/ui/src/shell (khung)
/** Project của màn: vắng phần riêng của màn = project đang chọn; đổi ở màn không gọi selectProject (R5). */
function useScreenProject(): { projectId: string | null; setProjectId(id: string | null): void; followsSelected: boolean };
/** Đích tạm khi mở màn (cuộn tới provider, thẻ approval…); phần tử có `kind` + `id` khớp chạy `run` một lần cho mỗi lần
 *  điều hướng, kể cả khi gắn muộn; không lưu `ui.*`, không vào lịch sử R9. */
function useScreenTarget(kind: ScreenTarget['kind'], id: string, run: () => void): void;
type ScreenTarget = { kind: 'provider' | 'approval'; id: string }; // session của approval là `objectId` của navigate
// ShellApi.navigate thêm tham số thứ ba `target?: ScreenTarget`.

// apps/desktop/src/main/lifecycle.ts
export type QuitChoice = 'pause_then_quit' | 'quit_now' | 'cancel';
export interface LifecycleDeps {
  // … như Phase 1, thêm:
  /** Gọi `session.pause({sessionId, reason: 'app_quit'})` cho mọi session `running` / `queued`. */
  pauseAll(): Promise<{ requested: number; failed: string[] }>;
  /** Hộp chờ "Đang chờ N bước kết thúc…" có nút Thoát ngay; trả 'quit_now' khi người dùng bấm, 'done' khi đóng bằng signal. */
  showWaiting(n: number, signal: AbortSignal): Promise<'quit_now' | 'done'>;
}
```

### 4. Dữ liệu và migration

Không có bảng hay migration của F16. Cột `sessions.pause_reason` cho `pauseReason` nằm trong migration 003 của T-06-08
(N-b, PR #148). Trạng thái bố cục mới (project riêng của màn) lưu bằng `settings.update` nhóm `ui.*`.

### 5. Contract cần ở M0

Luồng N-b làm: T-16-32 (khoá `ui.*`, `SessionNode.pauseReason`); `session.pause({reason})` và `SessionDetail.pauseReason` thuộc
T-03-05, các trường của `approvals.pending` thuộc T-09-01 (PR #148).

- `UiSettingsSchema` thêm `memory: { projectId: Id | null }`, `audit: { projectId: Id | null }` và khoá `projectId` trong
  `workflows` (khuôn chung với F05: `null` = theo project đang chọn). Khoá khác của từng màn do plan F05, F13, F15 bổ sung.
- `session.pause({sessionId, reason?: 'user' | 'app_quit'})` (02 §11 đã ghi `session.pause`; F03 R1): `running` → `paused`
  ở ranh giới bước; `queued` → `paused` ngay (F16 R18), rời hàng đợi scheduler. Bảng chuyển trạng thái 02 §1 hiện chưa có
  `queued → paused`, nên cần sửa 02 §1 (câu hỏi mở 4 của PR #147). Engine làm ở T-03-06 (PR #148), cùng một hợp đồng. `SessionNode` và
  `SessionDetail` thêm `pauseReason: 'user' | 'app_quit' | null` để banner R20 nhận ra session `paused` do thoát app mà
  không gọi `session.get` từng session. Câu hỏi mở 3.
- `ApprovalSummarySchema` thêm `projectId: Id | null` và `sessionTitle` (dòng của màn Cần bạn, R6); `approvals.pending`
  ghi rõ thứ tự cũ nhất trước (`createdAt` tăng dần) để `Ctrl+Shift+N` lấy phần tử đầu. Phối hợp với plan F09.
- Không đổi `MainControlSchema`: desktop dừng session bằng API `session.pause` qua `engine.call` như mọi lệnh khác, rồi
  gửi `shutdown` khi không còn bước nào chạy.

### 6. Số dòng dự kiến thêm vào lõi `kernel`

**0.** F16 chỉ chạm `apps/ui`, `apps/desktop`; phần engine (pause ở ranh giới bước, resume, huỷ cây tiến trình, approval)
thuộc plan F03 / luồng A, F08 / luồng C, F09 / luồng D.

### 7. Luồng và môi trường

- UI phần dời từ Phase 1: luồng `U1` (sóng 2a), viết trên engine giả (`dev/fake-engine.ts` và fake của từng màn) trước
  khi engine Phase 2 xong. Phần nối engine thật (E2E bản đóng gói với session có approval, check, pause thật) làm ở làn 2,
  sau M1 / M2, như T-16-14 của Phase 1.
- Desktop (`apps/desktop/src/main/**`, mức 2): đề xuất cũng thuộc `U1` vì bảng §6 không có luồng desktop (câu hỏi mở 1).
- Code và E2E chạy trên CI `windows-latest` là `duet`. Hành vi chỉ kiểm được thật trên Windows (overlay taskbar, khay,
  thoát app với tiến trình con thật, Codex chưa đăng nhập trên máy thật) thành task `local`, phụ thuộc task code.
- AC-16-12 (khay, `lifecycle.e2e.ts`) từng chập chờn trên CI (kế hoạch §10.3); agent local đã sửa ở PR #150 (gắn T-16-10,
  đã merge 2026-12-15), nên không thêm task. Các E2E mới của AC-16-13, 15 sửa cùng file, viết trên bản đã sửa.
- Ngoài AC Phase 2, hai việc của spec chưa có ai làm: thông báo OS cho approval (F09 R1) và bấm thông báo mở đúng thẻ
  (R11) thành T-16-33 (desktop, `U1`); mục Jev ba trạng thái trên thanh trạng thái (R7, thay bản tĩnh của T-16-07) thành
  T-16-34 (`U2`, cần `decisions.status` của T-14-11).

### 8. Chiến lược test

- Unit desktop (không import electron, như `lifecycle.ts` Phase 1): chọn `pause_then_quit` → gọi pause đủ session,
  chờ tới khi push `slots` báo `running = 0` rồi thoát; bấm Thoát ngay giữa lúc chờ → thoát ngay; pause lỗi một
  session → vẫn chờ các session khác, ghi log; không còn session thì thoát không hỏi (AC-16-15); số overlay → ảnh (cache).
- Component (Vitest + Testing Library, engine giả): `useScreenProject` với một màn giả (AC-16-03 khung); badge tăng trong
  ≤ 1 s (đồng hồ giả, AC-16-04); `Ctrl+Shift+N` gọi `approvals.pending` và điều hướng kèm đích approval; màn Cần bạn;
  bấm mục `codex chưa đăng nhập` → `navigate('settings')` kèm đích `provider:codex` (AC-16-05 UI); banner "Chạy tiếp tất
  cả" gọi `session.resume` từng session, "Tiếp tục tất cả" cho session `pauseReason = app_quit` (AC-16-13, 14 UI).
- E2E bản đóng gói (làn 2, `windows-latest`): AC-16-04, 15 (session có bước approval), AC-16-13 (hai session chạy bằng
  `provider-fake` chậm), AC-16-14 (check giả chạy lâu; kiểm danh sách tiến trình con của app sau khi thoát). Hộp thoại
  gốc không bấm được bằng Playwright → chọn nút qua móc E2E (chỉ có trong bản E2E, test `bundle-release` kiểm).
- `local`: chạy lại các AC trên bản đóng gói ở Windows thật, nhìn overlay taskbar, kiểm tiến trình con bằng công cụ của
  Windows, ghi kết quả vào `docs/plans/phase2/` (kế hoạch §10.4 mục 6).

### 9. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| AC-16-12 (khay) từng chập chờn trên CI, cùng file với E2E mới | Agent local đã sửa test ở PR #150 (gắn T-16-10, ngoài bảng Phase 2, đã merge 2026-12-15), nên không có task riêng; mã T-16-27 bỏ trống |
| Test huỷ cây tiến trình ở `adapters/process` từng đỏ trên CI (kế hoạch §10.3, đã sửa ở PR #149, merge 2026-12-15); AC-16-14 dựa vào nó | AC-16-14 E2E chỉ chạy sau khi task của F08 về huỷ cây tiến trình xanh ổn định; chạy lại trên máy Owner (T-16-31) |
| Hộp thoại gốc của Windows không cập nhật được số "Đang chờ N bước" | Hiện số lúc bắt đầu, đóng hộp bằng `AbortSignal` khi xong; Owner chọn phương án (câu hỏi mở 4) |
| U1 chạy trên engine giả trong khi engine pause / approval chưa có | Hợp đồng chốt ở M0; E2E với engine thật để ở làn 2 |
| Bước đang chạy rất lâu khi "Dừng ở ranh giới bước" | Hộp chờ luôn có Thoát ngay (R18); không thêm hạn chờ ngoài spec |
| Desktop là mức 2, chỉ Owner duyệt | Tách nhỏ: overlay, hộp thoát là hai PR riêng |
| Overlay chỉ có trên Windows, Duet chạy Linux | Logic thuần test ở Duet; E2E đọc trạng thái overlay qua móc; nhìn thật ở T-16-31 |

### 10. Câu hỏi mở cho Owner

1. **Desktop thuộc luồng nào**: bảng §6 không có thư mục `apps/desktop/**` cho luồng nào. Đề xuất giao cho `U1` (cùng
   phần UI của F16), thêm `apps/desktop/src/main/**`, `apps/desktop/e2e/**` vào thư mục được sửa của `U1`.
2. **Màn Cần bạn (danh sách R6)**: đề xuất F16 (`U1`) làm màn, F09 làm thẻ duyệt và phía engine. Cần xác nhận để plan F09
   không tạo task trùng.
3. **Nhận ra session `paused` do thoát app (R20)**: đề xuất `pauseReason` trong contract (mục 5). Phương án khác: banner gộp
   mọi session `paused`, không phân biệt nguồn (đơn giản hơn nhưng lệch câu chữ R20).
4. **Hộp "Đang chờ N bước kết thúc…"**: hộp thoại gốc không cập nhật số được. Đề xuất: hộp gốc hiện N lúc bắt đầu, tự đóng
   khi xong, vẫn có nút Thoát ngay. Phương án khác: cửa sổ nhỏ riêng cập nhật được số (thêm code và chuỗi).
5. **AC-16-05, ai sửa Settings › Agent**: F16 làm đích tạm của khung; phần `ProviderList` cuộn tới provider theo đích nằm ở
   `screens/settings` (F12, luồng `U2`, sóng 2b). Đề xuất một task nhỏ trong plan F12; phương án khác: cho `U1` sửa chỗ đó.
6. **Overlay khi số lớn**: R6 ghi "cùng số". Đề xuất vẽ đúng số tới 99, từ 100 hiện "99+" (icon overlay 16 px).
   Đã làm theo đề xuất ở T-16-21 (#386); Owner chưa chốt (2026-12-22): vẫn mở, chọn khác thì thêm task nhỏ.
7. **Chuỗi tiếng Nhật của menu khay** "対応待ち" (Phase 1, `strings.ts`) khác `docs/glossary.md` (要対応, câu hỏi 2 của
   glossary vẫn mở). Đề xuất sửa theo glossary trong T-16-21 khi chạm `strings.ts`.
   **Owner chốt 2026-12-22:** duyệt toàn bộ chuỗi tiếng Nhật ("tiếng Nhật thì duyệt luôn") → theo đề xuất, mục Cần bạn
   của menu khay là `要対応 (N)` như glossary (T-16-21); câu hỏi 2 của glossary đóng với 要対応.
8. **Màn theo project khi chưa có project** (R5 "trang trống có nút Thêm project") áp cho Workflows thì mất danh sách
   built-in của F05 (AC-05-15). Đề xuất ngoại lệ cho Workflows; xem câu hỏi mở 2 của plan F05.
