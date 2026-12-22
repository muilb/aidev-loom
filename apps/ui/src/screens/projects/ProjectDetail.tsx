// Chi tiết project theo tab (F12 R23). Phase 1: Tổng quan + Agent; Repo lớn (T-12-32); Bảo mật (T-12-30); Ràng buộc nhóm (T-12-28);
// Workflows (T-12-48); tab khác hiện "có ở phase sau".
// Radix Tabs: mũi tên trái / phải đổi tab, Tab vào nội dung (NFR-09).
import { PROJECT_TABS, type Project } from '@aidev/contracts';
import { Tabs } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useFreshProject, useResolve } from './hooks.ts';
import { PHASE1_TABS, healthInfos, type ProjectTab } from './model.ts';
import { LargeRepoTab } from './LargeRepoTab.tsx';
import { OverviewTab } from './OverviewTab.tsx';
import type { PickFolder } from './ReadAllow.tsx';
import { ResolveList } from './ResolveList.tsx';
import { SecurityTab } from './SecurityTab.tsx';
import { TeamTab } from './TeamTab.tsx';
import { WorkflowsTab } from './WorkflowsTab.tsx';

function AgentTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const resolve = useResolve(projectId);
  return (
    <div>
      <p className="pj-hint">{t('projects.agent.intro')}</p>
      {resolve.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : resolve.isError ? (
        <p className="pj-error" role="alert">
          {t('projects.loadError', { code: toApiError(resolve.error).code })}
        </p>
      ) : (
        <ResolveList roles={resolve.data.roles} />
      )}
      <p className="pj-hint">{t('projects.agent.overrideLater')}</p>
    </div>
  );
}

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
  return (
    <section className="pj-detail" aria-labelledby="pj-detail-title">
      <h2 id="pj-detail-title">{project.name}</h2>
      <HealthNotes project={project} />
      <Tabs.Root value={tab} onValueChange={(v) => onTabChange(v as ProjectTab)}>
        <Tabs.List className="pj-tabs" aria-label={t('projects.tabsLabel')}>
          {PROJECT_TABS.map((id) => (
            <Tabs.Trigger key={id} value={id} className="pj-tab">
              {t(`projects.tab.${id}`)}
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
            ) : id === 'workflows' ? (
              <WorkflowsTab project={project} />
            ) : (
              <AgentTab projectId={project.id} />
            )}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}
