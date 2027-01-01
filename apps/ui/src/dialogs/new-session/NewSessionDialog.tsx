// Hộp thoại Session mới — Phase 1 (F02 R1–R3, R5, R6, R8, R9, R11; T-02-03).
// Phase 1: ô yêu cầu, chọn workflow (lọc), project, Xem trước, phím (Ctrl+Enter / Enter với chat), tiêu đề mặc định,
// lịch sử `↑`, workflow mặc định theo project (AC-02-09). Phase 2: form tham số (R4, T-02-08, `params.tsx`);
// budget (R6b) và bước theo tham số trong Xem trước: T-02-10 (`budget.ts`); base và lý do chặn (R7): T-02-09 (`base.tsx`); Jev (R10): T-02-18 (`suggest.ts`).
// Workflow của project (plan F05 §11.5, T-05-13): gửi `expectedWorkflow` của bản đã xem; chưa tin cậy → màn tin cậy workflow ngay
// trong hộp thoại (nội dung đã nhập giữ trong `draft`); `workflow_changed` → đọc lại Xem trước, chưa cho bắt đầu tới khi có bản mới.
// Bố cục (§5, T-02-15): trái là phần nhập, phải là base, budget, Xem trước; hộp hẹp thì một cột; hàng nút cố định ở chân hộp.
// Validate bằng `validateSessionInput` của contracts — cùng hàm với engine và `aidev-cli` (AC-02-08).
import { WORKFLOW_CHANGED, defaultSessionTitle, findShortcut, validateSessionInput, type ApiError, type AttachmentRef, type Params, type SessionDetail } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Prefilled } from '../../components/attachments/index.ts';
import { DialogShell } from '../../components/DialogFrame.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraftState, useUnsentMark, type Draft } from './draft.ts';
import { DIALOG_SCOPES, REQUEST_MENTION_ID, ProjectSelect, RequestField, TitleField, WorkflowPicker } from './fields.tsx';
import { Actions } from './Actions.tsx';
import { useStartGate } from './gate.ts';
import { FromPrPanel } from './from-pr/FromPrPanel.tsx';
import { PrContent } from './from-pr/PrContent.tsx';
import { useFromPr } from './from-pr/useFromPr.ts';
import { useCreateSession, useNewSessionData, useRequestHistory } from './hooks.ts';
import { CHAT_WORKFLOW_ID } from './model.ts';
import type { BackgroundCreate } from './pending.ts';
import { ParamsForm, rawParams, useParamValues, validParams, visibleParamErrors } from './params.tsx';
import { PreviewPanel } from './PreviewPanel.tsx';
import { newSuggestMemory, useWorkflowSuggest, type SuggestMemory } from './suggest.ts';
import { SuggestNotice } from './SuggestNotice.tsx';
import { RequestAttachmentArea } from './RequestAttachmentArea.tsx';
import { WorkflowTrustPanel, type WorkflowTrustTarget } from '../../screens/workflows/trust/WorkflowTrustPanel.tsx';
import './new-session.css';

export { visibleParamErrors } from './params.tsx';

export interface NewSessionDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Project mặc định = project đang chọn ở sidebar (F02 R1); vắng → `settings.ui.selectedProjectId`. */
  projectId?: string | null;
  /** Không cho đổi project (cửa sổ project, F16 R24). */
  projectLocked?: boolean;
  /** Chọn sẵn workflow (ví dụ "Chạy workflow…"); vắng → workflow dùng lần trước trong project (R3). */
  workflowId?: string;
  /** Điền sẵn ô yêu cầu (F04 R7); người dùng vẫn sửa được trước khi bắt đầu. */
  request?: string;
  /** Điền sẵn tham số của `workflowId` ("Chạy lại", F01 R8). */
  params?: Params;
  /** Có sẵn trong ô yêu cầu, bỏ ra được: đính kèm của session chạy lại (F18 R20), hay file app soạn (F05 R12). */
  attachments?: readonly Prefilled[];
  /** File của chat để người dùng chọn, mặc định chưa chọn ("Chạy workflow từ chat", F18 R20). */
  chatFiles?: readonly AttachmentRef[];
  /** Mở sẵn với một PR đang mở (F10 R17). */
  prUrl?: string;
  /** Thẻ của PR đó (F17 R21b). */
  cardId?: string;
  /** Kho nội dung đang nhập; vắng → mỗi lần mở một kho mới. */
  draft?: Draft;
  /** Tạo nền (R8): hộp thoại đóng ngay khi bấm Bắt đầu. Vắng → đóng khi tạo xong. */
  background?: BackgroundCreate;
  /** Lỗi của lần tạo nền trước, hiện ngay khi mở. */
  initialError?: ApiError;
  /** Tạo xong (R8): nơi gọi mở session (F03) và chọn trong sidebar. */
  onCreated?(session: SessionDetail): void;
  /** Lỗi `audit_unavailable` (F12 R12b): nút mở Settings › Bảo mật; hộp thoại đóng trước khi gọi. */
  onOpenSecurity?(): void;
  /** Project cần tin cậy (lại) (R7, AC-02-13): mở màn tin cậy của project; hộp thoại đóng trước khi gọi. */
  onOpenTrust?(projectId: string): void;
  /** Repo chưa có `checks.yaml` (R7, F08 R12): mở tab Checks của project; hộp thoại đóng trước khi gọi. */
  onOpenChecks?(projectId: string): void;
}

