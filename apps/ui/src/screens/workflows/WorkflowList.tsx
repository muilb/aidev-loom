// Sidebar màn Workflows (F05 R1; T-05-04): nhóm theo nguồn (`built-in` / `của tôi` / `project:<tên>`), mỗi dòng tiêu đề,
// id, mô tả, số bước, nhãn "ghi đè" kèm cảnh báo (AC-05-08). Lỗi đọc project và file bị bỏ qua chỉ báo ở nhóm project. Tên, id, mô tả là
// chữ của repo: hiện như dữ liệu (React escape, ký tự vô hình thành dạng thấy được), `<bdi>` để chữ RTL không đảo dòng.
// Chữ tạm tới khi session chạy được workflow của project (T-05-13): nhóm project chỉ để xem, session mới vẫn chạy bản built-in.
// `WorkflowRows` dùng chung với tab Workflows của project (F12 R23, T-12-48).
import type { WorkflowSkipped, WorkflowSource, WorkflowSummary } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import { counterpart, groupBySource, workflowKey, type WorkflowGroup } from './model.ts';
import { SkippedFiles } from './SkippedFiles.tsx';

export interface WorkflowListProps {
  items: readonly WorkflowSummary[];
  /** Project của màn; null = không có nhóm project. */
  project: { id: string; name: string | null } | null;
  projectError: unknown;
  /** File workflow của project bị bỏ qua (02 §3.9b). */
  skipped: readonly WorkflowSkipped[];
  selectedKey: string | null;
  onSelect(w: WorkflowSummary): void;
  onRetry(): void;
}

function useSourceName(project: WorkflowListProps['project']) {
  const { t } = useTranslation('f05');
  return (source: WorkflowSource) =>
    source === 'project' ? t('group.project', { name: project?.name ?? t('group.projectUnknown') }) : t(`group.${source}`);
}

function Row({ w, all, selected, onSelect, sourceName }: { w: WorkflowSummary; all: readonly WorkflowSummary[]; selected: boolean; onSelect(): void; sourceName(s: WorkflowSource): string }) {
  const { t } = useTranslation('f05');
  const other = counterpart(w, all);
  const warning = !w.overridden ? null : w.effective ? t('row.overrides', { source: other ? sourceName(other) : '' }) : t('row.shadowed', { source: other ? sourceName(other) : '' });
  return (
    <li>
      <button type="button" className="wf-item" aria-current={selected ? 'true' : undefined} data-shadowed={w.effective ? undefined : 'true'} onClick={onSelect}>
        <span className="wf-item-title">
          <bdi>{visibleName(w.title)}</bdi>
          {w.overridden && <span className="wf-badge">{t('row.overridden')}</span>}
        </span>
        <span className="wf-item-meta">
          <code>{w.id}</code> · {t('row.steps', { count: w.stepCount })}
        </span>
        {w.description !== null && w.description !== '' && (
          <span className="wf-item-desc">
            <bdi>{visibleCode(w.description)}</bdi>
          </span>
        )}
        {warning !== null && <span className="wf-item-warn">⚠ {warning}</span>}
      </button>
    </li>
  );
}

export interface WorkflowRowsProps extends Pick<WorkflowListProps, 'project' | 'selectedKey' | 'onSelect'> {
  /** Các dòng hiện ra. */
  items: readonly WorkflowSummary[];
  /** Cả danh sách engine trả: tìm dòng kia của cặp "ghi đè" (AC-05-08). */
  all: readonly WorkflowSummary[];
}

export function WorkflowRows({ items, all, project, selectedKey, onSelect }: WorkflowRowsProps) {
  const sourceName = useSourceName(project);
  return (
    <ul>
      {items.map((w) => (
        <Row key={workflowKey(w)} w={w} all={all} selected={selectedKey === workflowKey(w)} onSelect={() => onSelect(w)} sourceName={sourceName} />
      ))}
    </ul>
  );
}

function Group({ group, props, sourceName }: { group: WorkflowGroup; props: WorkflowListProps; sourceName(s: WorkflowSource): string }) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <section className="wf-group" aria-labelledby={id}>
      <h2 id={id}>{sourceName(group.source)}</h2>
      {group.source === 'project' && <p className="wf-hint">{t('list.projectViewOnly')}</p>}
      {group.source === 'project' && <SkippedFiles key={props.project?.id} files={props.skipped} />}
      <WorkflowRows items={group.items} all={props.items} project={props.project} selectedKey={props.selectedKey} onSelect={props.onSelect} />
    </section>
  );
}

/** Nhóm project khi không có dòng nào: lỗi đọc (kèm Thử lại), chỉ có file bị bỏ qua, hoặc project chưa có workflow riêng. */
function EmptyProjectGroup(props: WorkflowListProps & { sourceName(s: WorkflowSource): string }) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <section className="wf-group" aria-labelledby={id}>
      <h2 id={id}>{props.sourceName('project')}</h2>
      {props.projectError ? (
        <p className="wf-error" role="alert">
          {t('list.projectFailed', { code: toApiError(props.projectError).code })}{' '}
          <button type="button" onClick={props.onRetry}>
            {t('list.retry')}
          </button>
        </p>
      ) : props.skipped.length > 0 ? (
        <SkippedFiles key={props.project?.id} files={props.skipped} />
      ) : (
        <p className="wf-hint">{t('list.projectEmpty')}</p>
      )}
    </section>
  );
}

export function WorkflowList(props: WorkflowListProps) {
  const sourceName = useSourceName(props.project);
  const groups = groupBySource(props.items);
  const hasProjectRows = groups.some((g) => g.source === 'project');
  return (
    <div className="wf-list">
      {groups.map((g) => (
        <Group key={g.source} group={g} props={props} sourceName={sourceName} />
      ))}
      {props.project !== null && (!hasProjectRows || Boolean(props.projectError)) && <EmptyProjectGroup {...props} sourceName={sourceName} />}
    </div>
  );
}
