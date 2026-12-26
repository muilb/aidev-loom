// API mở hộp thoại Session mới cho các phần khác của UI (khung: `Ctrl+N`, nút `+` ở sidebar — F02 R1;
// màn Sessions / Workflows: "Chạy workflow…" chọn sẵn workflow). Một hộp thoại cho cả cửa sổ.
//
//   <NewSessionDialogProvider onCreated={(s) => openSession(s.id)}> … </NewSessionDialogProvider>
//   const { open } = useNewSessionDialog();  open({ projectId, workflowId: 'chat', request: 'điền sẵn' });
//   "Chạy lại" (F01 R8, F03 R1): open(rerunOptions(await engine.call('session.get', { sessionId })));
import type { Params, SessionDetail } from '@aidev/contracts';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Draft } from './draft.ts';
import { NewSessionDialog } from './NewSessionDialog.tsx';

export interface OpenNewSessionOptions {
  /** Project mặc định; vắng → project đang chọn (`settings.ui.selectedProjectId`). `null` = không project. */
  projectId?: string | null;
  /** Chọn sẵn workflow; vắng → workflow dùng lần trước trong project (AC-02-09). */
  workflowId?: string;
  /** Điền sẵn ô yêu cầu (F04 R7: chuyển tin chat thành session). */
  request?: string;
  /** Điền sẵn form tham số của `workflowId` ("Chạy lại"); tham số workflow không còn khai báo thì bỏ. */
  params?: Params;
}

/** "Chạy lại" (F01 R8, F03 R1): cùng project, workflow, yêu cầu, tham số của session đã có. */
export function rerunOptions(s: Pick<SessionDetail, 'projectId' | 'workflow' | 'request' | 'params'>): OpenNewSessionOptions {
  return { projectId: s.projectId, workflowId: s.workflow.id, request: s.request ?? '', params: s.params };
}

const isPrefilled = (o: OpenNewSessionOptions): boolean => o.workflowId !== undefined || o.request !== undefined || o.params !== undefined;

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
  /** Cửa sổ project (F16 R24): project của session mới luôn là project này, không đổi được. */
  lockedProjectId?: string | undefined;
}

export function NewSessionDialogProvider({ children, onCreated, onOpenSecurity, onOpenTrust, lockedProjectId }: NewSessionDialogProviderProps) {
  const [state, setState] = useState<{ open: boolean; opts: OpenNewSessionOptions; n: number; draft: Draft }>(() => ({ open: false, opts: {}, n: 0, draft: new Map() }));
  // Form người dùng bỏ dở để mở màn hộp thoại chỉ tới; lần mở thường kế tiếp (không điền sẵn) dựng lại từ đây.
  const parked = useRef<{ opts: OpenNewSessionOptions; draft: Draft } | null>(null);
  const open = useCallback((asked: OpenNewSessionOptions = {}) => {
    const opts = lockedProjectId === undefined ? asked : { ...asked, projectId: lockedProjectId };
    const back = isPrefilled(opts) ? null : parked.current;
    if (back === null) {
      // Ctrl+N khi hộp thoại đang mở: không mở lại (sẽ mất nội dung đang gõ).
      setState((s) => (s.open && !isPrefilled(opts) ? s : { open: true, opts, n: s.n + 1, draft: new Map() }));
      return;
    }
    parked.current = null;
    // Mở cho project khác với lần trước (nút + của thư mục, đổi project đang chọn) → theo project đó, giữ nội dung.
    if (opts.projectId !== back.opts.projectId) back.draft.delete('project');
    setState((s) => ({ open: true, opts: { ...back.opts, ...opts }, n: s.n + 1, draft: back.draft }));
  }, [lockedProjectId]);
  const park = () => {
    parked.current = { opts: state.opts, draft: state.draft };
  };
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
        draft={state.draft}
        projectLocked={lockedProjectId !== undefined}
        {...(state.opts.projectId === undefined ? {} : { projectId: state.opts.projectId })}
        {...(state.opts.workflowId === undefined ? {} : { workflowId: state.opts.workflowId })}
        {...(state.opts.request === undefined ? {} : { request: state.opts.request })}
        {...(state.opts.params === undefined ? {} : { params: state.opts.params })}
        {...(onCreated ? { onCreated } : {})}
        {...(onOpenSecurity ? { onOpenSecurity: () => (park(), onOpenSecurity()) } : {})}
        {...(onOpenTrust ? { onOpenTrust: (id: string) => (park(), onOpenTrust(id)) } : {})}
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
