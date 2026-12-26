// Dung lượng worktree của project và cache dùng chung (F12 R3d, T-12-32) qua `project.diskUsage`. Tab hiện ngay: query
// của engine trả liền số đã biết hoặc `measuring` (engine đo nền có trần); còn `measuring` thì hỏi lại mỗi giây, rời tab
// (component gỡ) thì thôi hỏi. Số dừng ở trần đo (`complete: false`) ghi "ít nhất". Engine cũ chưa có query → "chưa có".
import type { ApiOutput } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useCleanupFormats } from './cleanup-format.ts';

type Usage = ApiOutput<'project.diskUsage'>;
type Part = NonNullable<Usage['cache']>;

/** Khoảng hỏi lại khi engine còn đang đo (ms). */
export const DISK_USAGE_POLL_MS = 1000;

export function DiskUsageRows({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  const engine = useEngine();
  const qc = useQueryClient();
  const key = ['project.diskUsage', { projectId }];
  const q = useQuery({
    queryKey: key,
    queryFn: () => engine.call('project.diskUsage', { projectId }),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.state === 'measuring' ? DISK_USAGE_POLL_MS : false),
  });
  const refresh = useMutation({
    mutationFn: () => engine.call('project.diskUsage', { projectId, refresh: true }),
    onSuccess: (out) => qc.setQueryData(key, out),
  });
  const value = (p: Part | null, extra?: string) => {
    if (q.isPending) return <dd aria-busy="true">{t('projects.largeRepo.measuring')}</dd>;
    if (q.isError) {
      const code = toApiError(q.error).code;
      if (code === 'unsupported') return <dd>{t('projects.largeRepo.notAvailable')}</dd>;
      return <dd className="pj-error">{t('projects.largeRepo.readError', { code })}</dd>;
    }
    const { state } = q.data;
    if (p === null) {
      return state === 'failed' ? <dd className="pj-error">{t('projects.largeRepo.measureFailed')}</dd> : <dd aria-busy="true">{t('projects.largeRepo.measuring')}</dd>;
    }
    const size = p.complete ? f.size(p.bytes) : t('projects.largeRepo.atLeast', { size: f.size(p.bytes) });
    return (
      <dd aria-busy={state === 'measuring'}>
        {extra ? `${size} · ${extra}` : size}
        {state === 'measuring' && <span className="pj-hint"> {t('projects.largeRepo.remeasuring')}</span>}
        {state === 'failed' && <span className="pj-error"> {t('projects.largeRepo.measureFailed')}</span>}
      </dd>
    );
  };
  const wt = q.data?.worktrees ?? null;
  return (
    <>
      <dt>{t('projects.largeRepo.worktreeSize')}</dt>
      {value(wt, wt ? t('projects.largeRepo.worktreeCount', { count: wt.count }) : undefined)}
      <dt>{t('projects.largeRepo.cacheSize')}</dt>
      {value(q.data?.cache ?? null)}
      {q.data?.measuredAt != null && (
        <>
          <dt>{t('projects.largeRepo.measuredAt')}</dt>
          <dd>
            {f.date(q.data.measuredAt)}{' '}
            <button type="button" disabled={q.data.state === 'measuring' || refresh.isPending} onClick={() => refresh.mutate()}>
              {t('projects.largeRepo.remeasure')}
            </button>
          </dd>
        </>
      )}
    </>
  );
}
