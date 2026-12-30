// Khung chính khi mở workflow built-in hay của project (F05 R2, R5): chỉ xem, muốn sửa thì Nhân bản. Workflow của project kèm trạng thái
// tin cậy và nút mở màn tin cậy (F12 R2d; T-05-15).
import type { WorkflowSummary } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../sessions/common/visibleText.ts';
import { DryRunButton, ReadOnlyDryRun } from './dry-run/DryRun.tsx';
import { StepsPreview } from './StepsPreview.tsx';
import { WorkflowTrustPanel } from './trust/WorkflowTrustPanel.tsx';
import { WorkflowTrustStatus, useWorkflowTrustEntry } from './trust/WorkflowTrustStatus.tsx';
import { WorkflowHead } from './WorkflowHead.tsx';

export interface ReadOnlyWorkflowProps {
  w: WorkflowSummary;
  projectName: string | null;
  projectId: string | null;
  /** Bản sao vừa tạo. */
  onCopied(id: string): void;
}

export function ReadOnlyWorkflow({ w, projectName, projectId, onCopied }: ReadOnlyWorkflowProps) {
  const { t } = useTranslation('f05');
  const article = useRef<HTMLElement>(null);
  // Màn tin cậy mở thay cho khung xem trước (T-05-15); đóng thì trả focus về khung của workflow.
  const trust = useWorkflowTrustEntry(() => article.current?.focus());
  const [trying, setTrying] = useState(false);
  const source = w.source === 'project' ? t('group.project', { name: projectName ?? t('group.projectUnknown') }) : t(`group.${w.source}`);
  return (
    <article ref={article} tabIndex={-1} className="wf-selected" aria-labelledby="wf-selected-title">
      <WorkflowHead
        title={w.title}
        id={w.id}
        meta={[source, t('row.steps', { count: w.stepCount })]}
        copy={{ id: w.id, source: w.source, title: w.title, projectId }}
        onCopied={onCopied}
        actions={<DryRunButton open={trying} onToggle={setTrying} />}
      />
      {w.description !== null && w.description !== '' && (
        <p>
          <bdi>{visibleCode(w.description)}</bdi>
        </p>
      )}
      {trying && <ReadOnlyDryRun w={w} projectId={projectId} />}
      {trust.target ? (
        <WorkflowTrustPanel target={trust.target} onDone={trust.done} onBack={trust.back} />
      ) : (
        <>
          {w.source === 'project' && projectId !== null && <WorkflowTrustStatus projectId={projectId} id={w.id} onOpen={trust.open} />}
          <StepsPreview workflow={w} projectId={projectId} />
        </>
      )}
    </article>
  );
}
