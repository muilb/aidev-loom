// "Xem state đã gửi" (F03 R11, F14 §6): bấm mới gọi `decisions.get`, hiện nguyên văn state đã gửi Jev trong khối cuộn, chữ
// thuần (không render HTML / markdown). Ký tự vô hình hiện dạng ⟨U+XXXX⟩ như diff / transcript; xuống dòng, tab giữ nguyên.
import type { Id } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../common/visibleText.ts';

function Body({ decisionId }: { decisionId: Id }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  // Bản ghi và file state không đổi sau khi ghi: đọc một lần (query mặc định không tự làm mới).
  const q = useQuery({ queryKey: ['decisions.get', decisionId], queryFn: () => engine.call('decisions.get', { id: decisionId }) });
  if (q.error) {
    return (
      <p className="dc-error" role="alert">
        {t('decision.state.loadFailed', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('needYou.retry')}
        </button>
      </p>
    );
  }
  if (!q.data) return <p role="status">{t('common:status.loading')}</p>;
  const { state, stateUnavailable } = q.data;
  if (state === null) return <p className="dc-note">{t(`decision.state.unavailable.${stateUnavailable ?? 'unreadable'}`)}</p>;
  return (
    <>
      <p className="dc-note">{t('decision.state.note')}</p>
      <pre className="dc-state" tabIndex={0} aria-label={t('decision.state.label')}>
        {visibleCode(state)}
      </pre>
    </>
  );
}

export function SentState({ decisionId }: { decisionId: Id }) {
  const { t } = useTranslation('f03');
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="dc-sent">
      <button type="button" className="sh-btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>
        {t(open ? 'decision.state.hide' : 'decision.state.show')}
      </button>
      {open && (
        <div id={id}>
          <Body decisionId={decisionId} />
        </div>
      )}
    </div>
  );
}
