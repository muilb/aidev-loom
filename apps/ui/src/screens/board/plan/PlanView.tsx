// Màn Lập sprint (F17 §4.7, §5; T-17-79): thay chỗ của bảng như màn nhận việc. Soạn được cả khi mất kết nối, vì kế hoạch chỉ nằm trên máy này.
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { dayKey } from '../../../i18n/day.ts';
import { sortSprints } from '../model.ts';
import { suggestSprint } from '../sprint-model.ts';
import { toPlanSprint } from './plan-model.ts';
import { PlanEditor, type PlanViewProps } from './PlanEditor.tsx';
import { usePlan } from './usePlan.ts';
import './plan.css';

export function PlanView(props: PlanViewProps) {
  const { t } = useTranslation('f17');
  const { projectId, board, onClose } = props;
  const plan = usePlan(projectId, () => ({ sprint: toPlanSprint(suggestSprint(sortSprints(board.sprints)[0], dayKey(new Date()))), items: [] }));
  const title = useRef<HTMLHeadingElement>(null);
  // Tải xong thì tiêu đề là phần tử khác, nên đặt focus lại. Đặt ngay lúc gắn vào màn: chậm một nhịp thì giật mất focus của ô vừa bấm.
  useLayoutEffect(() => void title.current?.focus({ preventScroll: true }), [plan.ready]);
  const heading = (
    <h2 id="bd-plan-title" ref={title} tabIndex={-1}>
      {t('plan.title')}
    </h2>
  );
  if (plan.ready) return <PlanEditor {...props} state={plan} heading={heading} />;
  const error = plan.loadError && toApiError(plan.loadError);
  return (
    <section className="bd-plan-load" aria-labelledby="bd-plan-title">
      {heading}
      {error ? (
        <p className="sh-error-line" role="alert">{error.reason === 'not_implemented' ? t('refused.not_implemented') : t('plan.loadError', { code: error.reason ?? error.code })}</p>
      ) : (
        <p role="status">{t('common:status.loading')}</p>
      )}
      <button type="button" className="sh-btn" onClick={onClose}>
        {t('accept.back')}
      </button>
    </section>
  );
}
