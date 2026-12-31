// Đầu trang của workflow đang mở (F05 R1, R2; T-05-28): tên, `id`, nguồn, số bước, và nút Nhân bản, Xuất YAML có ở mọi nguồn.
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { ExportButton, ExportStatus } from './export/ExportWorkflow.tsx';
import { useExportWorkflow } from './export/useExportWorkflow.ts';
import { useDuplicate, type DuplicateTarget } from './editor/useDuplicate.ts';

export interface WorkflowHeadProps {
  title: string;
  id: string;
  /** Các mục sau `id`: nguồn, số bước. */
  meta: readonly string[];
  badge?: ReactNode;
  copy: DuplicateTarget;
  onCopied(id: string): void;
  /** Đã có file để xuất (T-05-30); sai = bản nháp chưa lưu lần nào. */
  exportable?: boolean;
  /** Nút thêm sau Nhân bản. */
  actions?: ReactNode;
}

export function WorkflowHead({ title, id, meta, badge, copy, onCopied, exportable = true, actions }: WorkflowHeadProps) {
  const { t } = useTranslation('f05');
  const { duplicate, error } = useDuplicate(onCopied);
  const exporting = useExportWorkflow({ id: copy.id, source: copy.source, projectId: copy.projectId, editing: copy.text !== undefined });
  return (
    <>
      <ScreenHead
        level={2}
        id="wf-selected-title"
        title={<bdi>{visibleName(title)}</bdi>}
        badge={badge}
        sub={
          <>
            <code>
              <bdi>{visibleName(id)}</bdi>
            </code>
            {meta.map((m) => (
              <Fragment key={m}> · {m}</Fragment>
            ))}
          </>
        }
        actions={
          <>
            <button type="button" className="sh-btn" onClick={() => duplicate(copy)}>
              {t('mine.duplicate')}
            </button>
            {exportable && <ExportButton state={exporting} />}
            {actions}
          </>
        }
      />
      {error !== null && (
        <p className="wf-error" role="alert">
          {error}
        </p>
      )}
      <ExportStatus state={exporting} />
    </>
  );
}
