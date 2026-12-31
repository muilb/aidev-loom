// Màn Workflows (F05 R1, R2, §5; T-05-04, T-05-28). Sidebar: ô đổi project của màn (F16 R5, `useScreenProject` — không đổi project đang
// chọn) + danh sách nhóm theo nguồn. Workflow đang xem lưu ở `ui.workflows.workflow` qua khung (F16 R4). Chưa có project nào vẫn hiện nhóm
// built-in (Owner chốt 2026-12-22, plan F05 câu 2), không dùng `NoProjectGate`. Built-in và project chỉ xem (`ReadOnlyWorkflow`); của tôi
// thì soạn (`editor/MyWorkflow`), kể cả bản nháp chưa có file: bản nháp được mở theo khoá của nó, như một dòng nguồn `user`.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { toApiError } from '../../engine/transport.ts';
import { ScreenSidebar, useScreenExtra } from '../../shell/context.tsx';
import { ScreenProjectSwitcher } from '../../shell/screen-project/ScreenProjectSwitcher.tsx';
import { useProjectList, useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { AskAiButton } from './ai-draft/AskAiButton.tsx';
import { useDraftArrival } from './ai-draft/useDraftArrival.ts';
import { openErrorText } from './ai-draft/useOpenDraft.ts';
import { useFreshWorkflows } from './editor/disk/useFreshWorkflows.ts';
import { MyWorkflow, type Arrival } from './editor/MyWorkflow.tsx';
import { useMyDraftRows } from './editor/my-drafts.ts';
import { useWorkflowsTopic } from './editor/queries.ts';
import { KitImportButton } from './kit/KitImportButton.tsx';
import { workflowKey } from './model.ts';
import { ReadOnlyWorkflow } from './ReadOnlyWorkflow.tsx';
import { useWorkflowCatalog } from './useWorkflowCatalog.ts';
import { WorkflowList } from './WorkflowList.tsx';
import './workflows.css';

/** Workflow đang mở, và việc vừa xảy ra với nó. */
function useOpened() {
  const { t } = useTranslation('f05');
  const [extra, setExtra] = useScreenExtra('workflows');
  const main = useRef<HTMLDivElement>(null);
  const [arrival, setArrival] = useState<{ id: string; why: Arrival } | null>(null);
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  // Sau khi vẽ lại: hộp hỏi còn mở thì giữ focus trong hộp.
  useEffect(() => {
    if (notice !== null) main.current?.focus();
  }, [notice]);
  const chosen = extra.workflow ?? null;
  return {
    main, chosen, notice: notice?.text ?? t('main.pick'),
    arrival: chosen?.source === 'user' && arrival?.id === chosen.id ? arrival.why : undefined,
    pick(workflow: NonNullable<typeof chosen>) {
      setArrival(null);
      setNotice(null);
      setExtra({ workflow });
    },
    openMine(id: string, why: Arrival) {
      setArrival({ id, why });
      setNotice(null);
      setExtra({ workflow: { source: 'user', id } });
    },
    /** Đã xoá hay bỏ bản nháp: khung chính báo kết quả và nhận focus. */
    gone(message: string) {
      setNotice({ text: message });
      setExtra({ workflow: null });
    },
  };
}

export default function WorkflowsScreen() {
  const { t } = useTranslation('f05');
  const { projectId } = useScreenProject();
  const projects = useProjectList();
  const catalog = useWorkflowCatalog(projectId);
  const drafts = useMyDraftRows();
  const open = useOpened();
  useWorkflowsTopic();
  useFreshWorkflows();
  const arrivalError = useDraftArrival(projectId);
  const projectName = projects?.find((p) => p.id === projectId)?.name ?? null;
  // Project đọc lỗi → danh sách đã đọc lại không kèm project; xem trước theo cùng cách để built-in vẫn xem được.
  const previewProjectId = catalog.projectError ? null : projectId;
  const key = open.chosen ? workflowKey(open.chosen) : null;
  const selected = catalog.items?.find((w) => workflowKey(w) === key);
  const mine = catalog.items && open.chosen?.source === 'user' && (selected || drafts.some((d) => d.id === open.chosen?.id)) ? open.chosen.id : null;

  return (
    <section className="wf-screen" aria-labelledby="workflows-title">
      <h1 id="workflows-title" className="wf-title">
        {t('f16:screen.workflows')}
      </h1>
      <ScreenSidebar>
        <div className="wf-sidebar">
          <ScreenProjectSwitcher />
          {projectId !== null && <AskAiButton projectId={projectId} />}
          {catalog.items && <KitImportButton projectId={previewProjectId} items={catalog.items} skipped={catalog.skipped} onOpen={(id) => open.pick({ source: 'user', id })} />}
          {catalog.items ? (
            <WorkflowList
              items={catalog.items}
              drafts={drafts}
              project={projectId === null ? null : { id: projectId, name: projectName }}
              projectError={catalog.projectError}
              skipped={catalog.skipped}
              selectedKey={key}
              onSelect={(w) => open.pick({ source: w.source, id: w.id })}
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
      <div ref={open.main} tabIndex={-1} className="wf-main">
        {arrivalError !== null && (
          <p className="wf-error" role="alert">
            {openErrorText(t, arrivalError)}
          </p>
        )}
        <RenderGuard area="main" resetKey={key}>
          {mine !== null ? (
            <MyWorkflow key={mine} id={mine} row={selected} projectId={previewProjectId} arrival={open.arrival} onOpen={open.openMine} onGone={open.gone} />
          ) : selected ? (
            <ReadOnlyWorkflow key={`${previewProjectId ?? ''}:${workflowKey(selected)}`} w={selected} projectName={projectName} projectId={previewProjectId} onCopied={(id) => open.openMine(id, 'copied')} />
          ) : (
            <p className="wf-hint" role="status">
              {open.notice}
            </p>
          )}
        </RenderGuard>
      </div>
    </section>
  );
}
