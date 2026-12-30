// Nút "Sao chép tóm tắt" khi session sửa theo góp ý đã xong (F10 R16, AC-10-42; T-10-54): câu trả lời cuối của agent kèm mã commit đã đẩy, để
// người dùng tự dán lên PR. App không đăng gì.
import type { PrFixSummary, SessionDetail } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

function CopyLine({ summary }: { summary: PrFixSummary }) {
  const { t } = useTranslation('f10');
  const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null);
  const copy = async () => {
    const commit = summary.commit === null ? [] : [t('summary.commit', { sha: summary.commit })];
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText([summary.answer, ...commit].join('\n\n'));
      setResult('copied');
    } catch {
      setResult('copyFailed');
    }
  };
  return (
    <div className="sh-line">
      <button type="button" className="sh-btn" onClick={() => void copy()}>{t('summary.copy')}</button>
      <span className="sh-meta">{t(summary.commit === null ? 'summary.notPushed' : 'summary.hint')}</span>
      {summary.cut && <span className="sh-meta">{t('summary.cut')}</span>}
      <span role="status">{result !== null && t(`summary.${result}`)}</span>
    </div>
  );
}

function Loaded({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f10');
  const engine = useEngine();
  const q = useQuery({ queryKey: ['pr.fixSummary', session.id, session.endedAt], queryFn: () => engine.call('pr.fixSummary', { sessionId: session.id }) });
  if (q.data) return <CopyLine summary={q.data} />;
  const code = q.error ? toApiError(q.error).code : null;
  // Engine bản này chưa có lệnh: coi như không có gì để chép.
  return code === null || code === 'unsupported' ? null : <div className="sh-line sh-error" role="alert">{t('summary.failed', { code })}</div>;
}

/** Session sửa theo góp ý luôn tách từ session khác và có `git.pr`; session khác thì không cần hỏi engine. */
export function FixSummary({ session }: { session: SessionDetail }) {
  return session.state === 'succeeded' && session.parentId !== null ? <Loaded session={session} /> : null;
}
