// Khung dưới dải bước khi bước `git.pr` dừng vì `origin` lúc đẩy khác địa chỉ app đã ghi nhận (F10 R5): app không đẩy gì; nói cách đi tiếp.
// Lỗi workspace loại khác → engine trả null, không có khung.
import type { SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { ResumeButton } from '../header/RunButtons.tsx';
import { sessionKey } from '../header/useSessionDetail.ts';
import './git-config.css';

function Panel({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const qc = useQueryClient();
  const title = useId();
  // `endedAt` đổi mỗi lần session dừng nên lần dừng sau hỏi lại, không hiện lý do cũ.
  const q = useQuery({ queryKey: ['session.remoteChanged', session.id, session.endedAt], queryFn: () => engine.call('session.remoteChanged', { sessionId: session.id }) });
  const onChanged = useCallback(
    (s: SessionDetail) => qc.setQueryData<SessionDetail>(sessionKey(s.id), (cur) => (cur && cur.updatedAt > s.updatedAt ? cur : s)),
    [qc],
  );
  if (q.error) {
    const { code } = toApiError(q.error);
    return code === 'unsupported' ? null : <p className="gc-error" role="alert">{t('remoteChanged.loadFailed', { code })}</p>;
  }
  if (!q.data) return null;
  return (
    <section className="gc" aria-labelledby={title}>
      <h3 id={title}>{t('remoteChanged.title')}</h3>
      <p>{t('remoteChanged.why')}</p>
      <p>{t('remoteChanged.fix')}</p>
      {session.resumable && (
        <div className="gc-actions">
          <ResumeButton session={session} onChanged={onChanged} label={t('remoteChanged.resume')} />
          <span className="gc-muted">{t('remoteChanged.resumeHint')}</span>
        </div>
      )}
    </section>
  );
}

export function RemoteChanged({ session }: { session: SessionDetail }) {
  return session.state === 'failed' && session.stateReason === 'workspace_error' ? <Panel session={session} /> : null;
}