export function NewSessionDialog({ open, onOpenChange, ...rest }: NewSessionDialogProps) {
  const { t } = useTranslation('f02');
  // Màn tin cậy workflow thay chỗ form; quay lại thì form dựng lại từ `draft` (cùng kho của NewSessionProvider).
  const [trust, setTrust] = useState<WorkflowTrustTarget | null>(null);
  const [draft] = useState<Draft>(() => rest.draft ?? new Map());
  const [suggested] = useState(newSuggestMemory);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <DialogShell title={t(trust ? 'f12:workflowTrust.title' : 'dialog.title')} className="ns-dialog" onEscapeKeyDown={keepOpenForMention}>
        {trust ? (
          <WorkflowTrustPanel target={trust} onDone={() => setTrust(null)} onBack={() => setTrust(null)} />
        ) : (
          <NewSessionForm {...rest} draft={draft} suggested={suggested} onClose={() => onOpenChange(false)} onOpenWorkflowTrust={setTrust} />
        )}
      </DialogShell>
    </Dialog.Root>
  );
}

/** Gợi ý `@` đang mở: Esc chỉ đóng danh sách (ô yêu cầu tự xử lý), không đóng hộp thoại. */
function keepOpenForMention(e: globalThis.KeyboardEvent) {
  if ((e.target as Element | null)?.getAttribute('aria-controls') === REQUEST_MENTION_ID) e.preventDefault();
}

/** Lỗi hiện tại ô. Lỗi "bắt buộc" chỉ hiện sau khi người dùng đã gõ hoặc bấm gửi, tránh đỏ ngay khi mở. */
function shownErrors(v: ReturnType<typeof validateSessionInput> | null, error: ApiError | null, form: { attempted: boolean; request: string; touched(name: string): boolean }) {
  const local = v && !v.ok ? v.fieldErrors : {};
  const own = local['request'];
  const shown = form.attempted || form.request !== '' || own !== 'required';
  return {
    requestError: error?.fieldErrors?.['request'] ?? (shown ? own : undefined),
    paramErrors: visibleParamErrors(local, error?.fieldErrors ?? {}, (n) => form.attempted || form.touched(n)),
  };
}

/** Phím Bắt đầu dùng được ở mọi ô của form (R8). */
const startShortcut = (submit: () => void) => (e: KeyboardEvent<HTMLFormElement>) => {
  if (e.nativeEvent.isComposing || findShortcut(e, DIALOG_SCOPES)?.id !== 'newSession.start') return;
  e.preventDefault();
  submit();
};

type FormProps = Omit<NewSessionDialogProps, 'open' | 'onOpenChange' | 'draft'> & { draft: Draft; suggested: SuggestMemory; onClose(): void; onOpenWorkflowTrust(t: WorkflowTrustTarget): void };

