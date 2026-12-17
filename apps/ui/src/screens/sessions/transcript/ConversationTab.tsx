// Tab Hội thoại của màn session (F03 R4): nối `useTranscript` (engine) với `TranscriptView` (ảo hoá).
import type { Id } from '@aidev/contracts';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { buildRows } from './model.ts';
import { TranscriptView } from './TranscriptView.tsx';
import { useTranscript } from './useTranscript.ts';
import './transcript.css';

/** `stepRunId`: lọc theo bước chọn ở dải bước (F03 R2). */
export function ConversationTab({ sessionId, stepRunId }: { sessionId: Id; stepRunId?: Id }) {
  const { t } = useTranslation('f03');
  const tr = useTranscript(sessionId, stepRunId);
  const rows = useMemo(() => buildRows(tr.entries), [tr.entries]);

  if (!tr.loaded) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <div className="tr-tab">
      {tr.error && (
        <p className="tr-error" role="alert">
          {t('transcript.loadFailed', { code: tr.error.code })}
        </p>
      )}
      {rows.length === 0 && !tr.error ? (
        <p className="tr-empty">{t('transcript.empty')}</p>
      ) : (
        <TranscriptView
          rows={rows}
          hasOlder={tr.olderCursor !== null}
          loadingOlder={tr.loadingOlder}
          onLoadOlder={tr.loadOlder}
          label={t('transcript.label')}
        />
      )}
    </div>
  );
}
