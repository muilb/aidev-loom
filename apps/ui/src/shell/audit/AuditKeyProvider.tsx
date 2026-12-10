// Trạng thái khoá audit + hộp "Tạo khoá mới" DÙNG CHUNG cho cả app (F12 R12b, AC-12-42; T-16-17). Khung gắn
// <AuditKeyProvider> một lần; banner toàn app (AuditKeyBanner) và Settings › Bảo mật (D) cùng gọi:
//   const reset = useAuditKeyReset();   reset.open();          // mở hộp (chỉ khi state = active_key_lost)
//   const state = useAuditKeyState();                          // AuditBridgeState | null, cập nhật sau mỗi thao tác
//   useAuditKeyRefresh()()                                     // đọc lại state() (vd. sau rotateKey của Settings)
// Không có hai hộp reset: mọi nơi mở cùng một hộp, sau khi reset mọi nơi thấy cùng trạng thái mới.
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { AuditBridgeState } from '../../engine/transport.ts';
import { ResetKeyDialog } from './ResetKeyDialog.tsx';
import { useAuditKey } from './useAuditKey.ts';

interface AuditKeyContextValue {
  state: AuditBridgeState | null;
  refresh(): void;
  openReset(): void;
}

const AuditKeyContext = createContext<AuditKeyContextValue | null>(null);

function useAuditKeyContext(hook: string): AuditKeyContextValue {
  const ctx = useContext(AuditKeyContext);
  if (!ctx) throw new Error(`${hook} outside <AuditKeyProvider>`);
  return ctx;
}

export function AuditKeyProvider({ children }: { children: ReactNode }) {
  const audit = useAuditKey();
  const [open, setOpen] = useState(false);
  const { state, refresh, reset } = audit;
  const value = useMemo<AuditKeyContextValue>(
    () => ({
      state,
      refresh,
      // Chỉ có nghĩa khi khoá đang mất; trạng thái khác → bỏ qua (bridge cũng từ chối).
      openReset: () => {
        if (state?.status === 'active_key_lost') setOpen(true);
      },
    }),
    [state, refresh],
  );
  return (
    <AuditKeyContext.Provider value={value}>
      {children}
      {open ? <ResetKeyDialog onReset={reset} onClose={() => setOpen(false)} /> : null}
    </AuditKeyContext.Provider>
  );
}

/** Mở hộp "Tạo khoá mới" dùng chung (lý do bắt buộc, ≤ 500 ký tự → `resetKey`). */
export function useAuditKeyReset(): { open(): void } {
  const { openReset } = useAuditKeyContext('useAuditKeyReset()');
  return useMemo(() => ({ open: openReset }), [openReset]);
}

/** Trạng thái khoá audit hiện tại (`null` khi chưa đọc được / không có bridge). */
export function useAuditKeyState(): AuditBridgeState | null {
  return useAuditKeyContext('useAuditKeyState()').state;
}

/** Đọc lại `window.aidev.audit.state()` (sau thao tác ngoài hộp reset, vd. `rotateKey`). */
export function useAuditKeyRefresh(): () => void {
  return useAuditKeyContext('useAuditKeyRefresh()').refresh;
}
