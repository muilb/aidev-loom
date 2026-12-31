// Khung chạy thử (F05 R7, AC-05-05, AC-05-11; T-05-32): chọn tình huống bên trái, trình tự bước bên phải. Mọi thứ ở đây chỉ hỏi engine;
// không ghi gì. Đóng khung là bỏ kịch bản.
import type { WorkflowSource } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import type { WorkflowText } from '../editor/yaml-text.ts';
import type { DraftSteps } from './draft-steps.ts';
import { EMPTY_SCENARIO, toScenario } from './model.ts';
import { RunResult } from './RunResult.tsx';
import { ScenarioForm } from './ScenarioForm.tsx';
import { useDryRun, type DryRunState } from './useDryRun.ts';
import './dry-run.css';

export const DRY_RUN_PANEL_ID = 'wf-dry-run';

export interface DryRunPanelProps {
  source: WorkflowSource;
  text: WorkflowText;
  draft: DraftSteps;
  /** `text` là bản trên đĩa. */
  saved: boolean;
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

function Outcome({ run, blocked }: { run: DryRunState; blocked: boolean }) {
  const { t } = useTranslation('f05');
  return (
    <div className="wf-dry-outcome">
      <h4>{t('dryRun.outcome')}</h4>
      <p role="status" className="sh-hint">
        {run.running ? t('dryRun.running') : run.dropped ? t('dryRun.dropped') : run.output === null && run.error === null && !blocked ? t('dryRun.empty') : null}
      </p>
      {run.error !== null && <Failure error={run.error} />}
      {run.output !== null && <RunResult output={run.output} old={run.old || run.dropped} />}
    </div>
  );
}

export function DryRunPanel({ source, text, draft, saved, editable }: DryRunPanelProps) {
  const { t } = useTranslation('f05');
  const [scenario, setScenario] = useState(EMPTY_SCENARIO);
  const run = useDryRun(source, text, toScenario(scenario, draft.steps ?? []));
  const blocked = draft.steps === null || draft.blocking.length > 0;
  // Chỉ xem mà engine không nhận: người dùng không sửa được gì ở đây nên chỉ nói lý do.
  const hopeless = !editable && draft.blocking.length > 0;
  const start = () => {
    if (!blocked) run.start();
  };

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
              <ScenarioForm scenario={scenario} onChange={setScenario} steps={draft.steps} draft={draft} errors={run.fieldErrors} />
              <div className="wf-dry-actions">
                {/* `aria-disabled`: tắt hẳn thì người dùng bàn phím mất chỗ đang đứng. */}
                <button type="button" className="sh-btn sh-btn-primary" aria-disabled={blocked || run.running} onClick={start}>
                  {t('dryRun.run')}
                </button>
                <button type="button" className="sh-btn" onClick={() => setScenario(EMPTY_SCENARIO)}>
                  {t('dryRun.reset')}
                </button>
              </div>
            </>
          )}
        </div>
        {!hopeless && <Outcome run={run} blocked={blocked} />}
      </div>
    </section>
  );
}
