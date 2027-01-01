// Đưa kế hoạch đi (F17 R40, R41; T-17-80): nút đưa đi, tiến độ, lý do dừng kèm nút đưa tiếp, và kết quả. Mọi thứ đọc từ `send` đã lưu, nên đóng
// màn hay mở lại app vẫn đúng. App không tự gửi tiếp.
import type { ApiError, BoardSnapshot } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardLocal } from '../card-model.ts';
import type { PlanRowData } from './plan-model.ts';
import { canResumePlan, canSendPlan } from './plan-ready.ts';
import { sentCount, spokenCount } from './plan-send-model.ts';
import { PLAN_STATE_ID } from './PlanFoot.tsx';
import { SendPlanDialog } from './SendPlanDialog.tsx';
import { SendResult } from './SendResult.tsx';
import { StoppedBand, useReconnected, useStoppedText } from './StoppedBand.tsx';
import type { PlanState } from './usePlan.ts';
import { useSendReason } from './useSendReason.ts';

export interface PlanSendProps {
  projectId: string;
  onLessons(sprintId: string): void;
  state: PlanState;
  rows: readonly PlanRowData[];
  board: BoardSnapshot;
  local: readonly CardLocal[];
  offline: boolean;
  codeOf(cardId: string): string;
}

/** Đưa tiếp thì vẫn vào sprint đã chọn; hai lý do này chỉ hết khi chọn lại. */
const NEEDS_SPRINT = ['sprint_already_open', 'sprint_cards'];

const OFFLINE_ID = 'bd-plan-send-offline';

/** Câu cho trình đọc màn hình: tiến độ đọc thưa, dừng và xong thì đọc ngay. */
function useSpoken(send: PlanState['send'], count: { done: number; total: number }, reconnected: boolean, offline: boolean) {
  const { t } = useTranslation('f17');
  const stoppedText = useStoppedText(offline);
  if (send === null) return '';
  if (send.state === 'sending') return t('send.progress', { ...count, done: spokenCount(count) });
  return send.state === 'stopped' ? `${t('send.stopped', count)} ${stoppedText(send, reconnected)}` : t('send.finished', count);
}

export function PlanSend({ projectId, onLessons, state, rows, board, local, offline, codeOf }: PlanSendProps) {
  const { t } = useTranslation('f17');
  const { plan, send, locked } = state;
  const area = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const reasonText = useSendReason();
  const count = send === null ? { done: 0, total: 0 } : sentCount(send);
  const reconnected = useReconnected(send, offline);
  const spoken = useSpoken(send, count, reconnected, offline);
  const blocked = locked || offline || !canSendPlan(plan, rows);
  const stopped = send?.state === 'stopped';
  const cannotResume = locked || offline || !canResumePlan(plan, rows, typeof send?.sprintId === 'string');
  // Lý do dừng nằm cuối màn, cửa sổ thấp thì khuất: cuộn tới vừa đủ thấy, không động tới focus.
  useEffect(() => {
    if (stopped) area.current?.scrollIntoView?.({ block: 'nearest' });
  }, [stopped]);
  const resume = async () => {
    // Nút sắp mất chỗ, nên focus đứng ở cả phần này (NFR-09).
    area.current?.focus();
    setError(null);
    setError(await state.start('resume'));
  };
  const startOver = async () => {
    setError(await state.discard());
    document.querySelector<HTMLElement>('#bd-plan-title')?.focus();
  };
  /** Lý do nút bị tắt. */
  const why = offline ? `${PLAN_STATE_ID} ${OFFLINE_ID}` : PLAN_STATE_ID;
  const ask = (label: string, primary: boolean) => (
    <button ref={opener} type="button" className={`sh-btn ${primary ? 'sh-btn-primary' : ''}`} disabled={blocked} aria-describedby={why} onClick={() => (setError(null), setAsking(true))}>
      {label}
    </button>
  );
  return (
    <section ref={area} className="bd-plan-send" tabIndex={-1} aria-label={t('send.area')}>
      <p role="status" className="visually-hidden">{spoken}</p>
      {send?.state === 'sending' && (
        <div>
          <label>
            {t('send.progress', count)} <progress value={count.done} max={count.total} />
          </label>
          <p className="sh-hint">{t('send.lockedHint')}</p>
        </div>
      )}
      {stopped && (
        <StoppedBand send={send} reconnected={reconnected} offline={offline} left={rows.map((r) => codeOf(r.item.cardId))} staying={cannotResume ? 0 : rows.filter((r) => r.state.state !== 'current').length} />
      )}
      {send && send.state !== 'sending' && <SendResult send={send} plan={plan} board={board} local={local} codeOf={codeOf} />}
      {error && <p className="sh-error-line" role="alert">{reasonText(error.reason ?? error.code)}</p>}
      {send?.state !== 'sending' && (
        <div className="bd-actions">
          {plan.items.length === 0 && send !== null ? (
            <button type="button" className="sh-btn" disabled={locked} onClick={() => void startOver()}>
              {t('send.startOver')}
            </button>
          ) : stopped ? (
            <>
              <button type="button" className="sh-btn sh-btn-primary" disabled={cannotResume} aria-describedby={why} onClick={() => void resume()}>
                {t('send.resume')}
              </button>
              {NEEDS_SPRINT.includes(send.reason ?? '') && ask(t('send.chooseAgain'), false)}
            </>
          ) : (
            ask(t('send.open', { count: plan.items.length }), true)
          )}
          {offline && <span id={OFFLINE_ID} className="sh-hint">{t('send.offline')}</span>}
        </div>
      )}
      {asking && <SendPlanDialog projectId={projectId} onLessons={onLessons} state={state} rows={rows} board={board} offline={offline} onClose={() => setAsking(false)} onReturnFocus={() => (opener.current ?? area.current)?.focus()} />}
    </section>
  );
}
