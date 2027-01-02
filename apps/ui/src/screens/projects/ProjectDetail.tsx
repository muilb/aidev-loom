// Chi tiết project theo tab (F12 R23). Phase 1: Tổng quan; Agent (T-12-29); Repo lớn (T-12-32); Bảo mật (T-12-30); Ràng buộc nhóm (T-12-28);
// Workflows (T-12-48); Checks (T-12-31); Memory (T-12-33).
// Danh mục tab dọc cạnh nội dung (Radix Tabs: mũi tên lên / xuống đổi tab, Tab vào nội dung, NFR-09). Sidebar là lớp phủ
// (F16 R15) thì danh mục thành ô chọn "Mục"; nội dung tab vẫn là cùng một cây nên đổi cỡ cửa sổ không mất gì đang xem.
import { PROJECT_TABS, type Project } from '@aidev/contracts';
import { Tabs } from 'radix-ui';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { dateTimeFormat } from '../../i18n/day.ts';
import { useShell } from '../../shell/context.tsx';
import { useDraftsIn } from '../../shell/drafts.ts';
import { openProjectWindowFn } from '../../shell/window-bridge.ts';
import { AgentTab } from './AgentTab.tsx';
import { ChecksTab } from './ChecksTab.tsx';
import { type HealthRead, useFreshProject, useLateBaseNotice } from './hooks.ts';
import { PHASE1_TABS, healthInfos, type ProjectTab } from './model.ts';
import { LargeRepoTab } from './LargeRepoTab.tsx';
import { MemoryTab } from './MemoryTab.tsx';
import { OverviewTab } from './OverviewTab.tsx';
import type { PickFolder } from './ReadAllow.tsx';
import { SecurityTab } from './SecurityTab.tsx';
import { TeamTab } from './TeamTab.tsx';
import { WorkflowsTab } from './WorkflowsTab.tsx';

/** Giải thích badge không có chỗ riêng trong tab (R22): việc cần làm, hiện ở mọi tab. */
function HealthNotes({ project: { health } }: { project: Project }) {
  const { t } = useTranslation('f12');
  return (
    <>
      {health.requiresUpdate && (
        <p className="pj-warn" role="note">
          <span aria-hidden="true">{t('projects.warnIcon')}</span> {t('projects.note.requiresUpdate')}
        </p>
      )}
      {healthInfos(health).map((i) => (
        <p key={i.key} role="note">
          <span aria-hidden="true">{t('projects.infoIcon')}</span> {t(`projects.note.${i.key}`)}
        </p>
      ))}
    </>
  );
}

/** Badge và lời nhắc đang hiện là bản cũ: đang đọc lại, hay đọc lại không được. Đọc xong thì không cần nói gì. */
function HealthReading({ reading, readAt, errorCode }: HealthRead) {
  const { t, i18n } = useTranslation('f12');
  return (
    <span>
      {reading ? t('projects.healthRead.reading') : errorCode && <span role="alert">{t('projects.healthRead.failed', { code: errorCode })}</span>}
      {(reading || errorCode) && readAt !== null && (
        <>
          {' '}
          {t('projects.healthRead.at')} <time dateTime={new Date(readAt).toISOString()}>{dateTimeFormat(i18n.language).format(readAt)}</time>.
        </>
      )}
    </span>
  );
}

/** Tab còn bản nháp, cạnh ô chọn: ô chọn chỉ hiện tab đang mở nên phải ghi rõ tên tab nào chưa lưu. */
function UnsavedTab({ projectId, id }: { projectId: string; id: ProjectTab }) {
  const { t } = useTranslation('f12');
  const prefix = `projects/${projectId}/${id}`;
  if (useDraftsIn(prefix) === 0) return null;
  return (
    <span>
      {t(`projects.tab.${id}`)}
      <UnsavedMark prefix={prefix} />
    </span>
  );
}

