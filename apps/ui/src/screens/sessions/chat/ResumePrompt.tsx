// Chat dừng vì lỗi khác budget (F04 R9b, AC-04-13; T-04-33): hết hạn mức, provider lỗi, app tắt giữa lượt… Ô nhập chỉ mở khi
// `waiting(input)`, nên cần nút "Tiếp tục chat" → `session.resume({sessionId})`. Lượt đã báo lỗi: lõi không chạy lại, chat về
// chờ tin ngay. App tắt giữa lượt (`interrupted`): tin chưa được trả lời nên lõi chạy lại tin đó, xong mới chờ tin.
import { type ApiError, type SessionDetail } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { sessionKey } from '../header/useSessionDetail.ts';

/** Chat `failed` chạy tiếp được mà không phải chạm trần budget (trường hợp đó hỏi tăng budget, R9). */
export function needsResume(s: Pick<SessionDetail, 'state' | 'stateReason' | 'resumable'>): boolean {
  return s.state === 'failed' && s.stateReason !== 'budget_exceeded' && s.resumable;
}

/** `ready`: việc phải xong trước khi chat chạy tiếp (đổi agent, R6), vì lượt chạy lại dùng agent đã lưu. */
export function ResumePrompt({ session, ready }: { session: SessionDetail; ready(): Promise<void> }) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const qc = useQueryClient();
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const resume = async () => {
    setBusy(true);
    setError(null);
    // Hộp biến mất khi chat chạy tiếp: đưa focus sang ô nhập để bàn phím không bị rơi ra ngoài (NFR-09).
    const input = box.current?.closest('.ch')?.querySelector('textarea');
    try {
      await ready();
      const res = await engine.call('session.resume', { sessionId: session.id });
      qc.setQueryData(sessionKey(session.id), res.session);
      input?.focus();
    } catch (err) {
      setError(toApiError(err));
      setBusy(false);
    }
  };

  return (
    <section ref={box} className="ch-budget" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="ch-budget-title">
        {t('resume.title')}
      </h2>
      <p>{t(session.stateReason === 'interrupted' ? 'resume.hintInterrupted' : 'resume.hint')}</p>
      <div className="ch-budget-actions">
        <button type="button" className="sh-btn" disabled={busy} onClick={() => void resume()}>
          {t('resume.action')}
        </button>
      </div>
      {error && (
        <p className="ch-error" role="alert">
          {t('resume.failed', { code: error.code })}
        </p>
      )}
    </section>
  );
}
