// Một dòng của kịch bản (F05 R7, AC-05-11; T-05-32): bước này trượt mấy lần, và nhãn nếu là bước `decide`.
import { WORKFLOW_EDIT_LIMITS, type PreviewStep } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

const TIMES = Array.from({ length: WORKFLOW_EDIT_LIMITS.failTimes }, (_, i) => i + 1);

function FieldError({ id, code }: { id: string; code: string | undefined }) {
  const { t } = useTranslation('f05');
  if (code === undefined) return null;
  return (
    <p id={id} className="sh-error-line">
      {t(`dryRun.error.${code}`, { defaultValue: t('dryRun.error.other', { code }) })}
    </p>
  );
}

interface LabelFieldProps {
  step: string;
  /** Vắng = để mặc định; null = chưa quyết được. */
  choice: string | null | undefined;
  /** Theo thứ tự của engine: nhãn đầu là mặc định. */
  labels: readonly string[];
  error: string | undefined;
  onChange(c: string | null | undefined): void;
}

const FIRST = 'first';
const UNSURE = 'unsure';
const valueOf = (label: string) => `label:${label}`;

/** Giá trị của ô chọn → lựa chọn. */
function choiceOf(value: string): string | null | undefined {
  if (value === FIRST) return undefined;
  return value === UNSURE ? null : value.slice(valueOf('').length);
}

function LabelField({ step, choice, labels, error, onChange }: LabelFieldProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  const [first, ...rest] = labels;
  // Nhãn đã chọn mà bản mới không còn, hay vừa thành nhãn đầu: vẫn hiện đúng lựa chọn cũ.
  const list = typeof choice === 'string' && !rest.includes(choice) ? [...rest, choice] : rest;
  const value = choice === undefined ? FIRST : choice === null ? UNSURE : valueOf(choice);
  return (
    <>
      <label className="wf-dry-field">
        <span>{t('dryRun.label')}</span>
        <select
          className="sh-input" aria-label={t('dryRun.labelOf', { step })} aria-invalid={error !== undefined} aria-describedby={error === undefined ? undefined : id}
          value={value} onChange={(e) => onChange(choiceOf(e.target.value))}
        >
          <option value={FIRST}>{first === undefined ? t('dryRun.labelFirst') : t('dryRun.labelDefault', { label: first })}</option>
          {list.map((l) => (
            <option key={l} value={valueOf(l)}>
              {l}
            </option>
          ))}
          <option value={UNSURE}>{t('dryRun.labelUnsure')}</option>
        </select>
      </label>
      <FieldError id={id} code={error} />
    </>
  );
}

export interface StepChoiceProps {
  s: PreviewStep;
  times: number;
  timesError: string | undefined;
  onTimes(n: number | undefined): void;
  label: Omit<LabelFieldProps, 'step'>;
}

export function StepChoice({ s, times, timesError, onTimes, label }: StepChoiceProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  const step = visibleName(s.id);
  return (
    <tr data-step={s.id}>
      <th scope="row">
        <bdi>{step}</bdi>{' '}
        <span className="wf-dry-uses">
          <bdi>{visibleName(s.uses)}</bdi>
        </span>{' '}
        {s.auto && <span className="wf-step-auto">{t('step.auto')}</span>}
      </th>
      <td>
        <div className="wf-dry-choice">
          <select
            className="sh-input" aria-label={t('dryRun.failOf', { step })} aria-invalid={timesError !== undefined} aria-describedby={timesError === undefined ? undefined : id}
            value={times} onChange={(e) => onTimes(Number(e.target.value) || undefined)}
          >
            <option value={0}>{t('dryRun.failNever')}</option>
            {TIMES.map((n) => (
              <option key={n} value={n}>
                {t('dryRun.failTimes', { count: n })}
              </option>
            ))}
          </select>
          <FieldError id={id} code={timesError} />
          {s.uses === 'decide' && <LabelField step={step} {...label} />}
        </div>
      </td>
    </tr>
  );
}
