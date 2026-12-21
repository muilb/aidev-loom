// API mở hộp thoại Session mới cho các phần khác của UI (khung: `Ctrl+N`, nút `+` ở sidebar — F02 R1;
// màn Sessions / Workflows: "Chạy workflow…" chọn sẵn workflow). Một hộp thoại cho cả cửa sổ.
//
//   <NewSessionDialogProvider onCreated={(s) => openSession(s.id)}> … </NewSessionDialogProvider>
//   const { open } = useNewSessionDialog();  open({ projectId, workflowId: 'chat', request: 'điền sẵn' });
import type { SessionDetail } from '@aidev/contracts';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { NewSessionDialog } from './NewSessionDialog.tsx';

export interface OpenNewSessionOptions {
  /** Project mặc định; vắng → project đang chọn (`settings.ui.selectedProjectId`). `null` = không project. */
  projectId?: string | null;
  /** Chọn sẵn workflow; vắng → workflow dùng lần trước trong project (AC-02-09). */
  workflowId?: string;
  /** Điền sẵn ô yêu cầu (F04 R7: chuyển tin chat thành session). */
  request?: string;
}

export interface NewSessionDialogApi {
  open(opts?: OpenNewSessionOptions): void;
  close(): void;
  readonly isOpen: boolean;
}

const Ctx = createContext<NewSessionDialogApi | null>(null);

export interface NewSessionDialogProviderProps {
  children: ReactNode;
  onCreated?(session: SessionDetail): void;
  /** Lỗi `audit_unavailable` → mở Settings › Bảo mật (F12 R12b). */
  onOpenSecurity?(): void;
  /** Project cần tin cậy (lại) → mở màn tin cậy của project (F02 R7). */
  onOpenTrust?(projectId: string): void;
}

export function NewSessionDialogProvider({ children, onCreated, onOpenSecurity, onOpenTrust }: NewSessionDialogProviderProps) {
  const [state, setState] = useState<{ open: boolean; opts: OpenNewSessionOptions; n: number }>({ open: false, opts: {}, n: 0 });
  const open = useCallback((opts: OpenNewSessionOptions = {}) => setState((s) => ({ open: true, opts, n: s.n + 1 })), []);
  const close = useCallback(() => setState((s) => ({ ...s, open: false })), []);
  const api = useMemo(() => ({ open, close, isOpen: state.open }), [open, close, state.open]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <NewSessionDialog
        // Mỗi lần mở là một form mới (không giữ nội dung của lần trước).
        key={state.n}
        open={state.open}
        onOpenChange={(o) => (o ? undefined : close())}
        {...(state.opts.projectId === undefined ? {} : { projectId: state.opts.projectId })}
        {...(state.opts.workflowId === undefined ? {} : { workflowId: state.opts.workflowId })}
        {...(state.opts.request === undefined ? {} : { request: state.opts.request })}
        {...(onCreated ? { onCreated } : {})}
        {...(onOpenSecurity ? { onOpenSecurity } : {})}
        {...(onOpenTrust ? { onOpenTrust } : {})}
      />
    </Ctx.Provider>
  );
}

/** Mở / đóng hộp thoại Session mới. Gọi ngoài `NewSessionDialogProvider` là lỗi lập trình. */
export function useNewSessionDialog(): NewSessionDialogApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useNewSessionDialog() outside <NewSessionDialogProvider>');
  return api;
}
