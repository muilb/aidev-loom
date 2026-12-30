// Khung dưới dải bước khi app dừng, không đẩy tiếp vào PR cũ (F10 R8b, AC-10-30; T-10-54): lý do, và nút "Mở PR mới" cho người dùng tự bấm.
// Lỗi git khác thì engine trả null, không có khung này.
import type { ApiError, PrPushBlocked, SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleCode } from '../sessions/common/visibleText.ts';
import { sessionKey } from '../sessions/header/useSessionDetail.ts';
import './pr-feedback.css';

function Panel({ session, blocked }: { session: SessionDetail; blocked: PrPushBlocked }) {
  const { t } = useTranslation('f10');
  const engine = useEngine();
  const qc = useQueryClient();
  const title = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const openNewPr = async () => {
    setBusy(true);
    setError(null);
    try {
      const { session: next } = await engine.call('session.resume', { sessionId: session.id, newPr: true });
      // Event có thể tới trước kết quả của lệnh: giữ bản mới hơn (như header).
      qc.setQueryData<SessionDetail>(sessionKey(session.id), (cur) => (cur && cur.updatedAt > next.updatedAt ? cur : next));
    } catch (err) {
      setError(toApiError(err));
      setBusy(false);
    }
  };
  return (
    <section className="pf-blocked" aria-labelledby={title}>
      <h3 id={title}>{t('blocked.title')}</h3>
      <p>{t(`blocked.reason.${blocked.reason}`)} {t('blocked.kept')}</p>
      <p className="sh-meta">{t('blocked.pr')} <bdi><code>{visibleCode(blocked.prUrl)}</code></bdi></p>
      <div className="sh-line">
        <button type="button" className="sh-btn" disabled={busy} onClick={() => void openNewPr()}>{t(busy ? 'blocked.opening' : 'where.newPr')}</button>
        <span className="sh-meta">{t('blocked.hint')}</span>
      </div>
      {error && <p className="sh-error" role="alert">{t('blocked.failed', { code: error.code })}</p>}
    </section>
  );
}

function Loaded({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f10');
  const engine = useEngine();
  // `endedAt` đổi mỗi lần session dừng nên lần dừng sau hỏi lại, không hiện lý do cũ.
  const q = useQuery({ queryKey: ['pr.pushBlocked', session.id, session.endedAt], queryFn: () => engine.call('pr.pushBlocked', { sessionId: session.id }) });
  if (q.data) return <Panel session={session} blocked={q.data} />;
  const code = q.error ? toApiError(q.error).code : null;
  return code === null || code === 'unsupported' ? null : <p className="sh-error" role="alert">{t('blocked.loadFailed', { code })}</p>;
}

export function PushBlocked({ session }: { session: SessionDetail }) {
  return session.state === 'failed' && session.stateReason === 'workspace_error' && session.resumable ? <Loaded session={session} /> : null;
}
