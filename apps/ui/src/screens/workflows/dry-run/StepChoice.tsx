// Một dòng của kịch bản (F05 R7, AC-05-11; T-05-32): bước này trượt mấy lần, và nhãn nếu là bước `decide`.
import { WORKFLOW_EDIT_LIMITS, type PreviewStep } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { LabelChoice } from './model.ts';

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
  choice: LabelChoice | undefined;
  /** Nhãn engine đã cho biết. */
  labels: readonly string[];
  /** `labels` là đủ và đúng với chữ đang thử. */
  exact: boolean;
  error: string | undefined;
  onChange(c: LabelChoice | undefined): void;
}

const FIRST = 'first';
const UNSURE = 'unsure';
const TYPED = 'typed';
const known = (label: string) => `label:${label}`;

/** Giá trị của ô chọn → lựa chọn. */
function choiceOf(value: string): LabelChoice | undefined {
  if (value === FIRST) return undefined;
  if (value === UNSURE) return { kind: 'unsure' };
  return value === TYPED ? { kind: 'typed', label: '' } : { kind: 'known', label: value.slice(known('').length) };
}

function LabelField({ step, choice, labels, exact, error, onChange }: LabelFieldProps) {
  const { t } = useTranslation('f05');
  const id = useId();
  // Nhãn đã chọn mà bản mới không còn: vẫn hiện đúng lựa chọn cũ, engine báo lỗi ở ô này.
  const list = choice?.kind === 'known' && !labels.includes(choice.label) ? [...labels, choice.label] : labels;
  const value = choice === undefined ? FIRST : choice.kind === 'known' ? known(choice.label) : choice.kind;
  const a11y = { 'aria-invalid': error !== undefined, 'aria-describedby': error === undefined ? undefined : id };
  return (
    <>
      <label className="wf-dry-field">
        <span>{t('dryRun.label')}</span>
        <select className="sh-input" aria-label={t('dryRun.labelOf', { step })} {...(choice?.kind === 'typed' ? {} : a11y)} value={value} onChange={(e) => onChange(choiceOf(e.target.value))}>
          <option value={FIRST}>{t('dryRun.labelFirst')}</option>
          {list.map((l) => (
            <option key={l} value={known(l)}>
              {l}
            </option>
          ))}
          <option value={UNSURE}>{t('dryRun.labelUnsure')}</option>
          {(!exact || labels.length === 0 || choice?.kind === 'typed') && <option value={TYPED}>{t('dryRun.labelTyped')}</option>}
        </select>
      </label>
      {choice?.kind === 'typed' && (
        <input
          className="sh-input" type="text" maxLength={200} spellCheck={false} aria-label={t('dryRun.labelTypedOf', { step })} {...a11y}
          value={choice.label} onChange={(e) => onChange({ kind: 'typed', label: e.target.value })}
        />
      )}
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
