// Ô nhập của "Thử câu hỏi" (F12 R20; T-12-40): tiêu chí có / không, phương án, các mức, ngưỡng hoặc độ tin cậy tối thiểu.
// Lỗi lấy từ `buildTest` (jev-playground-model.ts); ô chỉ hiện.
import { DECIDE_LIMITS, DECIDE_THRESHOLD_RANGE } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import type { PlaygroundDraft, PlaygroundError } from './jev-playground-model.ts';

export function useFormat() {
  const { i18n } = useTranslation();
  const locale = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  return { nf: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), pf: new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 }) };
}

export function FieldError({ id, errors, codes }: { id: string; errors: ReadonlySet<PlaygroundError>; codes: readonly PlaygroundError[] }) {
  const { t } = useTranslation('f12');
  const code = codes.find((c) => errors.has(c));
  if (code === undefined) return null;
  return (
    <span id={id} className="st-error">
      {t(`jev.test.error.${code}`, { maxOptions: DECIDE_LIMITS.maxOptions, maxLevels: DECIDE_LIMITS.maxLevels })}
    </span>
  );
}

export interface PartProps {
  draft: PlaygroundDraft;
  errors: ReadonlySet<PlaygroundError>;
  set(next: Partial<PlaygroundDraft>): void;
}

export function NoulCriteria({ draft, errors, set }: PartProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const bad = errors.has('criteria');
  return (
    <fieldset className="st-group">
      <legend>{t('jev.test.criteria.label')}</legend>
      <p className="st-hint">{t('jev.test.criteria.hint')}</p>
      {(['yes', 'no'] as const).map((k) => (
        <div key={k} className="st-number">
          <label htmlFor={`${id}-${k}`}>{t(`jev.test.criteria.${k}`)}</label>
          <input id={`${id}-${k}`} type="text" className="sh-input st-guard-wide" value={draft[k]} aria-invalid={bad} aria-describedby={bad ? `${id}-err` : undefined} onChange={(e) => set({ [k]: e.target.value })} />
        </div>
      ))}
      <FieldError id={`${id}-err`} errors={errors} codes={['criteria']} />
    </fieldset>
  );
}

export function ChoiceOptions({ draft, errors, set }: PartProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const codes = ['optionsCount', 'optionOther', 'optionLabel', 'optionDuplicate'] as const;
  const bad = codes.some((c) => errors.has(c));
  const setRow = (i: number, key: 'label' | 'description', v: string) => set({ options: draft.options.map((o, j) => (j === i ? { ...o, [key]: v } : o)) });
  return (
    <fieldset className="st-group">
      <legend>{t('jev.test.options.label')}</legend>
      <p className="st-hint">{t('jev.test.options.hint')}</p>
      <ol className="st-guards">
        {draft.options.map((o, i) => (
          <li key={i} className="st-numbers">
            <div className="st-number">
              <label htmlFor={`${id}-l${i}`}>{t('jev.test.options.name', { n: i + 1 })}</label>
              <input className="sh-input" id={`${id}-l${i}`} type="text" spellCheck={false} value={o.label} aria-invalid={bad} onChange={(e) => setRow(i, 'label', e.target.value)} />
            </div>
            <div className="st-number">
              <label htmlFor={`${id}-d${i}`}>{t('jev.test.options.description', { n: i + 1 })}</label>
              <input id={`${id}-d${i}`} type="text" className="sh-input st-guard-wide" value={o.description} onChange={(e) => setRow(i, 'description', e.target.value)} />
            </div>
            <div>
              <button type="button" className="sh-btn" disabled={draft.options.length <= DECIDE_LIMITS.minOptions} onClick={() => set({ options: draft.options.filter((_, j) => j !== i) })}>
                {t('jev.test.options.remove', { n: i + 1 })}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="st-actions">
        <button type="button" className="sh-btn" disabled={draft.options.length >= DECIDE_LIMITS.maxOptions} onClick={() => set({ options: [...draft.options, { label: '', description: '' }] })}>
          {t('jev.test.options.add')}
        </button>
      </div>
      <label className="st-option">
        <input type="checkbox" checked={draft.other} onChange={(e) => set({ other: e.target.checked })} />
        {t('jev.test.options.other')}
      </label>
      <FieldError id={`${id}-err`} errors={errors} codes={codes} />
    </fieldset>
  );
}

export function ScoreLevels({ draft, errors, set }: PartProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const bad = errors.has('levelsCount') || errors.has('levelEmpty');
  return (
    <fieldset className="st-group">
      <legend>{t('jev.test.levels.label')}</legend>
      <p className="st-hint">{t('jev.test.levels.hint')}</p>
      <ol className="st-guards" start={0}>
        {draft.levels.map((l, i) => (
          <li key={i} className="st-number">
            <label htmlFor={`${id}-${i}`}>{t('jev.test.levels.name', { n: i })}</label>
            <input id={`${id}-${i}`} type="text" className="sh-input st-guard-wide" value={l} aria-invalid={bad} onChange={(e) => set({ levels: draft.levels.map((x, j) => (j === i ? e.target.value : x)) })} />
          </li>
        ))}
      </ol>
      <div className="st-actions">
        <button type="button" className="sh-btn" disabled={draft.levels.length >= DECIDE_LIMITS.maxLevels} onClick={() => set({ levels: [...draft.levels, ''] })}>
          {t('jev.test.levels.add')}
        </button>
        <button type="button" className="sh-btn" disabled={draft.levels.length <= DECIDE_LIMITS.minLevels} onClick={() => set({ levels: draft.levels.slice(0, -1) })}>
          {t('jev.test.levels.remove')}
        </button>
      </div>
      <FieldError id={`${id}-err`} errors={errors} codes={['levelsCount', 'levelEmpty']} />
    </fieldset>
  );
}

export function RuleField({ draft, errors, set }: PartProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const score = draft.kind === 'score';
  const code: PlaygroundError = score ? 'minConfidence' : 'threshold';
  const bad = errors.has(code);
  const { nf } = useFormat();
  const range = { min: nf.format(DECIDE_THRESHOLD_RANGE.min), max: nf.format(DECIDE_THRESHOLD_RANGE.max) };
  return (
    <div className="st-number">
      <label htmlFor={id}>{t(score ? 'jev.test.minConfidence.label' : 'jev.test.threshold.label')}</label>
      <input
        className="sh-input"
        id={id}
        type="text"
        inputMode="decimal"
        value={score ? draft.minConfidence : draft.threshold}
        aria-invalid={bad}
        aria-describedby={`${id}-hint`}
        onChange={(e) => set(score ? { minConfidence: e.target.value } : { threshold: e.target.value })}
      />
      <span id={`${id}-hint`} className={bad ? 'st-error' : 'st-hint'}>
        {t(bad ? `jev.test.error.${code}` : score ? 'jev.test.minConfidence.hint' : 'jev.test.threshold.hint', range)}
      </span>
    </div>
  );
}
