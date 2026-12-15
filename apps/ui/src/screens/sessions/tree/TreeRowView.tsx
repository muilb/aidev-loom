// Một dòng của cây session (F01 R1–R6, R11). Trạng thái = ký hiệu + tên đọc cho trình đọc màn hình (NFR-09);
// màu chỉ bổ trợ. Session cha có con cần người → chấm cam phụ ở cuối dòng (F01 R6).
import type { Id, SessionNode } from '@aidev/contracts';
import type { TFunction } from 'i18next';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';
import { STATE_LABEL, STATE_SYMBOL, displayState, queueReasonText } from '../common/status.ts';
import { healthIssues, type TreeRow } from './model.ts';

export interface TreeActions {
  onOpenSession(node: SessionNode, projectId: Id | null): void;
  onOpenChats(): void;
  onToggleProject(projectId: Id): void;
  onSelectProject(projectId: Id): void;
  onLoadMore(projectId: Id | null): void;
  onAddProject(): void;
  onNewSession(projectId: Id): void;
  onOpenProjectSettings(projectId: Id): void;
}

const HEALTH_LABEL = {
  trustRequired: tKey('f01:health.trustRequired'),
  requiresUpdate: tKey('f01:health.requiresUpdate'),
  fetchStale: tKey('f01:health.fetchStale'),
  identityMissing: tKey('f01:health.identityMissing'),
} as const;

/**
 * Lý do `failed` (F01 §6 `stateReason?`, `resumable`; cùng nhãn với chip của header F03 R1). Trường vắng = engine
 * chưa điền → không hiện gì, không đoán (`resumable` còn optional tới khi B / A điền).
 */
function failText(t: TFunction, node: SessionNode): string | null {
  const parts = [node.stateReason ? t(`f03:failReason.${node.stateReason}`) : null, node.resumable === true ? t('tree.resumable') : null];
  const text = parts.filter(Boolean).join(' · ');
  return text === '' ? null : text;
}

function SessionLabel({ node }: { node: SessionNode }) {
  const { t } = useTranslation('f01');
  const ds = displayState(node);
  const time = (ts: number) => new Date(ts).toLocaleTimeString();
  const reason = node.state === 'queued' && node.queueReason ? queueReasonText(t, node.queueReason, time) : node.state === 'failed' ? failText(t, node) : null;
  const tip = [node.title, node.workflowTitle, reason].filter(Boolean).join('\n');
  return (
    <span className={`st-session state-${ds}`} title={tip}>
      <span className="state-symbol" aria-hidden="true">
        {STATE_SYMBOL[ds]}
      </span>
      <span className="visually-hidden">{t(STATE_LABEL[ds])}:</span>{' '}
      <span className="st-label">{node.title}</span>
      {reason !== null && <span className="visually-hidden"> ({reason})</span>}
      {node.needsYouDescendant && (
        <span className="st-child-dot" title={t('tree.childNeedsYou')}>
          <span aria-hidden="true">●</span>
          <span className="visually-hidden">{t('tree.childNeedsYou')}</span>
        </span>
      )}
    </span>
  );
}

function ProjectLabel({ row, actions }: { row: Extract<TreeRow, { kind: 'project' }>; actions: TreeActions }) {
  const { t } = useTranslation('f01');
  const issues = healthIssues(row.health);
  const id = row.project.id;
  return (
    <span className="st-project">
      <span aria-hidden="true">{row.expanded ? '▾' : '▸'}</span>
      <span className="st-label" title={row.project.path}>
        {row.project.name}
      </span>
      {issues.length > 0 && (
        <span className="st-badge" title={issues.map((k) => t(HEALTH_LABEL[k])).join('\n')}>
          <span aria-hidden="true">⚠</span>
          <span className="visually-hidden">{issues.map((k) => t(HEALTH_LABEL[k])).join(', ')}</span>
        </span>
      )}
      <span className="st-hover-actions">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('tree.projectSettings', { name: row.project.name })}
          title={t('tree.projectSettings', { name: row.project.name })}
          onClick={(e) => {
            e.stopPropagation();
            actions.onOpenProjectSettings(id);
          }}
        >
          <span aria-hidden="true">⚙</span>
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('tree.newSessionIn', { name: row.project.name })}
          title={t('tree.newSessionIn', { name: row.project.name })}
          onClick={(e) => {
            e.stopPropagation();
            actions.onNewSession(id);
          }}
        >
          <span aria-hidden="true">+</span>
        </button>
      </span>
    </span>
  );
}

export const TreeRowView = memo(function TreeRowView({ row, actions }: { row: TreeRow; actions: TreeActions }) {
  const { t } = useTranslation('f01');
  switch (row.kind) {
    case 'chats':
      return (
        <span className="st-chats">
          {t('tree.chats')} <span className="st-count">{row.count}</span>
        </span>
      );
    case 'session':
      return <SessionLabel node={row.node} />;
    case 'project':
      return <ProjectLabel row={row} actions={actions} />;
    case 'more':
      return <span className="st-more">{t('tree.more')}</span>;
    case 'emptyProject':
      return <span className="st-empty">{t('tree.emptyProject')}</span>;
    case 'addProject':
      return <span className="st-add">{t('tree.addProject')}</span>;
  }
});

/** Hành động khi kích hoạt một dòng (bấm / Enter). */
export function activateRow(row: TreeRow, a: TreeActions): void {
  switch (row.kind) {
    case 'chats':
      return a.onOpenChats();
    case 'session':
      return a.onOpenSession(row.node, row.projectId);
    case 'project':
      a.onSelectProject(row.project.id);
      return a.onToggleProject(row.project.id);
    case 'more':
      return a.onLoadMore(row.projectId);
    case 'addProject':
      return a.onAddProject();
    case 'emptyProject':
      return;
  }
}
