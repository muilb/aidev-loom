// Khung chạy thử (F05 R7, AC-05-05, AC-05-11; T-05-32): chọn tình huống bên trái, trình tự bước bên phải. Mọi thứ ở đây chỉ hỏi engine;
// không ghi gì. Đóng khung là bỏ kịch bản.
import type { ApiInput, WorkflowSummary } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import type { WorkflowText } from '../editor/yaml-text.ts';
import type { DraftSteps } from './draft-steps.ts';
import { blankLabels, EMPTY_SCENARIO, toScenario, type FieldErrors } from './model.ts';
import { RunResult } from './RunResult.tsx';
import { ScenarioForm } from './ScenarioForm.tsx';
import { useDryRun, type DryRunState } from './useDryRun.ts';
import { useKnownInputs } from './useKnownInputs.ts';
import './dry-run.css';

export const DRY_RUN_PANEL_ID = 'wf-dry-run';

export interface DryRunPanelProps {
  /** Workflow để hỏi tham số và nhãn của bản đã lưu. */
  of: ApiInput<'workflow.get'>;
  text: WorkflowText;
  draft: DraftSteps;
  /** Mã của bản trên đĩa; null = chưa có file. */
  hash: string | null;
  /** `text` là bản trên đĩa. */
  saved: boolean;
  params: WorkflowSummary['params'] | undefined;
  /** Người dùng sửa được chữ ở ngay màn này. */
  editable: boolean;
}

/** Vì sao workflow chưa chạy thử được. Câu của engine là dữ liệu. */
function Invalid({ draft, editable }: { draft: DraftSteps; editable: boolean }) {
  const { t } = useTranslation('f05');
  const [first] = draft.blocking;
  if (first === undefined) return null;
  return (
    <div role="status">
      <p className="sh-error-line">{t(editable ? 'dryRun.invalid' : 'dryRun.invalidFixed')}</p>
      <p className="sh-hint">
        {t('dryRun.line', { line: first.line })} {first.message} {draft.blocking.length > 1 && t('dryRun.moreIssues', { count: draft.blocking.length - 1 })}
      </p>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation('f05');
  const { code, reason, message, fieldErrors } = toApiError(error);
  if (reason === 'workflow_invalid') {
    return (
      <div role="alert">
        <p className="sh-error-line">{t('dryRun.failedInvalid')}</p>
        <p className="sh-hint">
          <bdi>{visibleCode(message)}</bdi>
        </p>
      </div>
    );
  }
  const fields = Object.keys(fieldErrors ?? {}).map((k) => visibleCode(k.slice(k.indexOf('.') + 1)));
  return (
    <p className="sh-error-line" role="alert">
      {fields.length > 0 ? t('dryRun.failedFields', { fields: fields.join(', ') }) : t('dryRun.failed', { code })}
    </p>
  );
}

function Outcome({ run, blank, blocked }: { run: DryRunState; blank: boolean; blocked: boolean }) {
  const { t } = useTranslation('f05');
  return (
    <div className="wf-dry-outcome">
      <h4>{t('dryRun.outcome')}</h4>
      <p role="status" className="sh-hint">
        {run.running ? t('dryRun.running') : run.dropped ? t('dryRun.dropped') : run.output === null && run.error === null && !blank && !blocked ? t('dryRun.empty') : null}
      </p>
      {blank && (
        <p className="sh-error-line" role="alert">
          {t('dryRun.failedBlank')}
        </p>
      )}
      {run.error !== null && <Failure error={run.error} />}
      {run.output !== null && <RunResult output={run.output} old={run.old || run.dropped} />}
    </div>
  );
}

export function DryRunPanel({ of, text, draft, hash, saved, params, editable }: DryRunPanelProps) {
  const { t } = useTranslation('f05');
  const known = useKnownInputs(of, hash, params);
  const [scenario, setScenario] = useState(EMPTY_SCENARIO);
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const input = toScenario(scenario, draft.steps ?? []);
  const blank = blankLabels(input);
  const run = useDryRun(text, input, (errors) => {
    const names = [...errors.keys()].flatMap((k) => (k.startsWith('params.') ? [k.slice('params.'.length)] : []));
    setAsked((s) => new Set([...s, ...names]));
  });
  const blocked = draft.steps === null || draft.blocking.length > 0;
  // Chỉ xem mà engine không nhận: người dùng không sửa được gì ở đây nên chỉ nói lý do.
  const hopeless = !editable && draft.blocking.length > 0;
  const start = () => {
    setTried(true);
    if (!blocked && blank.size === 0) run.start();
  };
  const reset = () => {
    setScenario(EMPTY_SCENARIO);
    setTried(false);
  };
  const errors: FieldErrors = tried ? new Map([...run.fieldErrors, ...blank]) : run.fieldErrors;

  return (
    <section id={DRY_RUN_PANEL_ID} className="sh-card wf-dry" aria-labelledby="wf-dry-title">
      <h3 id="wf-dry-title">{t('dryRun.title')}</h3>
      <p>{t('dryRun.about')}</p>
      {editable && !saved && <p className="sh-hint">{t('dryRun.unsaved')}</p>}
      <div className="sh-two-col">
        <div className="wf-dry-form">
          <Invalid draft={draft} editable={editable} />
          {draft.error !== null ? (
            <p className="sh-error-line" role="alert">
              {t('dryRun.stepsFailed', { code: toApiError(draft.error).code })}{' '}
              <button type="button" className="sh-btn" onClick={draft.retry}>
                {t('list.retry')}
              </button>
            </p>
          ) : (
            draft.steps === null && draft.blocking.length === 0 && <p role="status">{t('common:status.loading')}</p>
          )}
          {draft.steps !== null && !hopeless && (
            <>
              <ScenarioForm scenario={scenario} onChange={setScenario} steps={draft.steps} known={known} exact={saved} asked={asked} errors={errors} />
              <div className="wf-dry-actions">
                {/* `aria-disabled`: tắt hẳn thì người dùng bàn phím mất chỗ đang đứng. */}
                <button type="button" className="sh-btn sh-btn-primary" aria-disabled={blocked || run.running} onClick={start}>
                  {t('dryRun.run')}
                </button>
                <button type="button" className="sh-btn" onClick={reset}>
                  {t('dryRun.reset')}
                </button>
              </div>
            </>
          )}
        </div>
        {!hopeless && <Outcome run={run} blank={tried && blank.size > 0} blocked={blocked} />}
      </div>
    </section>
  );
}
