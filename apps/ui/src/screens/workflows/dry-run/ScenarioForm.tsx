// Phần chọn của khung chạy thử (F05 R7; T-05-32): tham số, rồi từng bước. Ô nhập tham số là của hộp Session mới.
import type { PreviewStep, SessionFieldError } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { initialParams, ParamsForm } from '../../../dialogs/new-session/params.tsx';
import type { DraftSteps } from './draft-steps.ts';
import { withEntry, type FieldErrors, type Scenario } from './model.ts';
import { StepChoice } from './StepChoice.tsx';
import '../../../dialogs/new-session/new-session.css';

export interface ScenarioFormProps {
  scenario: Scenario;
  onChange(s: Scenario): void;
  steps: readonly PreviewStep[];
  draft: Pick<DraftSteps, 'params' | 'labels'>;
  errors: FieldErrors;
}

function Params({ scenario, onChange, draft: { params: decls }, errors }: ScenarioFormProps) {
  const id = useId();
  const values = { ...initialParams(decls), ...Object.fromEntries([...scenario.params].filter(([n]) => Object.hasOwn(decls, n))) };
  const own = [...errors].flatMap(([k, code]) => (k.startsWith('params.') ? [[k.slice('params.'.length), code as SessionFieldError] as const] : []));
  return <ParamsForm id={id} decls={decls} values={values} errors={Object.fromEntries(own)} onChange={(name, v) => onChange({ ...scenario, params: withEntry(scenario.params, name, v) })} />;
}

export function ScenarioForm(props: ScenarioFormProps) {
  const { scenario, onChange, steps, draft, errors } = props;
  const labels = new Map(Object.entries(draft.labels));
  const { t } = useTranslation('f05');
  return (
    <>
      <Params {...props} />
      <table className="sh-table wf-dry-steps">
        <caption>{t('dryRun.steps')}</caption>
        <thead className="visually-hidden">
          <tr>
            <th scope="col">{t('dryRun.col.step')}</th>
            <th scope="col">{t('dryRun.col.choice')}</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <StepChoice
              key={s.id} s={s} times={scenario.fail.get(s.id) ?? 0} timesError={errors.get(`fail.${s.id}`)}
              onTimes={(n) => onChange({ ...scenario, fail: withEntry(scenario.fail, s.id, n) })}
              label={{
                choice: scenario.labels.get(s.id), labels: labels.get(s.id) ?? [], error: errors.get(`labels.${s.id}`),
                onChange: (c) => onChange({ ...scenario, labels: withEntry(scenario.labels, s.id, c) }),
              }}
            />
          ))}
        </tbody>
      </table>
      {steps.some((s) => s.uses === 'approval' || s.uses === 'input') && <p className="sh-hint">{t('dryRun.humanHint')}</p>}
    </>
  );
}
