// Nút Chạy thử và khung của nó (F05 R7; T-05-32). Bản của tôi thử đúng chữ đang gõ; built-in và project thử chữ gốc (`workflow.source`).
import type { WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { toEditorIssue } from '../editor/issue-text.ts';
import type { DraftCheck } from '../editor/useDraftCheck.ts';
import type { WorkflowDraftState } from '../editor/useWorkflowDraft.ts';
import type { WorkflowText } from '../editor/yaml-text.ts';
import { stepsOfCheck, type DraftSteps } from './draft-steps.ts';
import { DRY_RUN_PANEL_ID, DryRunPanel } from './DryRunPanel.tsx';

export function DryRunButton({ open, onToggle }: { open: boolean; onToggle(open: boolean): void }) {
  const { t } = useTranslation('f05');
  return (
    <button type="button" className="sh-btn" aria-expanded={open} aria-controls={open ? DRY_RUN_PANEL_ID : undefined} onClick={() => onToggle(!open)}>
      {t('dryRun.open')}
    </button>
  );
}

export function MyDryRun({ state, check, row }: { state: WorkflowDraftState; check: DraftCheck; row: WorkflowSummary | undefined }) {
  if (state.text === null) return null;
  return <DryRunPanel of={{ id: state.id, source: 'user' }} text={state.text} draft={stepsOfCheck(check)} hash={state.disk?.hash ?? null} saved={state.disk !== null && !state.dirty} params={row?.params} editable />;
}

/** Các bước của chữ chỉ xem; có lỗi thì cũng không sửa được ở đây nên lỗi nào cũng chặn. */
function useSourceSteps(text: WorkflowText | undefined): DraftSteps {
  const { i18n } = useTranslation('f05');
  const engine = useEngine();
  const input = { yaml: text?.yaml ?? '', prompts: [...(text?.prompts ?? [])] };
  const q = useQuery({ ...engineQuery(engine, 'workflow.validate', input), enabled: text !== undefined, staleTime: 0 });
  return {
    steps: q.data?.steps ?? null, blocking: q.data?.issues.filter((i) => i.severity === 'error').map((i) => toEditorIssue(i18n, i)) ?? [],
    error: q.isError && !q.isFetching ? q.error : null, retry: () => void q.refetch(),
  };
}

export function ReadOnlyDryRun({ w, projectId }: { w: WorkflowSummary; projectId: string | null }) {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const of = { id: w.id, source: w.source, ...(projectId === null ? {} : { projectId }) };
  const q = useQuery({ ...engineQuery(engine, 'workflow.source', of), staleTime: 0 });
  const draft = useSourceSteps(q.data);
  if (q.data) return <DryRunPanel of={of} text={q.data} draft={draft} hash={q.data.hash} saved params={w.params} editable={false} />;
  return (
    <section id={DRY_RUN_PANEL_ID} className="sh-card wf-dry" aria-label={t('dryRun.title')}>
      {q.isError && !q.isFetching ? (
        <p className="sh-error-line" role="alert">
          {t('mine.loadFailed', { code: toApiError(q.error).code })}{' '}
          <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
            {t('list.retry')}
          </button>
        </p>
      ) : (
        <p role="status">{t('common:status.loading')}</p>
      )}
    </section>
  );
}
