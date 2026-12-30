// Lần đưa đi đang dừng (F17 R41; T-17-80): đã đưa bao nhiêu thẻ, vì sao dừng, và điều cần xem trước khi đưa tiếp.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sentCount, type PlanSend } from './plan-send-model.ts';
import { useSendReason } from './useSendReason.ts';

/** Trạm nhớ lệnh theo máy, mà nối lại là máy mới: engine giữ lý do `not_joined` tới khi đưa tiếp, kể cả sau khi mở lại app. */
export function useReconnected(send: PlanSend | null, offline: boolean): boolean {
  // Vừa thấy đang gửi mà chưa thấy mất nối: tin dừng tới trước tin ngắt trạm, chưa phải là đã nối lại.
  const [early, setEarly] = useState(false);
  const next = !offline && (send?.state === 'sending' || early);
  if (next !== early) setEarly(next);
  return send?.state === 'stopped' && send.reason === 'not_joined' && !offline && !next;
}

/** `station_offline` là lý do lúc dừng; giờ đang nối thì không nói là đang mất kết nối. */
export function useStoppedText(offline: boolean): (send: PlanSend, reconnected: boolean) => string {
  const { t } = useTranslation('f17');
  const reasonText = useSendReason();
  return (send, reconnected) => {
    if (reconnected) return t('send.reconnected');
    return send.reason === 'station_offline' && !offline ? t('send.reason.cut') : reasonText(send.reason);
  };
}

export interface StoppedBandProps {
  send: PlanSend;
  reconnected: boolean;
  offline: boolean;
  /** Mã các thẻ chưa đi. */
  left: readonly string[];
  /** Số thẻ sẽ ở lại nếu đưa tiếp ngay. */
  staying: number;
}

export function StoppedBand({ send, reconnected, offline, left, staying }: StoppedBandProps) {
  const { t, i18n } = useTranslation('f17');
  const text = useStoppedText(offline);
  return (
    <div className="bd-band">
      <span>
        <strong>{t('send.stopped', sentCount(send))}</strong> {text(send, reconnected)}
        {reconnected && left.length > 0 && <> {new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(left)}</>}
        {staying > 0 && <> {t('send.staying', { count: staying })}</>}
      </span>
    </div>
  );
}
