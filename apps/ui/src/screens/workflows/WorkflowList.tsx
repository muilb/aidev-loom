// Sidebar màn Workflows (F05 R1; T-05-04): nhóm theo nguồn (`built-in` / `của tôi` / `project:<tên>`), mỗi dòng tiêu đề,
// id, mô tả, số bước, nhãn "ghi đè" kèm cảnh báo (AC-05-08). Nhóm của tôi có thêm bản nháp chưa có file và dấu "chưa lưu" (T-05-28). File bị bỏ qua báo ở
// nhóm của nguồn đó, lỗi đọc project ở nhóm project. Tên, id, mô tả là
// chữ của repo: hiện như dữ liệu (React escape, ký tự vô hình thành dạng thấy được), `<bdi>` để chữ RTL không đảo dòng.
// `WorkflowRows` dùng chung với tab Workflows của project (F12 R23, T-12-48).
import type { WorkflowSkipped, WorkflowSource, WorkflowSummary } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import { myDraftKey, type MyDraftRow } from './editor/my-drafts.ts';
import { counterpart, groupBySource, workflowKey } from './model.ts';
import { SkippedFiles } from './SkippedFiles.tsx';

export interface WorkflowListProps {
  items: readonly WorkflowSummary[];
  /** Bản nháp của workflow của tôi. */
  drafts: readonly MyDraftRow[];
  /** Project của màn; null = không có nhóm project. */
  project: { id: string; name: string | null } | null;
  projectError: unknown;
  /** File workflow của người dùng và của project bị bỏ qua (02 §3.9b). */
  skipped: readonly WorkflowSkipped[];
  selectedKey: string | null;
  onSelect(w: Pick<WorkflowSummary, 'source' | 'id'>): void;
  onRetry(): void;
}

function useSourceName(project: WorkflowListProps['project']) {
  const { t } = useTranslation('f05');
  return (source: WorkflowSource) =>
    source === 'project' ? t('group.project', { name: project?.name ?? t('group.projectUnknown') }) : t(`group.${source}`);
}

function Row({ w, all, selected, onSelect, sourceName, extra }: { w: WorkflowSummary; all: readonly WorkflowSummary[]; selected: boolean; onSelect(): void; sourceName(s: WorkflowSource): string; extra?: ReactNode }) {
  const { t } = useTranslation('f05');
  const other = counterpart(w, all);
  const warning = !w.overridden ? null : w.effective ? t('row.overrides', { source: other ? sourceName(other) : '' }) : t('row.shadowed', { source: other ? sourceName(other) : '' });
  return (
    <li>
      <button type="button" className="wf-item" aria-current={selected ? 'true' : undefined} data-shadowed={w.effective ? undefined : 'true'} onClick={onSelect}>
        <span className="wf-item-title">
          <bdi>{visibleName(w.title)}</bdi>
          {w.overridden && <span className="wf-badge">{t('row.overridden')}</span>}
          {w.source === 'user' && <UnsavedMark prefix={myDraftKey(w.id)} />}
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
      {extra}
    </li>
  );
}

export interface WorkflowRowsProps extends Pick<WorkflowListProps, 'project' | 'selectedKey'> {
  onSelect(w: WorkflowSummary): void;
  /** Các dòng hiện ra. */
  items: readonly WorkflowSummary[];
  /** Cả danh sách engine trả: tìm dòng kia của cặp "ghi đè" (AC-05-08). */
  all: readonly WorkflowSummary[];
  /** Phần thêm dưới nút của dòng, ngoài nút (tab Workflows của project: trạng thái tin cậy, T-05-15). */
  extra?(w: WorkflowSummary): ReactNode;
}

export function WorkflowRows({ items, all, project, selectedKey, onSelect, extra }: WorkflowRowsProps) {
  const sourceName = useSourceName(project);
  return (
    <ul>
      {items.map((w) => (
        <Row key={workflowKey(w)} w={w} all={all} selected={selectedKey === workflowKey(w)} onSelect={() => onSelect(w)} sourceName={sourceName} extra={extra?.(w)} />
      ))}
    </ul>
  );
}

interface GroupProps {
  title: string;
  children: ReactNode;
}

function Group({ title, children }: GroupProps) {
  const id = useId();
  return (
    <section className="wf-group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

/** Bản nháp chưa có file: bản sao vừa tạo, hoặc file bị xoá ngoài app khi đang sửa dở. */
function DraftRow({ d, selected, onSelect }: { d: MyDraftRow; selected: boolean; onSelect(): void }) {
  return (
    <li>
      <button type="button" className="wf-item" aria-current={selected ? 'true' : undefined} onClick={onSelect}>
        <span className="wf-item-title">
          <bdi>{visibleName(d.title)}</bdi>
          <UnsavedMark prefix={myDraftKey(d.id)} />
        </span>
        <span className="wf-item-meta">
          <code>
            <bdi>{visibleName(d.typedId)}</bdi>
          </code>
        </span>
      </button>
    </li>
  );
}

function MyGroup({ rows, props, title }: { rows: ReactNode; props: WorkflowListProps; title: string }) {
  const { t } = useTranslation('f05');
  const skipped = props.skipped.filter((s) => s.source === 'user');
  const drafts = props.drafts.filter((d) => !props.items.some((w) => w.source === 'user' && w.id === d.id));
  return (
    <Group title={title}>
      <SkippedFiles files={skipped} />
      {rows}
      {drafts.length > 0 && (
        <ul>
          {drafts.map((d) => (
            <DraftRow key={d.id} d={d} selected={props.selectedKey === workflowKey({ source: 'user', id: d.id })} onSelect={() => props.onSelect({ source: 'user', id: d.id })} />
          ))}
        </ul>
      )}
      {rows === null && drafts.length === 0 && skipped.length === 0 && <p className="wf-hint">{t('list.mineEmpty')}</p>}
    </Group>
  );
}

/** Lỗi đọc (kèm Thử lại), các dòng, file bị bỏ qua, hoặc project chưa có workflow riêng. */
function ProjectGroup({ rows, props, title }: { rows: ReactNode; props: WorkflowListProps; title: string }) {
  const { t } = useTranslation('f05');
  const skipped = props.skipped.filter((s) => s.source !== 'user');
  if (props.projectError) {
    return (
      <Group title={title}>
        <p className="wf-error" role="alert">
          {t('list.projectFailed', { code: toApiError(props.projectError).code })}{' '}
          <button type="button" onClick={props.onRetry}>
            {t('list.retry')}
          </button>
        </p>
      </Group>
    );
  }
  return (
    <Group title={title}>
      <SkippedFiles key={props.project?.id} files={skipped} />
      {rows ?? (skipped.length === 0 && <p className="wf-hint">{t('list.projectEmpty')}</p>)}
    </Group>
  );
}

export function WorkflowList(props: WorkflowListProps) {
  const sourceName = useSourceName(props.project);
  const groups = groupBySource(props.items);
  const rows = (source: WorkflowSource) => {
    const items = groups.find((g) => g.source === source)?.items;
    return items === undefined ? null : <WorkflowRows items={items} all={props.items} project={props.project} selectedKey={props.selectedKey} onSelect={props.onSelect} />;
  };
  return (
    <div className="wf-list">
      {rows('built-in') && <Group title={sourceName('built-in')}>{rows('built-in')}</Group>}
      <MyGroup rows={rows('user')} props={props} title={sourceName('user')} />
      {props.project !== null && <ProjectGroup rows={rows('project')} props={props} title={sourceName('project')} />}
    </div>
  );
}
