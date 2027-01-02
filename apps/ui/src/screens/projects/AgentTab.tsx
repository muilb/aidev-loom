// Tab Agent của project (F12 R6b, R6c, R7, R19; T-12-29): agent thực tế của từng vai trò, ghi đè chuỗi theo vai trò, vai trò khai
// trong `.aidev/roles.yaml` (chỉ xem), Jev theo project. Mỗi mục tự báo đang tải / lỗi: một mục không đọc được không chặn mục khác.
import type { Project } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../settings/settings.css';
import { AgentChains } from './AgentChains.tsx';
import { useProjectConfig, useProjectRoles, useResolve } from './hooks.ts';
import { LoadNotice } from './LoadNotice.tsx';
import type { ProjectTab } from './model.ts';
import { ProjectJev } from './ProjectJev.tsx';
import { ProjectRoles } from './ProjectRoles.tsx';
import { ResolveList } from './ResolveList.tsx';

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="sh-card" aria-labelledby={id} tabIndex={-1}>
      <h3 id={id}>{title}</h3>
      <p className="pj-hint">{hint}</p>
      {children}
    </section>
  );
}

export function AgentTab({ project, onTabChange }: { project: Project; onTabChange(tab: ProjectTab): void }) {
  const { t } = useTranslation('f12');
  const resolve = useResolve(project.id);
  const roles = useProjectRoles(project.id);
  const config = useProjectConfig(project.id);
  return (
    <div className="pj-agent pj-cards">
      <Section title={t('agentSettings.resolveTitle')} hint={t('projects.agent.intro')}>
        <LoadNotice queries={[resolve]} />
        {resolve.data && <ResolveList roles={resolve.data.roles} />}
      </Section>
      <Section title={t('projects.agent.chains.title')} hint={t('projects.agent.chains.hint')}>
        <AgentChains project={project} roles={roles} config={config.data} />
      </Section>
      <Section title={t('projects.agent.roles.title')} hint={t('projects.agent.roles.hint')}>
        <LoadNotice queries={[roles]} />
        {roles.data && <ProjectRoles list={roles.data} config={config.data} />}
      </Section>
      <Section title={t('projects.agent.jev.title')} hint={t('projects.agent.jev.intro')}>
        <ProjectJev project={project} config={config} onOpenTeam={() => onTabChange('team')} />
      </Section>
    </div>
  );
}
