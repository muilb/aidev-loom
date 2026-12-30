// Câu báo riêng của một dòng trong kế hoạch (F17 R38, R41; T-17-80): thẻ vừa đổi, thẻ mới đi được nửa chừng, thẻ chưa rõ trạm đã nhận chưa.
import { useTranslation } from 'react-i18next';
import type { PlanRowData } from './plan-model.ts';

export interface PlanRowNoteProps {
  row: PlanRowData;
  code: string;
  /** Đã có người và cỡ mới mà chưa sang "Sẵn sàng". */
  half: boolean;
  /** Mở bản mới của thẻ vừa đổi. */
  onView(): void;
}

export function PlanRowNote({ row: { state, unanswered }, code, half, onView }: PlanRowNoteProps) {
  const { t } = useTranslation('f17');
  return (
    <>
      {state.state === 'changed' && (
        <div className="bd-plan-gaps">
          <span className="sh-warn-line">{t('changed.row')}</span>
          <button type="button" className="sh-btn" aria-label={t('changed.viewOf', { card: code })} onClick={onView}>
            {t('changed.view')}
          </button>
        </div>
      )}
      {unanswered ? <p className="sh-hint">{t('send.unanswered')}</p> : half && <p className="sh-warn-line">{t('send.half')}</p>}
    </>
  );
}
