// Dòng "đang làm gì, đã bao lâu" (F03 R4b, F04 R5b). Đứng ngay dưới dòng cuối của hội thoại; hội thoại dài thì ghim ở đáy
// khung nên vẫn thấy khi đang xem đoạn cũ. Nằm ngoài vùng `role="log"` và không phải live region: đồng hồ nhảy mỗi giây
// không làm trình đọc màn hình đọc lại (NFR-09).
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { STATE_SYMBOL, queueReasonText, useClockText } from '../common/status.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import type { Live } from './model.ts';
import { ElapsedSince, Spinner } from './parts.tsx';
import './live.css';

/** Bước không phải agent: nói việc đang làm; loại lạ (workflow tương lai) → câu chung. */
function stepText(t: TFunction<'f03'>, uses: string | null): string {
  switch (uses) {
    case 'check':
      return t('live.uses.check');
    case 'policy':
      return t('live.uses.policy');
    case 'decide':
      return t('live.uses.decide');
    case 'git.commit':
      return t('live.uses.commit');
    case 'git.pr':
      return t('live.uses.pr');
    default:
      return t('live.step');
  }
}

function liveText(t: TFunction<'f03'>, l: Live, time: (ts: number) => string): string {
  const agent = l.agent ? `${l.agent.provider} · ${l.agent.model}` : 'agent';
  if (l.kind === 'queued') return l.reason ? queueReasonText(t as TFunction, l.reason, time) : t('live.queued');
  if (l.kind === 'step') return stepText(t, l.uses);
  return t(`live.${l.kind}`, { agent });
}

export function LiveStatus({ live }: { live: Live | null }) {
  const { t } = useTranslation('f03');
  const time = useClockText();
  if (live === null) return null;
  const symbol = live.kind === 'queued' ? 'queued' : 'waiting';
  return (
    <p className="lv" data-kind={live.kind}>
      {live.waiting ? (
        <span className={`state-${symbol}`} aria-hidden="true">
          <span className="state-symbol">{STATE_SYMBOL[symbol]}</span>
        </span>
      ) : (
        <Spinner />
      )}
      {live.stepId !== null && <span className="lv-step">{t('live.at', { step: live.stepId })}</span>}
      <span>{liveText(t, live, time)}</span>
      {live.tool && (
        <bdi className="lv-tool">
          {visibleName(live.tool.name)} {visibleCode(live.tool.target)}
        </bdi>
      )}
      {live.since !== null && <ElapsedSince since={live.since} />}
    </p>
  );
}
