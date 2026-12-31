// Dòng góp ý trên PR ở header session (F03 R1e, AC-03-29; T-10-40). Không có góp ý, không lỗi và PR còn mở thì không chiếm chỗ.
import { isNewFeedback, type PrFeedbackView, type SessionDetail } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FeedbackPicker } from './FeedbackPicker.tsx';
import { usePicks } from './picks.ts';
import { ReadError } from './ReadError.tsx';
import { useOpenSession } from './useOpenSession.ts';
import { usePrFeedback } from './usePrFeedback.ts';

type Feedback = ReturnType<typeof usePrFeedback>;

type OfSession = Pick<SessionDetail, 'id' | 'projectId'>;

function Line({ session, view, feedback }: { session: OfSession; view: PrFeedbackView; feedback: Feedback }) {
  const { t } = useTranslation('f10');
  const openSession = useOpenSession();
  const picker = usePicks();
  const [open, setOpen] = useState(false);
  const { reading, runningSessionId, latestSessionId } = view;
  const goTo = (id: string, label: string) => <button type="button" className="sh-btn" onClick={() => openSession(id)}>{label}</button>;
  if (latestSessionId !== session.id) return <div className="sh-line"><span className="sh-meta">{t('line.moved')}</span>{goTo(latestSessionId, t('line.openLatest'))}</div>;
  if (reading !== null && reading.state !== 'open') return <div className="sh-line sh-meta">{t(`line.${reading.state}`)}</div>;
  const counts = { new: view.entries.filter(isNewFeedback).length, changes: reading?.changesRequested ?? 0, approved: reading?.approved ?? 0 };
  if (view.entries.length === 0 && view.error === null && runningSessionId === null && !open) return null;
  return (
    <div className="sh-line">
      {(['new', 'changes', 'approved'] as const).map((k) => counts[k] > 0 && <span key={k}>{t(`line.${k}`, { count: counts[k] })}</span>)}
      <ReadError view={view} />
      {runningSessionId !== null && <>{t('line.running')}{goTo(runningSessionId, t('line.openRunning'))}</>}
      <Dialog.Root open={open} onOpenChange={(on) => (on && picker.start(view.entries), setOpen(on))}>
        <Dialog.Trigger asChild>
          <button type="button" className="sh-btn">{t('line.open')}</button>
        </Dialog.Trigger>
        <FeedbackPicker session={session} view={view} feedback={feedback} picker={picker} onClose={() => setOpen(false)} />
      </Dialog.Root>
    </div>
  );
}

/** Dùng ở header session và ở chi tiết thẻ của Bảng việc. */
export function PrFeedbackLine({ session }: { session: OfSession }) {
  const { t } = useTranslation('f10');
  const feedback = usePrFeedback(session.id);
  return (
    <>
      {feedback.view && <Line session={session} view={feedback.view} feedback={feedback} />}
      {feedback.error && <div className="sh-line sh-error" role="alert">{t('line.failed', { code: feedback.error.code })}</div>}
    </>
  );
}
