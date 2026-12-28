// Settings › Giới hạn › Budget (F12 R9): trần từng session, mặc định chat, trần cây. Lỗi tại ô khi gõ; lỗi engine trả
// theo mục (`fieldErrors['budget.<mục>']` = `budget_over_cap` / `tree_below_session`, T-12-25) hiện cạnh nút Lưu.
import type { BudgetSettings } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useUpdateSettings } from './hooks.ts';
import { BUDGET_SECTIONS, budgetFields, budgetText, checkBudgetSettings, type BudgetDraft } from './limits-model.ts';
import { NumberField } from './NumberField.tsx';

/** Câu lỗi khi lưu: từng mục engine báo, không có thì mã lỗi chung. */
function useSaveError() {
  const { t } = useTranslation('f12');
  return (cause: unknown): string => {
    const err = toApiError(cause);
    const lines = BUDGET_SECTIONS.flatMap((s) => {
      const code = err.fieldErrors?.[`budget.${s}`];
      return code === 'budget_over_cap' || code === 'tree_below_session' ? [t(`limits.budget.server.${code}`, { section: t(`limits.budget.section.${s}`) })] : [];
    });
    return lines.length > 0 ? lines.join(' ') : t('settings.saveError', { code: err.code });
  };
}

export function BudgetLimits({ budget }: { budget: BudgetSettings }) {
  const { t, i18n } = useTranslation('f12');
  const ids = useId();
  const qc = useQueryClient();
  const update = useUpdateSettings();
  const saveError = useSaveError();
  const [draft, setDraft] = useState<BudgetDraft>({});
  const { errors, caps, patch } = checkBudgetSettings(draft, budget);
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const blocked = !patch || update.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    const onSuccess = () => {
      setDraft({});
      // Xem trước của hộp thoại Session mới trả trần budget (F02 R6b) → đọc lại.
      void qc.invalidateQueries({ queryKey: ['workflow.preview'] });
    };
    update.mutate({ budget: patch }, { onSuccess });
  }
  return (
    <form className="st-group" noValidate aria-labelledby={`${ids}-title`} onSubmit={submit}>
      <h3 id={`${ids}-title`}>{t('limits.budget.title')}</h3>
      {BUDGET_SECTIONS.map((s) => (
        <fieldset key={s} className="st-group" aria-describedby={`${ids}-${s}-hint`}>
          <legend>{t(`limits.budget.section.${s}`)}</legend>
          <p id={`${ids}-${s}-hint`} className="st-hint">
            {t(`limits.budget.hint.${s}`)}
          </p>
          <div className="st-numbers">
            {budgetFields(s).map((f) => {
              const err = errors[`${s}.${f}`];
              return (
                <NumberField
                  key={f}
                  id={`${ids}-${s}-${f}`}
                  label={t(`limits.budget.field.${f}`)}
                  value={budgetText(draft, budget, s, f)}
                  hint={t('limits.budget.cap', { cap: nf.format(caps[s][f]) })}
                  error={err && t(`limits.budget.error.${err.code}`, { cap: nf.format(err.cap) })}
                  onChange={(v) => {
                    update.reset();
                    setDraft((d) => ({ ...d, [`${s}.${f}`]: v }));
                  }}
                />
              );
            })}
          </div>
        </fieldset>
      ))}
      <div className="st-actions">
        <p className={update.isError ? 'st-error' : 'st-status'} role="status" aria-live="polite">
          {update.isError ? saveError(update.error) : update.isSuccess ? t('limits.budget.saved') : ''}
        </p>
        <button type="submit" className="st-primary" disabled={blocked}>
          {t('limits.save')}
        </button>
      </div>
    </form>
  );
}
