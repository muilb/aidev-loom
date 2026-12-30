// Hộp thoại Session mới — Phase 1 (F02 R1–R3, R5, R6, R8, R9, R11; T-02-03).
// Phase 1: ô yêu cầu, chọn workflow (lọc), project, Xem trước, phím (Ctrl+Enter / Enter với chat), tiêu đề mặc định,
// lịch sử `↑`, workflow mặc định theo project (AC-02-09). Phase 2: form tham số (R4, T-02-08, `params.tsx`);
// budget (R6b) và bước theo tham số trong Xem trước: T-02-10 (`budget.ts`); base và lý do chặn (R7): T-02-09 (`base.tsx`); Jev (R10): Phase 3.
// Workflow của project (plan F05 §11.5, T-05-13): gửi `expectedWorkflow` của bản đã xem; chưa tin cậy → màn tin cậy workflow ngay
// trong hộp thoại (nội dung đã nhập giữ trong `draft`); `workflow_changed` → đọc lại Xem trước, chưa cho bắt đầu tới khi có bản mới.
// Bố cục (§5, T-02-15): trái là phần nhập, phải là base, budget, Xem trước; hộp hẹp thì một cột; hàng nút cố định ở chân hộp.
// Validate bằng `validateSessionInput` của contracts — cùng hàm với engine và `aidev-cli` (AC-02-08).
import { WORKFLOW_CHANGED, defaultSessionTitle, findShortcut, validateSessionInput, type ApiError, type Params, type SessionDetail, type WorkflowPreview } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogShell } from '../../components/DialogFrame.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraftState, type Draft } from './draft.ts';
import { DIALOG_SCOPES, REQUEST_MENTION_ID, ProjectSelect, RequestField, WorkflowPicker } from './fields.tsx';
import { baseError, showsBase, useBaseDraft } from './base.tsx';
import { checkBudget, useBudgetDraft } from './budget.ts';
import { CreateError } from './CreateError.tsx';
import { useCreateSession, useNewSessionData, usePreview, useProjectState, useRefreshOnFocus, useRequestHistory } from './hooks.ts';
import { CHAT_WORKFLOW_ID, blockReason, isExplained, isChecksMissing, isTrustBlock, needsWorkflowTrust, serverBlock, type BlockReason } from './model.ts';
import type { BackgroundCreate } from './pending.ts';
import { ParamsForm, rawParams, useParamValues, validParams, visibleParamErrors } from './params.tsx';
import { agentName, PreviewPanel } from './PreviewPanel.tsx';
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
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <DialogShell title={t(trust ? 'f12:workflowTrust.title' : 'dialog.title')} className="ns-dialog" onEscapeKeyDown={keepOpenForMention}>
        {trust ? (
          <WorkflowTrustPanel target={trust} onDone={() => setTrust(null)} onBack={() => setTrust(null)} />
        ) : (
          <NewSessionForm {...rest} draft={draft} onClose={() => onOpenChange(false)} onOpenWorkflowTrust={setTrust} />
        )}
      </DialogShell>
    </Dialog.Root>
  );
}

/** Gợi ý `@` đang mở: Esc chỉ đóng danh sách (ô yêu cầu tự xử lý), không đóng hộp thoại. */
function keepOpenForMention(e: globalThis.KeyboardEvent) {
  if ((e.target as Element | null)?.getAttribute('aria-controls') === REQUEST_MENTION_ID) e.preventDefault();
}

interface ActionsProps {
  id: string;
  blocked: BlockReason | null;
  roles: string;
  isChat: boolean;
  serverError: ApiError | null;
  budgetCap: WorkflowPreview['budgetCap'] | undefined;
  declared: ReadonlySet<string>;
  onCancel(): void;
  onOpenSecurity?: (() => void) | undefined;
  onOpenTrust?: (() => void) | undefined;
  onOpenChecks?: (() => void) | undefined;
  onOpenWorkflowTrust?: (() => void) | undefined;
}

