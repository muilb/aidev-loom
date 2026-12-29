// Thẻ "Cần bạn" của quyết định lên người (F09 R11, F14 R7, T-09-16): một nút mỗi phương án, bấm là gửi
// `input.submit({approvalId, values: { choice }})`. Xác suất Jev chỉ là gợi ý bên cạnh nút: không chọn sẵn, không đổi thứ
// tự, không nút nào tự nhận focus. Shadow / không có Jev (`probability: null`) → không thanh, không số (F14 R22).
// Câu hỏi và nhãn do tác giả workflow (có thể là repo) viết → hiện như văn bản, ký tự vô hình hiện thành ⟨U+XXXX⟩.
import { DECISION_INPUT_FIELD } from '@aidev/contracts';
import { useId, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleName } from '../../screens/sessions/common/visibleText.ts';
import { ProbabilityBar } from '../ProbabilityBar.tsx';
import type { ApprovalCardInfo } from './ApprovalCard.tsx';
import { waitingMinutes, type DecisionPayload } from './model.ts';
import { useSubmitInput } from './useSubmitInput.ts';
import './approval.css';

export interface DecisionCardProps {
  approval: ApprovalCardInfo;
  payload: DecisionPayload;
  /** Nhãn đã chọn (R8): thẻ chỉ đọc, không nút. */
  submitted?: string | undefined;
  onSubmitted?: ((label: string) => void) | undefined;
  /** Mốc "bây giờ" (ms) để tính số phút chờ; mặc định `Date.now()`. */
  now?: number | undefined;
}

function Probability({ id, p }: { id: string; p: number }) {
  const { t } = useTranslation('f09');
  return (
    <span id={id} className="ap-prob">
      <ProbabilityBar p={p} className="ap-prob-bar" />
      {t('decision.probability', { p: p.toFixed(2) })}
    </span>
  );
}

function Options({ approvalId, payload, onSubmitted }: { approvalId: string; payload: DecisionPayload; onSubmitted: DecisionCardProps['onSubmitted'] }) {
  const { t } = useTranslation('f09');
  const id = useId();
  const { state, submit } = useSubmitInput(approvalId, (values) => onSubmitted?.(String(values[DECISION_INPUT_FIELD])));
  const locked = state.status === 'sending' || state.status === 'done' || state.status === 'conflict';
  const choose = (label: string) => (e: MouseEvent) => {
    // Cú bấm thứ hai của một lần bấm đúp (`detail` > 1) có thể rơi vào thẻ vừa thay chỗ thẻ cũ → không tính.
    if (locked || e.detail > 1) return;
    submit({ [DECISION_INPUT_FIELD]: label });
  };
  return (
    <>
      <ul className="ap-options" aria-label={t('decision.pick')}>
        {payload.options.map(({ label, probability }, i) => (
          <li key={label}>
            {/* aria-disabled thay cho disabled: khoá mà không làm mất focus bàn phím. */}
            <button type="button" className="sh-btn" aria-disabled={locked} aria-describedby={probability === null ? undefined : `${id}-${i}`} onClick={choose(label)}>
              <bdi>{visibleName(label)}</bdi>
            </button>
            {probability !== null && <Probability id={`${id}-${i}`} p={probability} />}
          </li>
        ))}
      </ul>
      {payload.options.some((o) => o.probability !== null) && <p className="ap-line ap-hint">{t('decision.hint')}</p>}
      {state.status === 'done' && <p role="status">{t('decision.sent')}</p>}
      {state.status === 'conflict' && <p role="status">{t('input.conflict')}</p>}
      {state.status === 'failed' && (
        <p role="alert" className="ap-error">
          {t('input.failed', { code: state.error.code })}
        </p>
      )}
    </>
  );
}

/** `key={approval.id}`: đổi sang approval khác thì trạng thái gửi của approval cũ không mang sang. */
export function DecisionCard(props: DecisionCardProps) {
  const { approval, payload, submitted, onSubmitted, now } = props;
  const { t } = useTranslation('f09');
  const title = t('card.label', { title: visibleName(approval.title) });
  return (
    <section className="ap-card" tabIndex={submitted === undefined ? 0 : undefined} aria-label={title}>
      <header className="ap-head">
        <h3>{title}</h3>
        {submitted === undefined && <span className="ap-wait">{t('card.waiting', { count: waitingMinutes(approval.createdAt, now ?? Date.now()) })}</span>}
      </header>
      <p className="ap-question ap-question-text">{visibleCode(payload.question)}</p>
      {submitted === undefined ? <Options key={approval.id} approvalId={approval.id} payload={payload} onSubmitted={onSubmitted} /> : <p className="ap-decided">{t('decision.chosen', { label: visibleName(submitted) })}</p>}
    </section>
  );
}
