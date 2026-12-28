// Dung lượng worktree của project và cache dùng chung (F12 R3d, T-12-32) qua `project.diskUsage`. Dữ liệu, luật hỏi lại
// và "Đo lại" ở `useDiskUsage`; đổi kết quả thành mô tả ô ở `diskUsageView` (hàm thuần). Component chỉ vẽ.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from './Card.tsx';
import { useCleanupFormats } from './cleanup-format.ts';
import type { DiskUsageCell } from './disk-usage-model.ts';
import { useDiskUsage } from './hooks.ts';

function UsageCell({ cell }: { cell: DiskUsageCell }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  switch (cell.kind) {
    case 'measuring':
      return <dd aria-busy="true">{t('projects.largeRepo.measuring')}</dd>;
    case 'unavailable':
      return <dd>{t('projects.largeRepo.notAvailable')}</dd>;
    case 'readError':
      return <dd className="pj-error">{t('projects.largeRepo.readError', { code: cell.code })}</dd>;
    case 'failed':
      return <dd className="pj-error">{t('projects.largeRepo.measureFailed')}</dd>;
    case 'value': {
      const size = cell.atLeast ? t('projects.largeRepo.atLeast', { size: f.size(cell.bytes) }) : f.size(cell.bytes);
      return (
        <dd aria-busy={cell.note === 'remeasuring'}>
          {cell.count === undefined ? size : `${size} · ${t('projects.largeRepo.worktreeCount', { count: cell.count })}`}
          {cell.note === 'remeasuring' && <span className="pj-hint"> {t('projects.largeRepo.remeasuring')}</span>}
          {cell.note === 'failed' && <span className="pj-error"> {t('projects.largeRepo.measureFailed')}</span>}
        </dd>
      );
    }
  }
}

/** Thẻ "Dung lượng"; `children` là các hàng thêm ở cuối. */
export function DiskUsageCard({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  const { view, remeasure } = useDiskUsage(projectId);
  return (
    <Card
      title={t('projects.largeRepo.usageTitle')}
      actions={
        view.measuredAt !== null && (
          <button type="button" className="sh-btn" disabled={!view.canRemeasure || remeasure.pending} onClick={remeasure.run}>
            {t('projects.largeRepo.remeasure')}
          </button>
        )
      }
    >
      <dl className="pj-rows">
        <div className="pj-field">
          <dt>{t('projects.largeRepo.worktreeSize')}</dt>
          <UsageCell cell={view.worktrees} />
        </div>
        <div className="pj-field">
          <dt>{t('projects.largeRepo.cacheSize')}</dt>
          <UsageCell cell={view.cache} />
        </div>
        {view.measuredAt !== null && (
          <div className="pj-field">
            <dt>{t('projects.largeRepo.measuredAt')}</dt>
            <dd>
              {f.date(view.measuredAt)}
              {remeasure.errorCode !== null && (
                <span className="pj-error" role="alert">
                  {' '}
                  {t('projects.largeRepo.remeasureError', { code: remeasure.errorCode })}
                </span>
              )}
            </dd>
          </div>
        )}
        {children}
      </dl>
    </Card>
  );
}
