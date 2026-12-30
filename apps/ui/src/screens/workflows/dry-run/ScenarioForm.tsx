// Phần chọn của khung chạy thử (F05 R7; T-05-32): tham số, rồi từng bước. Ô nhập tham số là của hộp Session mới.
import type { ParamDecl, PreviewStep, SessionFieldError } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { initialParams, ParamsForm } from '../../../dialogs/new-session/params.tsx';
import type { KnownInputs } from './useKnownInputs.ts';
import { withEntry, type FieldErrors, type Scenario } from './model.ts';
import { StepChoice } from './StepChoice.tsx';
import '../../../dialogs/new-session/new-session.css';

/** Chưa biết kiểu: nhập chữ, engine đổi kiểu và báo nếu sai. */
const UNTYPED: ParamDecl = { type: 'string', required: true };

export interface ScenarioFormProps {
  scenario: Scenario;
  onChange(s: Scenario): void;
  steps: readonly PreviewStep[];
  known: KnownInputs;
  /** `known` là của đúng chữ đang thử, không phải của bản đã lưu trước đó. */
  exact: boolean;
  /** Tham số engine đòi mà `known` không có. */
  asked: ReadonlySet<string>;
  errors: FieldErrors;
}

function paramNote(exact: boolean, any: boolean): string | null {
  if (exact) return null;
  return any ? 'dryRun.paramsSaved' : 'dryRun.paramsUnknown';
}

function Params({ scenario, onChange, known, exact, asked, errors }: ScenarioFormProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  const decls = { ...known.params, ...Object.fromEntries([...asked].filter((n) => !Object.hasOwn(known.params, n)).map((n) => [n, UNTYPED])) };
  const values = { ...initialParams(decls), ...Object.fromEntries([...scenario.params].filter(([n]) => Object.hasOwn(decls, n))) };
  const own = [...errors].flatMap(([k, code]) => (k.startsWith('params.') ? [[k.slice('params.'.length), code as SessionFieldError] as const] : []));
  const note = paramNote(exact, Object.keys(decls).length > 0);
  return (
    <>
      <ParamsForm id={id} decls={decls} values={values} errors={Object.fromEntries(own)} onChange={(name, v) => onChange({ ...scenario, params: withEntry(scenario.params, name, v) })} />
      {note !== null && <p className="sh-hint">{t(note)}</p>}
    </>
  );
}

export function ScenarioForm(props: ScenarioFormProps) {
  const { scenario, onChange, steps, known, exact, errors } = props;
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
                choice: scenario.labels.get(s.id), labels: known.labels.get(s.id) ?? [], exact, error: errors.get(`labels.${s.id}`),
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
