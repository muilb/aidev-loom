// Chi tiết project theo tab (F12 R23). Phase 1: Tổng quan + Agent; Repo lớn (T-12-32); tab khác hiện "có ở phase sau".
// Radix Tabs: mũi tên trái / phải đổi tab, Tab vào nội dung (NFR-09).
import { PROJECT_TABS, type Project } from '@aidev/contracts';
import { Tabs } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useResolve } from './hooks.ts';
import { PHASE1_TABS, type ProjectTab } from './model.ts';
import { LargeRepoTab } from './LargeRepoTab.tsx';
import { OverviewTab } from './OverviewTab.tsx';
import { ResolveList } from './ResolveList.tsx';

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

export interface ProjectDetailProps {
  project: Project;
  tab: ProjectTab;
  onTabChange(tab: ProjectTab): void;
  onRemoved(): void;
}

export function ProjectDetail({ project, tab, onTabChange, onRemoved }: ProjectDetailProps) {
  const { t } = useTranslation('f12');
  return (
    <section className="pj-detail" aria-labelledby="pj-detail-title">
      <h2 id="pj-detail-title">{project.name}</h2>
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
            ) : (
              <AgentTab projectId={project.id} />
            )}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}