function Actions({ id, blocked, roles, isChat, serverError, budgetCap, declared, onCancel, onOpenSecurity, onOpenTrust, onOpenChecks, onOpenWorkflowTrust }: ActionsProps) {
  const { t } = useTranslation('f02');
  const explained = isExplained(blocked);
  const server = serverError ? serverBlock(serverError) : undefined;
  // Engine từ chối vì đúng lý do nút Bắt đầu đang nêu → không nói hai lần.
  const repeated = server !== undefined && (server === blocked || (isTrustBlock(server) && isTrustBlock(blocked)));
  return (
    <div className="ns-actions">
      {serverError && !repeated && <CreateError error={serverError} declared={declared} budgetCap={budgetCap} />}
      {serverError?.code === 'audit_unavailable' && onOpenSecurity && (
        <button type="button" className="sh-btn" onClick={onOpenSecurity}>{t('error.openSecurity')}</button>
      )}
      {explained && (
        <p id={id} className="ns-hint ns-blocked">
          {t(`blocked.${blocked}`, { roles })}
        </p>
      )}
      {onOpenTrust && (isTrustBlock(blocked) || isTrustBlock(server)) && (
        <button type="button" className="sh-btn" onClick={onOpenTrust}>
          {t('blocked.openTrust')}
        </button>
      )}
      {onOpenChecks && isChecksMissing(serverError) && (
        <button type="button" className="sh-btn" onClick={onOpenChecks}>{t('error.openChecks')}</button>
      )}
      {onOpenWorkflowTrust && (blocked === 'workflowUntrusted' || blocked === 'workflowUnconfirmed' || needsWorkflowTrust(serverError)) && (
        <button type="button" className="sh-btn" onClick={onOpenWorkflowTrust}>{t('blocked.openWorkflowTrust')}</button>
      )}
      <button type="button" className="sh-btn" onClick={onCancel}>
        {t('actions.cancel')}
      </button>
      {/* aria-disabled thay cho disabled: nút vẫn nhận focus và đọc được lý do (NFR-09). */}
      <button type="submit" className="sh-btn sh-btn-primary ns-start" aria-disabled={blocked !== null} aria-describedby={explained ? id : undefined} aria-keyshortcuts={isChat ? 'Enter Control+Enter' : 'Control+Enter'}>
        {t('actions.start')} <kbd>{isChat ? t('actions.startKeyChat') : t('actions.startKey')}</kbd>
      </button>
    </div>
  );
}

/** Xem trước theo tham số và base đang chọn, budget đã sửa (R6b) và lý do chặn nút Bắt đầu. */
function useStartGate(d: ReturnType<typeof useNewSessionData>, valid: boolean, params: Params | undefined, creating: boolean, draft: Draft, changed: boolean) {
  const wf = d.workflow;
  useRefreshOnFocus();
  const state = useProjectState(d.project);
  const baseProject = wf?.workspace === 'worktree' ? d.project : null;
  const choice = useBaseDraft(baseProject, draft);
  const preview = usePreview(wf, d.projectId, params, choice.applied);
  const badBase = baseError(choice, preview.isError ? toApiError(preview.error) : null);
  // Lúc đổi base, Xem trước còn giữ dữ liệu của base cũ → chưa cho bắt đầu.
  const basePending = baseProject !== null && (choice.settling || (preview.isPlaceholderData && preview.data !== undefined && !showsBase(preview.data, baseProject, choice.applied)));
  const budgetDraft = useBudgetDraft(wf?.id, draft);
  const budget = preview.data ? checkBudget(budgetDraft.draft, preview.data) : { value: undefined, errors: {} };
  const unresolved = preview.data?.agents.filter((a) => a.selected === null) ?? [];
  const blocked = blockReason({
    loading: d.loading,
    workflow: wf,
    project: state,
    workflowTrust: preview.data?.trust,
    projectId: d.projectId,
    uses: preview.data?.steps.map((s) => s.uses) ?? [],
    baseOk: badBase === undefined,
    valid,
    budgetOk: Object.keys(budget.errors).length === 0,
    // Sau `workflow_changed`: chờ Xem trước đọc xong bản mới (AC-05-18).
    previewPending: preview.isPending || basePending || (changed && preview.isFetching),
    unresolved,
    creating,
  });
  const base = baseProject && { project: baseProject, choice, error: badBase, preview: basePending ? null : (preview.data ?? null) };
  return { preview, budgetDraft, budget, unresolved, blocked, base };
}

type FormProps = Omit<NewSessionDialogProps, 'open' | 'onOpenChange' | 'draft'> & { draft: Draft; onClose(): void; onOpenWorkflowTrust(t: WorkflowTrustTarget): void };

