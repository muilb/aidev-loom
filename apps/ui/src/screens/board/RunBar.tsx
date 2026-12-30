// Tạm dừng, Nhận tiếp, Dừng hết (F17 R17) và dòng "Chờ: …" (R14); T-17-39. Áp cho mọi project của máy này. Không khoá khi mất kết
// nối: các lệnh này chỉ đụng tới session và cài đặt trên máy.
import type { BoardStatus } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { SETTINGS_QUERY_KEY, useSettings } from '../settings/hooks.ts';
import { runButtons, shownReasons } from './run-model.ts';
import { useBoardCommand } from './useBoardCommand.ts';

/** Số session "Dừng hết" sẽ huỷ và giữ lại (R17, AC-17-38, AC-17-45). Engine chưa đếm được thì chỉ nói loại session, không nói số. */
function StopCounts({ status: { waitingSessions: waiting, runningSessions: running } }: { status: BoardStatus }) {
  const { t } = useTranslation('f17');
  if (waiting === undefined || running === undefined) return <p>{t('run.stopKeeps')}</p>;
  return (
    <>
      <p>{running === 0 ? t('run.stopRunningNone') : t('run.stopRunning', { count: running })}</p>
      <p>{waiting === 0 ? t('run.stopWaitingNone') : t('run.stopWaiting', { count: waiting })}</p>
      <p>{t('run.stopOther')}</p>
    </>
  );
}

export function RunButtons({ status }: { status: BoardStatus }) {
  const { t } = useTranslation('f17');
  const qc = useQueryClient();
  const settings = useSettings().data?.board;
  const stopButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [stopped, setStopped] = useState<number | null>(null);
  const close = () => {
    setAsking(false);
    stopButton.current?.focus();
  };
  const reread = () => void qc.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
  const pause = useBoardCommand('board.pause', undefined, reread);
  const resume = useBoardCommand('board.resume', undefined, reread);
  const stop = useBoardCommand('board.stopAll', undefined, (_, { cancelled }) => {
    reread();
    setStopped(cancelled);
    close();
  });
  if (!settings) return null;
  const show = runButtons(settings, status);
  const busy = pause.pending || resume.pending;
  const error = pause.error ?? resume.error;
  return (
    <>
      {error !== undefined && <span className="sh-error-line" role="alert">{error}</span>}
      <span role="status">{stopped !== null && t('run.stopped', { count: stopped })}</span>
      {show.resume && (
        <button type="button" className="sh-btn" disabled={busy} onClick={() => (setStopped(null), resume.run({}))}>
          {t('run.resume')}
        </button>
      )}
      {show.pause && (
        <button type="button" className="sh-btn" disabled={busy} onClick={() => pause.run({})}>
          {t('run.pause')}
        </button>
      )}
      <button ref={stopButton} type="button" className="sh-btn" onClick={() => setAsking(true)}>
        {t('run.stopAll')}
      </button>
      {asking && (
        <Dialog.Root open onOpenChange={(open) => !open && close()}>
          <DialogFrame title={t('run.stopTitle')} description={t('run.stopHint')} cancel={t('run.keep')} submit={t('run.stopAll')} blocked={stop.pending} error={stop.error} onSubmit={() => stop.run({ confirmed: true })}>
            <StopCounts status={status} />
          </DialogFrame>
        </Dialog.Root>
      )}
    </>
  );
}

export function WaitLine({ status }: { status: BoardStatus }) {
  const { t, i18n } = useTranslation('f17');
  const reasons = shownReasons(status);
  const cap = useSettings().data?.board?.dailyTokens;
  const number = new Intl.NumberFormat(i18n.language);
  const text = reasons.map(({ reason, value }) =>
    value === undefined || (reason === 'daily_tokens' && cap === undefined)
      ? t(`wait.${reason}`)
      : t(`wait.${reason}_value`, { value: number.format(value), cap: number.format(cap ?? 0) }),
  );
  // Vùng đọc có sẵn từ đầu: thêm vào cùng lúc với chữ thì trình đọc màn hình thường bỏ qua.
  return <p className="bd-wait" role="status">{text.length > 0 && t('wait.line', { reasons: text.join('; ') })}</p>;
}
