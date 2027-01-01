// API mở hộp thoại Session mới cho các phần khác của UI (khung: `Ctrl+N`, nút `+` ở sidebar — F02 R1;
// màn Sessions / Workflows: "Chạy workflow…" chọn sẵn workflow). Một hộp thoại cho cả cửa sổ.
//
//   <NewSessionDialogProvider onCreated={(s) => openSession(s.id)}> … </NewSessionDialogProvider>
//   const { open } = useNewSessionDialog();  open({ projectId, workflowId: 'chat', request: 'điền sẵn' });
//   "Chạy lại" (F01 R8, F03 R1): open(rerunOptions(await engine.call('session.get', { sessionId })));
import { prSourceFileName, type ApiError, type AttachmentRef, type Params, type SessionDetail } from '@aidev/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Prefilled } from '../../components/attachments/index.ts';
import type { Draft } from './draft.ts';
import { useDraftCleanup } from './useDraftCleanup.ts';
import { CHAT_WORKFLOW_ID } from './model.ts';
import { NewSessionDialog } from './NewSessionDialog.tsx';
import { PendingSessionsContext, pendingId, pendingSession, type BackgroundCreate, type PendingSession } from './pending.ts';

export interface OpenNewSessionOptions {
  /** Project mặc định; vắng → project đang chọn (`settings.ui.selectedProjectId`). `null` = không project. */
  projectId?: string | null;
  /** Chọn sẵn workflow; vắng → workflow dùng lần trước trong project (AC-02-09). */
  workflowId?: string;
  /** Điền sẵn ô yêu cầu (F04 R7: chuyển tin chat thành session). */
  request?: string;
  /** Điền sẵn form tham số của `workflowId` ("Chạy lại"); tham số workflow không còn khai báo thì bỏ. */
  params?: Params;
  /** Đính kèm có sẵn trong ô yêu cầu: chép từ session cũ ("Chạy lại", F18 R20), hay file app soạn ("Nhờ AI sửa", F05 R12). */
  attachments?: readonly Prefilled[];
  /** File của chat để chọn, mặc định chưa chọn ("Chạy workflow từ chat", F18 R20). */
  chatFiles?: readonly AttachmentRef[];
  /** Mở sẵn với một PR đang mở (F02 R7b, F10 R17). */
  prUrl?: string;
  /** Thẻ của PR đó: gửi kèm nội dung thẻ và bình luận (F17 R21b). */
  cardId?: string;
}

/**
 * "Chạy lại" (F01 R8, F03 R1): cùng project, workflow, yêu cầu, tham số, đính kèm của session đã có. Chat thì đính kèm thuộc từng tin,
 * không thuộc yêu cầu, nên chỉ đưa ra để chọn. Session bắt đầu từ PR thì mở lại màn chọn với PR đó; mở từ thẻ thì kèm mã
 * thẻ, nội dung thẻ do engine đọc lại từ trạm (F17 R21b).
 */
export function rerunOptions(s: Pick<SessionDetail, 'projectId' | 'workflow' | 'request' | 'params' | 'attachments' | 'fromPr'>): OpenNewSessionOptions {
  const { fromPr } = s;
  // Chữ của PR được đọc lại từ đầu, nên không chép file cũ (F10 R20).
  const own = s.attachments?.filter((a) => fromPr === undefined || a.name !== prSourceFileName(fromPr.number));
  const files = own && (s.workflow.id === CHAT_WORKFLOW_ID ? { chatFiles: own } : { attachments: own });
  return { projectId: s.projectId, workflowId: s.workflow.id, request: s.request ?? '', params: s.params, ...files, ...(fromPr && { prUrl: fromPr.prUrl, ...(fromPr.cardId !== undefined && { cardId: fromPr.cardId }) }) };
}

const isPrefilled = (o: OpenNewSessionOptions): boolean => o.workflowId !== undefined || o.request !== undefined || o.params !== undefined || o.chatFiles !== undefined || o.prUrl !== undefined;

export interface NewSessionDialogApi {
  open(opts?: OpenNewSessionOptions): void;
  close(): void;
  readonly isOpen: boolean;
}

const Ctx = createContext<NewSessionDialogApi | null>(null);

export interface NewSessionDialogProviderProps {
  children: ReactNode;
  /** `pendingId`: id tạm đã đưa cho `onPending`; vắng = hộp thoại chờ tới khi tạo xong. */
  onCreated?(session: SessionDetail, pendingId?: string): void;
  /** Có → tạo nền (R8): bấm Bắt đầu là đóng hộp thoại và gọi hàm này để sang màn của session đang tạo. */
  onPending?(pending: PendingSession): void;
  /** Không tạo được: rời màn của id tạm; hộp thoại tự mở lại với nội dung đã nhập và lỗi. */
  onPendingFailed?(pendingId: string): void;
  /** Lỗi `audit_unavailable` → mở Settings › Bảo mật (F12 R12b). */
  onOpenSecurity?(): void;
  /** Project cần tin cậy (lại) → mở màn tin cậy của project (F02 R7). */
  onOpenTrust?(projectId: string): void;
  /** Mở tab Checks của project (F02 R7). */
  onOpenChecks?(projectId: string): void;
  /** Cửa sổ project (F16 R24): project của session mới luôn là project này, không đổi được. */
  lockedProjectId?: string | undefined;
}