function NewSessionForm({ projectId: projectProp, projectLocked, workflowId: workflowProp, request: requestProp, params: paramsProp, draft, background, initialError, onCreated, onOpenSecurity, onOpenTrust, onOpenChecks, onOpenWorkflowTrust, onClose }: FormProps) {
  const ids = useId();
  const d = useNewSessionData(projectProp, workflowProp, draft);
  const history = useRequestHistory();
  const [request, setRequest] = useDraftState(draft, 'request', requestProp ?? '');
  const params = useParamValues(d.workflow, draft, workflowProp !== undefined && paramsProp ? { [workflowProp]: rawParams(paramsProp) } : {});
  const [title, setTitle] = useDraftState(draft, 'title', '');
  const [attempted, setAttempted] = useState(false);
  const { t } = useTranslation('f02');
  const { create, pending, error, clearError } = useCreateSession({
    onDone: (session, a) => {
      if (a.request) history.remember(a.request);
      onCreated?.(session);
      if (!background) onClose();
    },
    background,
    initialError,
  });

  const wf = d.workflow;
  const mode = wf?.input.request ?? 'optional';
  const v = wf ? validateSessionInput(wf, { request: mode === 'none' ? null : request, params: params.values }) : null;
  const { preview, budgetDraft, budget, unresolved, blocked, base } = useStartGate(d, v?.ok === true, validParams(wf, params.values), pending, draft, error?.reason === WORKFLOW_CHANGED);
  // Lỗi "bắt buộc" chỉ hiện sau khi người dùng đã gõ hoặc bấm gửi, tránh đỏ ngay khi mở.
  const localErr = v && !v.ok ? v.fieldErrors['request'] : undefined;
  const requestError = error?.fieldErrors?.['request'] ?? (localErr && (attempted || request !== '' || localErr !== 'required') ? localErr : undefined);
  const paramErrors = visibleParamErrors(v && !v.ok ? v.fieldErrors : {}, error?.fieldErrors ?? {}, (n) => attempted || params.touched(n));
  const declared = new Set(Object.keys(wf?.params ?? {}));

  function submit() {
    setAttempted(true);
    if (blocked === null && wf && v?.ok) create({ workflow: wf, projectId: d.projectId, request: v.value.request, params: v.value.params, title, budget: budget.value, base: base?.choice.applied, expected: preview.data?.workflow });
  }
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (!e.nativeEvent.isComposing && findShortcut(e, DIALOG_SCOPES)?.id === 'newSession.start') {
      e.preventDefault();
      submit();
    }
  }

  return (
    <form noValidate onKeyDown={onKeyDown} onSubmit={(e: FormEvent) => (e.preventDefault(), submit())}>
      <div className="ns-body">
        <div className="ns-col">
          <ProjectSelect id={`${ids}-project`} value={d.projectId} projects={d.projectItems} locked={projectLocked} onChange={d.setProjectId} />
          {mode !== 'none' && (
            <RequestField id={`${ids}-request`} mode={mode} label={wf?.input.label} value={request} onChange={setRequest} isChat={wf?.id === CHAT_WORKFLOW_ID} error={requestError} history={history} projectId={d.projectId} onSubmit={submit} />
          )}
          <WorkflowPicker name={`${ids}-workflow`} workflows={d.workflows} selected={wf} missing={d.missingWorkflow} onSelect={d.setWorkflowId} pending={d.workflowsQ.isPending} errorCode={d.workflowsQ.isError ? toApiError(d.workflowsQ.error).code : undefined} projectErrorCode={d.projectWorkflowsError} />
          {wf && <ParamsForm id={`${ids}-params`} decls={wf.params} values={params.values} onChange={params.set} errors={paramErrors} />}
          <div className="ns-field">
            <label htmlFor={`${ids}-title`}>{t('title.label')}</label>
            <input id={`${ids}-title`} className="sh-input" type="text" value={title} maxLength={200} placeholder={wf ? defaultSessionTitle(wf, mode === 'none' ? null : request, v?.ok ? v.value.params : {}) : ''} onChange={(e) => setTitle(e.target.value)} />
          </div>
        </div>
        <PreviewPanel
          preview={preview.data}
          pending={preview.isPending}
          errorCode={preview.isError ? toApiError(preview.error).code : undefined}
          budget={{ id: `${ids}-budget`, draft: budgetDraft.draft, errors: budget.errors, onChange: budgetDraft.set }}
          base={base && { id: `${ids}-base`, ...base }}
        />
      </div>
      <Actions
        id={`${ids}-blocked`}
        blocked={blocked}
        roles={unresolved.map((a) => agentName(t, a)).join(', ')}
        isChat={wf?.id === CHAT_WORKFLOW_ID}
        serverError={error?.fieldErrors?.['request'] ? null : error}
        budgetCap={preview.data?.budgetCap}
        declared={declared}
        onCancel={onClose}
        onOpenSecurity={onOpenSecurity && (() => (onClose(), onOpenSecurity()))}
        onOpenTrust={onOpenTrust && d.projectId !== null ? () => (onClose(), onOpenTrust(d.projectId as string)) : undefined}
        onOpenChecks={onOpenChecks && d.projectId !== null ? () => (onClose(), onOpenChecks(d.projectId as string)) : undefined}
        onOpenWorkflowTrust={wf && (d.projectId !== null || wf.source === 'user') ? () => (clearError(), onOpenWorkflowTrust({ source: wf.source === 'user' ? 'user' : undefined, projectId: d.projectId ?? undefined, id: wf.id, base: base?.choice.applied })) : undefined}
      />
    </form>
  );
}
