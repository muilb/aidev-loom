// Settings › Giới hạn › Budget (F12 R9): trần từng session, mặc định chat, trần cây. Lỗi tại ô khi gõ; lỗi engine trả
// theo mục (`fieldErrors['budget.<mục>']` = `budget_over_cap` / `tree_below_session`, T-12-25) hiện cạnh nút Lưu.
import type { BudgetSettings } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { editField, useDraft } from '../../shell/drafts.ts';
import { useUpdateSettings } from './hooks.ts';
import { BUDGET_SECTIONS, budgetFields, budgetText, checkBudgetSettings, type BudgetDraft } from './limits-model.ts';
import { NumberField } from './NumberField.tsx';

const NO_EDITS: BudgetDraft = {};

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
  const edits = useDraft<BudgetDraft>('settings/limits/budget', NO_EDITS);
  const draft = edits.value;
  const { errors, caps, patch } = checkBudgetSettings(draft, budget);
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const blocked = !patch || update.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    const done = () => {
      edits.saved(draft);
      // Xem trước của hộp thoại Session mới trả trần budget (F02 R6b) → đọc lại.
      void qc.invalidateQueries({ queryKey: ['workflow.preview'] });
    };
    // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
    update.mutateAsync({ budget: patch }).then(done, () => undefined);
  }
  return (
    <form className="st-group" noValidate aria-labelledby={`${ids}-title`} onSubmit={submit}>
      <h3 id={`${ids}-title`}>{t('limits.budget.title')}</h3>
      {BUDGET_SECTIONS.map((s) => (
        <fieldset key={s} className="st-budget" aria-describedby={`${ids}-${s}-hint`}>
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
                    edits.set((d) => editField(d, `${s}.${f}`, v, budgetText(NO_EDITS, budget, s, f)));
                  }}
                />
              );
            })}
          </div>
        </fieldset>
      ))}
      <SaveBar
        changes={Object.keys(draft).length}
        saving={update.isPending}
        valid={!blocked}
        onUndo={() => {
          update.reset();
          edits.reset();
        }}
      >
        {update.isError ? <span className="st-error">{saveError(update.error)}</span> : update.isSuccess && <span className="st-hint">{t('limits.budget.saved')}</span>}
      </SaveBar>
    </form>
  );
}
