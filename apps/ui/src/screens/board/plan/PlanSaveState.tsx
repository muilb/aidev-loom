// Bản nháp đã lưu chưa (F17 R37; T-17-79). Chỉ lỗi mới được đọc to: kế hoạch tự lưu sau mỗi lần sửa, đọc cả lúc lưu xong thì quá nhiều.
import { useTranslation } from 'react-i18next';
import type { PlanState } from './usePlan.ts';

/** Bấm xong thì nút biến mất, nên focus về tiêu đề màn (NFR-09). */
const thenTitle = (run: () => void) => () => {
  run();
  document.getElementById('bd-plan-title')?.focus();
};

function SaveLine({ state: { save, exists, retry } }: { state: PlanState }) {
  const { t } = useTranslation('f17');
  if (save.error && !save.saving) {
    const { code, reason } = save.error;
    return (
      <div className="bd-band" role="alert">
        <span>{reason === 'plan_sending' ? t('plan.sending') : t('plan.saveFailed', { code: reason ?? code })}</span>
        <button type="button" className="sh-btn" onClick={thenTitle(retry)}>
          {t('plan.retry')}
        </button>
      </div>
    );
  }
  if (save.invalid) return <p className="sh-error-line" role="alert">{t('plan.invalid')}</p>;
  return <p className="sh-hint">{t(save.waiting || save.saving ? 'plan.saving' : exists ? 'plan.saved' : 'plan.private')}</p>;
}

/** Còn bản chờ lấy lại thì vẫn báo cả việc lưu: người dùng có thể đã gõ tiếp trên bản của cửa sổ kia. */
export function PlanSaveState({ state }: { state: PlanState }) {
  const { t } = useTranslation('f17');
  return (
    <>
      {state.save.replaced && (
        <div className="bd-band" role="alert">
          <span>{t('plan.replaced')}</span>
          <button type="button" className="sh-btn" disabled={state.locked} onClick={thenTitle(state.restoreMine)}>
            {t('plan.useMine')}
          </button>
          <button type="button" className="sh-btn" onClick={thenTitle(state.acceptOther)}>
            {t('form.useTheirs')}
          </button>
        </div>
      )}
      <SaveLine state={state} />
    </>
  );
}
