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