function NewSessionForm({ projectId: projectProp, projectLocked, workflowId: workflowProp, request: requestProp, params: paramsProp, attachments: copied = [], chatFiles = [], prUrl, cardId, draft, suggested, background, initialError, onCreated, onOpenSecurity, onOpenTrust, onOpenChecks, onOpenWorkflowTrust, onClose }: FormProps) {
  const ids = useId();
  const history = useRequestHistory();
  const [request, setRequest] = useDraftState(draft, 'request', requestProp ?? '');
  const data = useNewSessionData(projectProp, workflowProp, draft);
  const pr = useFromPr({ data, draft, request, setRequest, prUrl, workflowId: workflowProp, cardId: data.projectId === projectProp ? cardId : undefined });
  const d = pr.data;
  const params = useParamValues(d.workflow, draft, workflowProp !== undefined && paramsProp ? { [workflowProp]: rawParams(paramsProp) } : {});
  const [title, setTitle] = useDraftState(draft, 'title', '');
  const [attempted, setAttempted] = useState(false);
  const { create, pending, error, clearError } = useCreateSession({
    onDone: (session, a) => {
      if (a.request) history.remember(a.request);
      onCreated?.(session);
      if (!background) onClose();
    },
    background, initialError,
  });

  const wf = d.workflow;
  const mode = wf?.input.request ?? 'optional';
  const v = wf ? validateSessionInput(wf, { request: mode === 'none' ? null : request, params: params.values }) : null;
  const isChat = wf?.id === CHAT_WORKFLOW_ID;
  const { preview, budgetDraft, budget, blocked, blockedText, base, attachments } = useStartGate({
    data: d, draft, valid: v?.ok === true, params: validParams(wf, params.values), creating: pending, changed: error?.reason === WORKFLOW_CHANGED, pr,
    request: { accepts: wf !== undefined && mode !== 'none', isChat, copied },
  });
  const suggest = useWorkflowSuggest({ memory: suggested, data: d, pr, mode, request, prefilled: requestProp ?? '', preview: preview.data, creating: pending });
  useUnsentMark(draft, { request: requestProp ?? '', files: copied });
  const dropCard = pr.dropCard(error?.reason);
  const { requestError, paramErrors } = shownErrors(v, error, { attempted, request, touched: params.touched });

  function submit() {
    setAttempted(true);
    if (blocked === null && wf && v?.ok) create({ workflow: wf, projectId: d.projectId, request: v.value.request, attachments: attachments.ids, params: v.value.params, title, budget: budget.value, base: base?.choice.applied, fromPr: pr.input, expected: preview.data?.workflow });
  }

  return (
    <form noValidate onKeyDown={startShortcut(submit)} onSubmit={(e: FormEvent) => (e.preventDefault(), submit())}>
      <div className="ns-body">
        <div className="ns-col">
          <ProjectSelect id={`${ids}-project`} value={d.projectId} projects={d.projectItems} locked={projectLocked} onChange={d.setProjectId} />
          {mode !== 'none' && (
            <RequestAttachmentArea request={attachments} chatFiles={chatFiles} tokensLeft={budget.value?.tokens ?? preview.data?.budget.tokens}>
              <RequestField id={`${ids}-request`} mode={mode} label={wf?.input.label} value={request} onChange={setRequest} isChat={isChat} error={requestError} history={history} projectId={d.projectId} onSubmit={submit} />
            </RequestAttachmentArea>
          )}
          <SuggestNotice line={suggest.line} onTurnOff={suggest.turnOff} />
          <PrContent pr={pr} />
          <WorkflowPicker name={`${ids}-workflow`} workflows={d.workflows} selected={wf} missing={d.missingWorkflow} onSelect={d.setWorkflowId} pending={d.workflowsQ.isPending} errorCode={d.workflowsQ.isError ? toApiError(d.workflowsQ.error).code : undefined} projectErrorCode={d.projectWorkflowsError} lockOf={pr.lockOf} suggested={suggest.chip} />
          {wf && <ParamsForm id={`${ids}-params`} decls={wf.params} values={params.values} onChange={params.set} errors={paramErrors} />}
          <TitleField id={`${ids}-title`} value={title} onChange={setTitle} placeholder={wf ? defaultSessionTitle(wf, mode === 'none' ? null : request, v?.ok ? v.value.params : {}) : ''} />
        </div>
        <PreviewPanel
          preview={preview.data}
          pending={preview.isPending}
          imageTokens={attachments.tokens}
          error={preview.isError ? toApiError(preview.error) : undefined}
          budget={{ id: `${ids}-budget`, draft: budgetDraft.draft, errors: budget.errors, onChange: budgetDraft.set }}
          start={<FromPrPanel pr={pr} onDropCard={dropCard && (() => (clearError(), dropCard()))} />}
          base={base && { id: `${ids}-base`, ...base }}
        />
      </div>
      <Actions
        id={`${ids}-blocked`}
        blocked={blocked}
        blockedText={blockedText}
        isChat={isChat}
        serverError={error?.fieldErrors?.['request'] ? null : error}
        budgetCap={preview.data?.budgetCap}
        declared={new Set(Object.keys(wf?.params ?? {}))}
        onCancel={onClose}
        onOpenSecurity={onOpenSecurity && (() => (onClose(), onOpenSecurity()))}
        onOpenTrust={onOpenTrust && d.projectId !== null ? () => (onClose(), onOpenTrust(d.projectId as string)) : undefined}
        onOpenChecks={onOpenChecks && d.projectId !== null ? () => (onClose(), onOpenChecks(d.projectId as string)) : undefined}
        onOpenWorkflowTrust={wf && (d.projectId !== null || wf.source === 'user') ? () => (clearError(), onOpenWorkflowTrust({ source: wf.source === 'user' ? 'user' : undefined, projectId: d.projectId ?? undefined, id: wf.id, base: base?.choice.applied })) : undefined}
      />
    </form>
  );
}
