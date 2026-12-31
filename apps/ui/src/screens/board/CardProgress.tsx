// Tiến độ của thẻ (F17 R11, R18, R20, R23; T-17-31): máy và bước đang làm, chờ duyệt, bị chặn kèm lý do, "Cần nhận lại". Nút "Mở
// session" chỉ có khi session nằm trên máy này.
import type { BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useShell } from '../../shell/context.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { type CardLocal, runningStep } from './card-model.ts';
import { useBlockedText } from './useBlockedText.ts';
import { useSkippedText } from './useSkippedText.ts';

export function CardProgress({ row, board, local }: { row: BoardCard; board: BoardSnapshot; local: CardLocal | undefined }) {
  const { card, claim } = row;
  const step = runningStep(row);
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  const blockedText = useBlockedText();
  const skipped = useSkippedText(card, local);
  const stale = card.state === 'ready' && card.mode === 'agent' && local?.accept === 'stale';
  const sessionId = local?.sessionId ?? null;
  if (!claim && !card.blocked && !stale && skipped === null && sessionId === null) return null;
  const device = claim && board.members.find((m) => m.id === claim.memberId)?.devices.find((d) => d.id === claim.deviceId);
  const now = claim && [device && visibleName(device.name), step && t('card.step', { step: visibleName(step) }), claim.waitingApproval && t('card.waitingApproval'), claim.lost && t('card.lost')].filter(Boolean);
  return (
    <section>
      <h3>{t('detail.progress')}</h3>
      {stale && <p className="sh-warn-line">{t(local.placeMissing ? 'progress.placeMissing' : local.prChanged ? 'progress.prChanged' : 'progress.stale')}</p>}
      {skipped !== null && (
        <>
          <p className="sh-warn-line">{t('skipped.badge')}: {skipped}</p>
          <p className="sh-hint">{t('skipped.hint')}</p>
        </>
      )}
      {now && now.length > 0 && <p>{now.join(' · ')}</p>}
      {claim?.branch && (
        <p>
          {t('progress.branch')}: <code>{visibleName(claim.branch)}</code>
        </p>
      )}
      {claim?.checks && <p>{t(`progress.checks.${claim.checks}`)}</p>}
      {card.blocked && (
        <>
          <p className="sh-error-line">{t('card.blocked')}</p>
          <p className="bd-text">{blockedText(card.blocked.reason)}</p>
          <p className="sh-hint">{t('progress.blockedHint')}</p>
        </>
      )}
      {sessionId !== null && (
        <button type="button" className="sh-btn" onClick={() => navigate('sessions', sessionId)}>
          {t('progress.openSession')}
        </button>
      )}
    </section>
  );
}
