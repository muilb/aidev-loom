// Nút theo trạng thái của thẻ (F17 §5, R19, R21, R22, R26; T-17-23): Bắt đầu, dán link PR, Trả lại, Xác nhận xong, Cần sửa.
import type { ApiOutput, BoardCard } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { prReviewOptions, useNewSessionDialog } from '../../dialogs/new-session/index.ts';
import { useSettings } from '../settings/hooks.ts';
import { cardActions } from './card-actions.ts';
import { DoneDialog } from './DoneDialog.tsx';
import { PrLinkForm } from './PrLinkForm.tsx';
import { ReasonDialog } from './ReasonDialog.tsx';
import { useBoardCommand } from './useBoardCommand.ts';

export interface CardActionsProps {
  projectId: string;
  row: BoardCard;
  code: string;
  local: ApiOutput<'board.get'>['local'][number] | undefined;
  hasOpenSprint: boolean;
  readOnly: boolean;
}

/** Thẻ đổi trạng thái thì nút vừa bấm biến mất: đưa focus về khung thẻ để không rơi ra ngoài (NFR-09). */
function useKeepFocus(state: string) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(state);
  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    if (document.activeElement === document.body) box.current?.closest('aside')?.focus();
  }, [state]);
  return box;
}

/** "Nhờ AI review" (R21b): mở hộp Session mới; không đổi thẻ, không gửi gì cho trạm. */
function AskAiReview({ disabled, ...card }: Parameters<typeof prReviewOptions>[1] & { disabled: boolean }) {
  const { t } = useTranslation('f17');
  const { open } = useNewSessionDialog();
  return <button type="button" className="sh-btn" disabled={disabled} onClick={() => open(prReviewOptions(t, card))}>{t('action.askAi')}</button>;
}

export function CardActions({ projectId, row, code, local, hasOpenSprint, readOnly }: CardActionsProps) {
  const { t } = useTranslation('f17');
  const { card, claim } = row;
  const joined = useSettings().data?.board?.joined ?? null;
  const can = cardActions(row, joined, { hasOpenSprint, needsPrLink: local?.needsPrLink === true, accepted: local?.accept === 'accepted' });
  const box = useKeepFocus(card.state);
  const [dialog, setDialog] = useState<'release' | 'rework' | 'done' | null>(null);
  const close = () => setDialog(null);
  const start = useBoardCommand('board.card.start', projectId);
  const release = useBoardCommand('board.card.release', projectId, close);
  const review = useBoardCommand('board.card.review', projectId, close);
  const at = { projectId, cardId: card.id, expectedRev: card.rev };
  const button = (label: string, onClick: () => void, primary = false) => (
    <button type="button" className={primary ? 'sh-btn sh-btn-primary' : 'sh-btn'} disabled={readOnly || start.pending} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <div ref={box} className="bd-form">
      {can.link && <PrLinkForm projectId={projectId} cardId={card.id} hint={t(card.mode === 'self' ? 'action.prHintSelf' : 'action.prHintAgent')} readOnly={readOnly} />}
      <div className="bd-actions">
        {can.start && button(t('action.start'), () => start.run(at), true)}
        {can.review && button(t('action.done'), () => setDialog('done'), true)}
        {can.review && button(t('action.rework'), () => setDialog('rework'))}
        {can.askAi && card.prUrl !== null && <AskAiReview projectId={projectId} cardId={card.id} prUrl={card.prUrl} disabled={readOnly} />}
        {can.release && button(t('action.release'), () => setDialog('release'))}
      </div>
      {readOnly && (can.link || can.start || can.review || can.askAi || can.release) && <p className="sh-hint">{t('action.offline')}</p>}
      {can.waitsForOther && <p className="sh-hint">{t('action.waitsForOther')}</p>}
      {start.error !== undefined && <p className="sh-error-line" role="alert">{start.error}</p>}
      {dialog === 'release' && can.release && (
        <ReasonDialog
          title={t('action.releaseTitle', { card: code })}
          hint={t(claim ? 'action.releaseHintClaimed' : 'action.releaseHint')}
          label={t('action.releaseReason')}
          submit={t('action.release')}
          pending={release.pending}
          error={release.error}
          onSubmit={(reason) => release.run({ ...at, reason })}
          onClose={close}
        />
      )}
      {dialog === 'rework' && can.review && (
        <ReasonDialog
          title={t('action.reworkTitle', { card: code })}
          hint={t('action.reworkHint')}
          label={t('action.reworkReason')}
          submit={t('action.rework')}
          pending={review.pending}
          error={review.error}
          onSubmit={(reason) => review.run({ ...at, verdict: 'rework', reason })}
          onClose={close}
        />
      )}
      {dialog === 'done' && can.review && (
        <DoneDialog card={card} code={code} pending={review.pending} error={review.error} onSubmit={() => review.run({ ...at, verdict: 'done', confirmed: true })} onClose={close} />
      )}
    </div>
  );
}
