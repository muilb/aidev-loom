// Hết lượt "Yêu cầu sửa" (F09 R2, T-09-19): lõi dừng session với lý do chung "bước thất bại", nên nói rõ vì sao và đi tiếp thế nào.
import type { SessionDetail, StepView } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/** Bước `approval` chỉ dừng với lý do `step_failed` khi hết lượt yêu cầu sửa; từ chối, quá hạn và lỗi khác có lý do riêng. */
export function changesLimitStep(session: SessionDetail, steps: readonly StepView[] | undefined): string | null {
  if (session.state !== 'failed' || session.stateReason !== 'step_failed') return null;
  const at = steps?.find((s) => s.stepId === session.currentStepId);
  return at?.uses === 'approval' && at.state === 'failed' ? at.stepId : null;
}

export function ChangesLimit({ session, steps }: { session: SessionDetail; steps: readonly StepView[] | undefined }) {
  const { t } = useTranslation('f03');
  const title = useId();
  const step = changesLimitStep(session, steps);
  if (step === null) return null;
  return (
    <section className="st-limit" aria-labelledby={title}>
      <h3 id={title}>{t('changesLimit.title', { step })}</h3>
      <p>{t('changesLimit.stopped')}</p>
      {session.resumable && (
        <>
          <p>{t('changesLimit.next', { action: t('header.resumeFrom') })}</p>
          <ul>
            <li>{t('changesLimit.approve')}</li>
            <li>{t('changesLimit.fix', { note: t('resume.note') })}</li>
          </ul>
        </>
      )}
    </section>
  );
}
