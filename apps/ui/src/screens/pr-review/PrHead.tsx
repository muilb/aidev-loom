// Session bắt đầu từ một PR (F10 R18; T-10-61): đang xem PR nào ở commit nào, và PR đã có commit mới hay chưa. Chỉ đọc GitHub khi mở màn và
// khi bấm "Đọc lại"; đọc không được thì nói là chưa biết, không đoán.
import { type ApiOutput, type SessionDetail, TERMINAL_STATES } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../../components/PrLink.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import './pr-review.css';

const PostButton = lazy(() => import('./PostButton.tsx').then((m) => ({ default: m.PostButton })));

type FromPr = NonNullable<SessionDetail['fromPr']>;
type HeadState = 'reading' | 'same' | 'moved' | 'closed' | 'unknown';

function stateOf(read: ApiOutput<'pr.source'> | undefined, failed: boolean, headSha: string): HeadState {
  if (failed) return 'unknown';
  if (!read) return 'reading';
  if (read.ok) return read.source.headSha === headSha ? 'same' : 'moved';
  return read.error === 'pr_not_open' ? 'closed' : 'unknown';
}

function Head({ projectId, pr, session }: { projectId: string; pr: FromPr; session: SessionDetail }) {
  const { t } = useTranslation('f10');
  const engine = useEngine();
  const q = useQuery({
    queryKey: ['pr.head', projectId, pr.prUrl], queryFn: () => engine.call('pr.source', { projectId, prUrl: pr.prUrl }),
    staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  });
  if (q.error && toApiError(q.error).code === 'unsupported') return null;
  const state = q.isFetching ? 'reading' : stateOf(q.data, q.error !== null, pr.headSha);
  return (
    <div className="sh-line pr-head">
      <span className="sh-meta">{t('result.head', { number: pr.number, sha: pr.headSha.slice(0, 7) })}</span>
      <PrLink url={pr.prUrl} />
      <span role="status" className={state === 'moved' ? undefined : 'sh-meta'}>{t(`result.state.${state}`)}</span>
      <button type="button" className="sh-btn" disabled={q.isFetching} onClick={() => void q.refetch()}>{t('picker.reload')}</button>
      {TERMINAL_STATES.includes(session.state) && <Suspense><PostButton session={session} /></Suspense>}
    </div>
  );
}

export function PrHead({ session }: { session: SessionDetail }) {
  const { fromPr, projectId } = session;
  return fromPr && projectId !== null ? <Head projectId={projectId} pr={fromPr} session={session} /> : null;
}
