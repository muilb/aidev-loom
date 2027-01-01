// Dữ liệu quyết định nút Bắt đầu của hộp thoại Session mới: Xem trước, base, budget, đính kèm (F02 R5–R7, F18 R11).
import type { Params } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { baseError, showsBase, useBaseDraft } from './base.tsx';
import { checkBudget, useBudgetDraft } from './budget.ts';
import type { Draft } from './draft.ts';
import { usePreview, useProjectState, useRefreshOnFocus, type useNewSessionData } from './hooks.ts';
import type { FromPr } from './from-pr/useFromPr.ts';
import { blockReason } from './model.ts';
import { agentName } from './PreviewPanel.tsx';
import type { Prefilled } from '../../components/attachments/index.ts';
import { useRequestAttachments } from './request-attachments.ts';

/** Xem trước theo tham số và base đang chọn, budget đã sửa (R6b) và lý do chặn nút Bắt đầu. */
export interface StartGateInput {
  data: ReturnType<typeof useNewSessionData>;
  draft: Draft;
  valid: boolean;
  params: Params | undefined;
  creating: boolean;
  /** Lần tạo trước bị từ chối vì workflow đã đổi. */
  changed: boolean;
  pr: FromPr;
  request: { accepts: boolean; isChat: boolean; copied: readonly Prefilled[] };
}

export function useStartGate({ data: d, draft, valid, params, creating, changed, pr, request }: StartGateInput) {
  const { t } = useTranslation('f02');
  const wf = d.workflow;
  useRefreshOnFocus();
  const state = useProjectState(d.project);
  // Từ PR thì commit và điểm so do PR quyết định: không có gì để chọn (F10 R18).
  const baseProject = !pr.on && wf?.workspace === 'worktree' ? d.project : null;
  const choice = useBaseDraft(baseProject, draft);
  const preview = usePreview(wf, d.projectId, params, choice.applied, pr.on);
  const badBase = baseError(choice, preview.isError ? toApiError(preview.error) : null);
  // Lúc đổi base, Xem trước còn giữ dữ liệu của base cũ → chưa cho bắt đầu.
  const basePending = baseProject !== null && (choice.settling || (preview.isPlaceholderData && preview.data !== undefined && !showsBase(preview.data, baseProject, choice.applied)));
  const budgetDraft = useBudgetDraft(wf?.id, draft);
  const budget = preview.data ? checkBudget(budgetDraft.draft, preview.data) : { value: undefined, errors: {} };
  const attachments = useRequestAttachments({ draft, preview: preview.data, prChars: pr.text?.text.length ?? 0, ...request });
  const unresolved = preview.data?.agents.filter((a) => a.selected === null && !a.optional) ?? [];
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
    attachments: attachments.block,
    pr: pr.block,
    // Sau `workflow_changed`: chờ Xem trước đọc xong bản mới (AC-05-18).
    previewPending: preview.isPending || preview.data?.agentsPending === true || basePending || (changed && preview.isFetching),
    unresolved,
    creating,
  });
  const base = baseProject && { project: baseProject, choice, error: badBase, preview: basePending ? null : (preview.data ?? null) };
  const blockedText = { roles: unresolved.map((a) => agentName(t, a)).join(', '), role: attachments.noImages?.role ?? '', model: attachments.noImages?.model ?? '' };
  return { preview, budgetDraft, budget, blocked, blockedText, base, attachments };
}
