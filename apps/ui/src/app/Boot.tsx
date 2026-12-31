// Khung chờ lúc mở app (T-12-72): vẽ ngay, không đợi engine, để cửa sổ không bao giờ trắng. Engine lâu trả lời thì nói rõ và có
// nút tải lại; trả lời muộn thì app vẫn mở như thường.
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { reloadWindow, reportRenderError } from '../shell/render-errors.ts';
import { reportRendered } from '../shell/startup.ts';
import '../components/render-guard.css';

/** Quá chừng này mà engine chưa trả lời thì đổi câu và hiện nút. */
export const SLOW_MS = 5000;

export interface BootProps<T> {
  /** Việc phải xong trước khi vẽ app; lỗi = không có engine để nối. */
  ready: Promise<T>;
  children(value: T): ReactNode;
}

type Phase<T> = { step: 'waiting' | 'slow' | 'failed' } | { step: 'done'; value: T };

export function Boot<T>({ ready, children }: BootProps<T>) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase<T>>({ step: 'waiting' });
  useEffect(() => {
    let alive = true;
    const slow = setTimeout(() => setPhase({ step: 'slow' }), SLOW_MS);
    ready
      .then(
        (value) => alive && setPhase({ step: 'done', value }),
        (err: unknown) => {
          if (!alive) return;
          reportRenderError('window', err, '');
          setPhase({ step: 'failed' });
        },
      )
      .finally(() => clearTimeout(slow));
    return () => {
      alive = false;
      clearTimeout(slow);
    };
  }, [ready]);
  const done = phase.step === 'done';
  useEffect(() => void (done && reportRendered()), [done]);
  if (phase.step === 'done') return children(phase.value);
  return (
    <main className="render-failed">
      <p role={phase.step === 'failed' ? 'alert' : 'status'}>{t(`boot.${phase.step}`)}</p>
      {phase.step !== 'waiting' && (
        <button type="button" className="sh-btn" onClick={reloadWindow}>
          {t('renderError.reload')}
        </button>
      )}
    </main>
  );
}
