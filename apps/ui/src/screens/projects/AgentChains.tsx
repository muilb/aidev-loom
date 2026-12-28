// Ghi đè chuỗi agent theo vai trò cho project (F12 R6b, AC-12-29; T-12-29): dùng lại editor của Settings › Agent (T-12-08). Vai trò
// gốc và vai trò tuỳ chỉnh đều ghi đè được; lưu qua `project.update` (merge-patch, chỉ vai trò vừa sửa; `null` = bỏ ghi đè),
// không đụng cài đặt app. Mỗi vai trò lưu riêng nên lỗi hiện ngay dưới vai trò đó và giữ nguyên các dòng đang sửa.
import { roleLabelText, type Project, type ProviderStatus, type RoleListItem, type RolesListOutput, type TeamConstraints } from '@aidev/contracts';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { RoleChainEditor } from '../settings/RoleChainEditor.tsx';
import { useProjectCommand } from './hooks.ts';
import { LoadNotice } from './LoadNotice.tsx';
import { effectiveRoles, inheritedChain, overrideWith, type RoleOverrides } from './roles-model.ts';
import { SaveStatus } from './SecurityParts.tsx';
import { TeamLocked } from './TeamLocked.tsx';

interface ChainProps {
  project: Project;
  role: RoleListItem;
  items: readonly RoleListItem[];
  providers: readonly ProviderStatus[];
  allowed: readonly string[] | undefined;
}

function RoleOverride({ project, role, items, providers, allowed }: ChainProps) {
  const { t, i18n } = useTranslation('f12');
  const update = useProjectCommand('project.update');
  const overrides: RoleOverrides = project.settings.agents.roles;
  const current = overrides[role.id];
  const inherited = inheritedChain(role, items, overrides);
  const base = t(`agentSettings.role.${role.base}`);
  return (
    <div>
      <RoleChainEditor
        role={role.base}
        title={role.label === null ? base : t('projects.agent.chains.customRole', { label: visibleName(roleLabelText(role.label, i18n.language)), id: role.id })}
        text={{
          none: t('projects.agent.chains.none'),
          set: t('projects.agent.chains.set'),
          hint: t(`projects.agent.chains.from.${inherited.from}`, { base }),
          list: t('projects.agent.chains.inherited'),
          reset: t('projects.agent.chains.reset'),
          start: t('projects.agent.chains.start'),
        }}
        chain={current?.chain ?? null}
        defaultChain={inherited.chain}
        providers={providers}
        allowed={allowed}
        readScope={undefined}
        saving={update.isPending}
        draftKey={`projects/${project.id}/agent/${role.id}`}
        onEdit={update.reset}
        onSave={(chain) => update.mutateAsync({ projectId: project.id, settings: { agents: { roles: { [role.id]: chain && overrideWith(chain, role, current) } } } })}
      />
      <SaveStatus update={update} />
    </div>
  );
}

export function AgentChains({ project, roles, team }: { project: Project; roles: UseQueryResult<RolesListOutput>; team: TeamConstraints | undefined }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const providers = useQuery({ queryKey: ['providers.status', {}], queryFn: () => engine.call('providers.status', {}) });
  const allowed = team?.restrict.providers;
  if (!roles.data || !providers.data) return <LoadNotice queries={[roles, providers]} />;
  const { items } = roles.data;
  return (
    <>
      <LoadNotice queries={[roles, providers]} />
      {team && (
        <TeamLocked team={team} item="providers">
          {allowed?.length ? t('projects.team.value.providers', { list: allowed.join(', ') }) : t('projects.team.value.noProvider')}
        </TeamLocked>
      )}
      {effectiveRoles(items).map((role) => (
        <RoleOverride key={role.id} project={project} role={role} items={items} providers={providers.data.items} allowed={allowed} />
      ))}
    </>
  );
}
