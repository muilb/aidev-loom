// Chi tiết project theo tab (F12 R23). Phase 1: Tổng quan; Agent (T-12-29); Repo lớn (T-12-32); Bảo mật (T-12-30); Ràng buộc nhóm (T-12-28);
// Workflows (T-12-48); Checks (T-12-31); Memory (T-12-33).
// Radix Tabs: mũi tên trái / phải đổi tab, Tab vào nội dung (NFR-09).
import { PROJECT_TABS, type Project } from '@aidev/contracts';
import { Tabs } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { useShell } from '../../shell/context.tsx';
import { openProjectWindowFn } from '../../shell/window-bridge.ts';
import { AgentTab } from './AgentTab.tsx';
import { ChecksTab } from './ChecksTab.tsx';
import { useFreshProject } from './hooks.ts';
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
  const project = useFreshProject(listed);
  const trust = project.trust.state;
  const openWindow = openProjectWindowFn(useShell());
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
        sub={<code>{project.path}</code>}
        actions={
          openWindow && (
            <button type="button" className="sh-btn" onClick={() => openWindow(project.id)}>
              {t('projects.openWindow')}
            </button>
          )
        }
      />
      <HealthNotes project={project} />
      <Tabs.Root value={tab} onValueChange={(v) => onTabChange(v as ProjectTab)}>
        <Tabs.List className="pj-tabs" aria-label={t('projects.tabsLabel')}>
          {PROJECT_TABS.map((id) => (
            <Tabs.Trigger key={id} value={id} className="pj-tab">
              {t(`projects.tab.${id}`)}
              <UnsavedMark prefix={`projects/${project.id}/${id}`} />
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {PROJECT_TABS.map((id) => (
          <Tabs.Content key={id} value={id} className="pj-tab-content">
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
              <AgentTab key={project.id} project={project} />
            )}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}