function TabSelect({ project, tab, onTabChange }: Pick<ProjectDetailProps, 'project' | 'tab' | 'onTabChange'>) {
  const { t } = useTranslation('f12');
  const id = useId();
  return (
    <div className="sh-field pj-tab-select">
      <label htmlFor={id}>{t('projects.tabSelect')}</label>
      <select id={id} className="sh-input" value={tab} onChange={(e) => onTabChange(e.target.value as ProjectTab)}>
        {PROJECT_TABS.map((x) => (
          <option key={x} value={x}>
            {t(`projects.tab.${x}`)}
          </option>
        ))}
      </select>
      {PROJECT_TABS.map((x) => (
        <UnsavedTab key={x} projectId={project.id} id={x} />
      ))}
    </div>
  );
}

export interface ProjectDetailProps {
  project: Project;
  tab: ProjectTab;
  /** Hộp thoại chọn thư mục của desktop (tab Bảo mật: `readAllow`). */
  pickFolder: PickFolder;
  onTabChange(tab: ProjectTab): void;
  onRemoved(): void;
}

export function ProjectDetail({ project: listed, tab, pickFolder, onTabChange, onRemoved }: ProjectDetailProps) {
  const { t } = useTranslation('f12');
  const { project, health } = useFreshProject(listed);
  useLateBaseNotice(listed);
  const trust = project.trust.state;
  const shell = useShell();
  const openWindow = openProjectWindowFn(shell);
  const wide = shell.layout === 'wide';
  return (
    <section className="pj-detail" aria-labelledby="pj-detail-title">
      <ScreenHead
        id="pj-detail-title"
        level={2}
        title={project.name}
        badge={
          <span className="sh-badge" data-tone={trust === 'trusted' ? 'ok' : 'warn'}>
            {t(trust === 'needs_retrust' ? 'projects.health.needsRetrust' : `projects.overview.trustState.${trust}`)}
          </span>
        }
        sub={
          <>
            <code>{project.path}</code> <HealthReading {...health} />
          </>
        }
        actions={
          openWindow && (
            <button type="button" className="sh-btn" onClick={() => openWindow(project.id)}>
              {t('projects.openWindow')}
            </button>
          )
        }
      />
      <HealthNotes project={project} />
      <Tabs.Root className="pj-body" data-nav={wide ? 'list' : 'select'} orientation="vertical" value={tab} onValueChange={(v) => onTabChange(v as ProjectTab)}>
        {wide ? (
          <Tabs.List className="sh-nav" aria-label={t('projects.tabsLabel')}>
            {PROJECT_TABS.map((id) => (
              <Tabs.Trigger key={id} value={id} className="sh-nav-item">
                {t(`projects.tab.${id}`)}
                <UnsavedMark prefix={`projects/${project.id}/${id}`} />
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        ) : (
          <TabSelect project={project} tab={tab} onTabChange={onTabChange} />
        )}
        {PROJECT_TABS.map((id) => (
          <Tabs.Content key={id} value={id} className="pj-tab-content" {...(wide ? {} : { role: 'region', 'aria-labelledby': undefined, 'aria-label': t(`projects.tab.${id}`) })}>
            <RenderGuard area="main">
              {!PHASE1_TABS.has(id) ? (
                <p className="pj-hint">{t('common:placeholder.laterPhase')}</p>
              ) : id === 'overview' ? (
                <OverviewTab project={project} onRemoved={onRemoved} />
              ) : id === 'large-repo' ? (
                <LargeRepoTab project={project} />
              ) : id === 'security' ? (
                <SecurityTab key={project.id} project={project} pickFolder={pickFolder} />
              ) : id === 'team' ? (
                <TeamTab key={project.id} project={project} />
              ) : id === 'checks' ? (
                <ChecksTab key={project.id} project={project} onTabChange={onTabChange} />
              ) : id === 'workflows' ? (
                <WorkflowsTab project={project} />
              ) : id === 'memory' ? (
                <MemoryTab key={project.id} project={project} />
              ) : (
                <AgentTab key={project.id} project={project} onTabChange={onTabChange} />
              )}
            </RenderGuard>
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}
