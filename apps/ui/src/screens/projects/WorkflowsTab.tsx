// Tab Workflows của project (F12 R23; T-12-48), chỉ đọc: các dòng nguồn `project` của `workflow.list` (commit cấu hình), dùng
// lại danh sách của màn Workflows (F05 R1). Chọn một dòng → mở màn Workflows với project này là project của màn và đúng dòng
// đó đang xem (khung xem trước ở đó, F05 R5); chỉ ghi `ui.workflows`, không đổi project đang chọn của app (F16 R5).
// File bị bỏ qua báo như ở màn Workflows (02 §3.9b). Mỗi dòng kèm trạng thái tin cậy và nút mở màn tin cậy ngay trong tab
// (F12 R2d; T-05-15); tin cậy xong thì quay lại danh sách với trạng thái mới.
// Sửa, nhân bản, chạy thử không có ở đây: app không ghi vào repo (F05 R3).
import type { Project, WorkflowSummary } from '@aidev/contracts';
import { useIsFetching } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useScreenExtra, useShell } from '../../shell/context.tsx';
import { SkippedFiles } from '../workflows/SkippedFiles.tsx';
import { catalogKey, useWorkflowCatalog } from '../workflows/useWorkflowCatalog.ts';
import { WorkflowRows } from '../workflows/WorkflowList.tsx';
import { WorkflowTrustPanel } from '../workflows/trust/WorkflowTrustPanel.tsx';
import { WorkflowTrustStatus, useWorkflowTrustEntry } from '../workflows/trust/WorkflowTrustStatus.tsx';
import '../workflows/workflows.css';

const WORKFLOWS_DIR = '.aidev/workflows/';

export function WorkflowsTab({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const shell = useShell();
  const [, setWorkflows] = useScreenExtra('workflows');
  const catalog = useWorkflowCatalog(project.id, { fresh: true });
  // Đọc lại sau lỗi mà cache còn danh sách cũ: query vẫn ở trạng thái lỗi tới khi xong, nên hỏi riêng "đang đọc".
  const reading = useIsFetching({ queryKey: catalogKey(project.id), exact: true }) > 0;
  const panel = useRef<HTMLDivElement>(null);
  const own = catalog.items?.filter((w) => w.source === 'project') ?? [];
  // File hỏng của người dùng (nguồn `user`) báo ở màn Workflows, không phải việc của project.
  const skipped = catalog.skipped.filter((s) => s.source !== 'user');
  const trust = useWorkflowTrustEntry(() => panel.current?.focus());

  const open = (w: WorkflowSummary) => {
    setWorkflows({ projectId: project.id, workflow: { source: w.source, id: w.id } });
    shell.navigate('workflows');
  };
  const retry = () => {
    // Nút Thử lại biến mất trong lúc đọc lại: giữ focus trong tab cho người dùng bàn phím.
    panel.current?.focus();
    catalog.retry();
  };

  if (trust.target) {
    return (
      <div ref={panel} tabIndex={-1} className="wf-group">
        <WorkflowTrustPanel target={trust.target} onDone={trust.done} onBack={trust.back} />
      </div>
    );
  }

  return (
    <div ref={panel} tabIndex={-1} className="wf-group">
      <p className="pj-hint">{t('projects.workflows.intro', { dir: WORKFLOWS_DIR })}</p>
      {catalog.projectError && !reading ? (
        <p className="pj-error" role="alert">
          {t('f05:list.projectFailed', { code: toApiError(catalog.projectError).code })}{' '}
          <button type="button" className="sh-btn" onClick={retry}>
            {t('f05:list.retry')}
          </button>
        </p>
      ) : catalog.projectError || !catalog.items ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : own.length === 0 && skipped.length === 0 ? (
        <>
          <p>{t('f05:list.projectEmpty')}</p>
          <p className="pj-hint">{t('projects.workflows.emptyHint', { dir: WORKFLOWS_DIR })}</p>
        </>
      ) : (
        <>
          <SkippedFiles key={project.id} files={skipped} />
          {own.length > 0 && (
            <WorkflowRows
              items={own}
              all={catalog.items}
              project={project}
              selectedKey={null}
              onSelect={open}
              extra={(w) => <WorkflowTrustStatus projectId={project.id} id={w.id} onOpen={trust.open} />}
            />
          )}
        </>
      )}
    </div>
  );
}
