// Màn Workflows, chỉ đọc (F05 R1, §4 Phase 2; T-05-04). Sidebar: ô đổi project của màn (F16 R5, `useScreenProject` —
// không đổi project đang chọn) + danh sách nhóm theo nguồn. Workflow đang xem lưu ở `ui.workflows.workflow` qua khung
// (F16 R4). Chưa có project nào vẫn hiện nhóm built-in (Owner chốt 2026-12-22, plan F05 câu 2), không dùng `NoProjectGate`.
// Chọn workflow → khung xem trước (R5, `StepsPreview`); màn không có nút Lưu / Nhân bản / Dry-run (AC-05-15).
import type { WorkflowSummary } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { ScreenSidebar, useScreenExtra } from '../../shell/context.tsx';
import { ScreenProjectSwitcher } from '../../shell/screen-project/ScreenProjectSwitcher.tsx';
import { useProjectList, useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import { workflowKey } from './model.ts';
import { StepsPreview } from './StepsPreview.tsx';
import { useWorkflowCatalog } from './useWorkflowCatalog.ts';
import { WorkflowList } from './WorkflowList.tsx';
import './workflows.css';

function Selected({ w, projectName, projectId }: { w: WorkflowSummary; projectName: string | null; projectId: string | null }) {
  const { t } = useTranslation('f05');
  const source = w.source === 'project' ? t('group.project', { name: projectName ?? t('group.projectUnknown') }) : t(`group.${w.source}`);
  return (
    <article className="wf-selected" aria-labelledby="wf-selected-title">
      <h2 id="wf-selected-title">
        <bdi>{visibleName(w.title)}</bdi>
      </h2>
      <p className="wf-item-meta">
        <code>{w.id}</code> · {source} · {t('row.steps', { count: w.stepCount })}
      </p>
      {w.description !== null && w.description !== '' && (
        <p>
          <bdi>{visibleCode(w.description)}</bdi>
        </p>
      )}
      <StepsPreview workflow={w} projectId={projectId} />
    </article>
  );
}

export default function WorkflowsScreen() {
  const { t } = useTranslation('f05');
  const { projectId } = useScreenProject();
  const projects = useProjectList();
  const [extra, setExtra] = useScreenExtra('workflows');
  const catalog = useWorkflowCatalog(projectId);
  const projectName = projects?.find((p) => p.id === projectId)?.name ?? null;
  const chosen = extra.workflow ?? null;
  // Project đọc lỗi → danh sách đã đọc lại không kèm project; xem trước theo cùng cách để built-in vẫn xem được.
  const previewProjectId = catalog.projectError ? null : projectId;
  const selected = chosen ? catalog.items?.find((w) => workflowKey(w) === workflowKey(chosen)) : undefined;

  return (
    <section className="wf-screen" aria-labelledby="workflows-title">
      <h1 id="workflows-title" className="wf-title">
        {t('f16:screen.workflows')}
      </h1>
      <ScreenSidebar>
        <div className="wf-sidebar">
          <ScreenProjectSwitcher />
          {catalog.items ? (
            <WorkflowList
              items={catalog.items}
              project={projectId === null ? null : { id: projectId, name: projectName }}
              projectError={catalog.projectError}
              skipped={catalog.skipped}
              selectedKey={chosen ? workflowKey(chosen) : null}
              onSelect={(w) => setExtra({ workflow: { source: w.source, id: w.id } })}
              onRetry={catalog.retry}
            />
          ) : catalog.error ? (
            <p className="wf-error" role="alert">
              {t('list.loadFailed', { code: toApiError(catalog.error).code })}{' '}
              <button type="button" onClick={catalog.retry}>
                {t('list.retry')}
              </button>
            </p>
          ) : (
            <p role="status">{t('common:status.loading')}</p>
          )}
        </div>
      </ScreenSidebar>
      <div className="wf-main">{selected ? <Selected w={selected} projectName={projectName} projectId={previewProjectId} /> : <p className="wf-hint">{t('main.pick')}</p>}</div>
    </section>
  );
}