interface DialogContent {
  opts: OpenNewSessionOptions;
  draft: Draft;
  /** Lỗi của lần tạo nền trước với nội dung này. */
  error?: ApiError;
}

/**
 * Tạo nền: danh sách session đang tạo và các lần tạo lỗi chờ mở lại hộp thoại. Engine trả lời sau khi form đã gỡ, nên các hàm
 * chỉ dùng số lần mở `n`, setState dạng hàm và props mới nhất qua ref.
 */
function useBackgroundCreate(props: Pick<NewSessionDialogProviderProps, 'onPending' | 'onPendingFailed' | 'onCreated'>, close: () => void) {
  const [creating, setCreating] = useState<readonly { session: PendingSession; draft: Draft }[]>([]);
  const pending = useMemo(() => creating.map((c) => c.session), [creating]);
  const [failed, setFailed] = useState<readonly DialogContent[]>([]);
  const cb = useRef(props);
  cb.current = props;
  const settle = (id: string) => setCreating((list) => list.filter((c) => c.session.id !== id));
  /** Props của hộp thoại lần mở `n`. */
  const dialogProps = (n: number, { opts, draft }: DialogContent) => {
    if (!props.onPending) return { onCreated: (s: SessionDetail) => cb.current.onCreated?.(s) };
    const id = pendingId(n);
    const background: BackgroundCreate = {
      start(args) {
        const p = pendingSession(id, args);
        // Ghim lựa chọn đang hiện: mặc định có thể đổi trước khi hộp thoại phải mở lại.
        draft.set('project', args.projectId).set('workflow', args.workflow.id);
        setCreating((list) => [...list, { session: p, draft }]);
        cb.current.onPending?.(p);
        close();
      },
      failed(error) {
        settle(id);
        cb.current.onPendingFailed?.(id);
        setFailed((list) => [...list, { opts, draft, error }]);
      },
    };
    return { background, onCreated: (s: SessionDetail) => (settle(id), cb.current.onCreated?.(s, id)) };
  };
  return { pending, drafts: [...creating, ...failed].map((c) => c.draft), failed: failed[0], takeFailed: () => setFailed((list) => list.slice(1)), dialogProps };
}

export function NewSessionDialogProvider({ children, onCreated, onPending, onPendingFailed, onOpenSecurity, onOpenTrust, onOpenChecks, lockedProjectId }: NewSessionDialogProviderProps) {
  const [state, setState] = useState<DialogContent & { open: boolean; n: number }>(() => ({ open: false, opts: {}, n: 0, draft: new Map() }));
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
  const { pending, drafts, failed, takeFailed, dialogProps } = useBackgroundCreate({ onCreated, onPending, onPendingFailed }, close);
  // Lần tạo nền bị lỗi: mở lại đúng nội dung đó. Đang mở hộp thoại khác thì chờ nó đóng, không đè nội dung đang gõ.
  useEffect(() => {
    if (state.open || !failed) return;
    takeFailed();
    setState((s) => ({ ...failed, open: true, n: s.n + 1 }));
  });
  useDraftCleanup(() => [...(state.open ? [state.draft] : []), ...(parked.current ? [parked.current.draft] : []), ...drafts]);
  const api = useMemo(() => ({ open, close, isOpen: state.open }), [open, close, state.open]);
  return (
    <Ctx.Provider value={api}>
      <PendingSessionsContext.Provider value={pending}>{children}</PendingSessionsContext.Provider>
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
        {...(state.opts.attachments === undefined ? {} : { attachments: state.opts.attachments })}
        {...(state.opts.chatFiles === undefined ? {} : { chatFiles: state.opts.chatFiles })}
        {...(state.opts.prUrl === undefined ? {} : { prUrl: state.opts.prUrl })}
        {...(state.opts.cardId === undefined ? {} : { cardId: state.opts.cardId })}
        {...dialogProps(state.n, state)}
        {...(state.error === undefined ? {} : { initialError: state.error })}
        {...(onOpenSecurity ? { onOpenSecurity: () => (park(), onOpenSecurity()) } : {})}
        {...(onOpenChecks ? { onOpenChecks: (id: string) => (park(), onOpenChecks(id)) } : {})}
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
