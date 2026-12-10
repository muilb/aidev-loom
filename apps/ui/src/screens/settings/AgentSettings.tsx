// Settings › Agent (F12 R5–R7; T-12-08): provider từ registry + trạng thái đăng nhập (không tốn token, không hiện
// giá trị key) + hướng dẫn; chuỗi agent theo vai trò gốc; kết quả resolve thực tế cho một project.
// Nhãn "mặc định" / "đã sửa" theo `agentRoleSources`; "Về mặc định" → `settings.update({agents:{roles:{<role>:null}}})`
// (AC-12-40). Phase 1: chưa có diversity / onUnavailable (R6b), vai trò tuỳ chỉnh (R6c).
import { AGENT_ROLES, type AgentRef, type AgentRole, type ProviderStatus, type SettingsView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useProjects, useResolve } from '../projects/hooks.ts';
import { ResolveList } from '../projects/ResolveList.tsx';
import { useUpdateSettings } from './hooks.ts';
import { RoleChainEditor } from './RoleChainEditor.tsx';

function Providers({ items }: { items: readonly ProviderStatus[] }) {
  const { t } = useTranslation('f12');
  return (
    <ul className="st-providers">
      {items.map((p) => (
        <li key={p.manifest.id} className="st-group">
          <strong>{t(p.manifest.displayName, { defaultValue: p.manifest.id })}</strong>{' '}
          <span className="st-hint">{t('agentSettings.sdk', { version: p.sdkVersion ?? '—' })}</span>
          <div>{t('agentSettings.roles', { roles: p.manifest.roles.join(', ') })}</div>
          <div className={p.auth.state === 'ok' ? 'st-ok' : 'st-error'}>{t(`agentSettings.auth.${p.auth.state}`)}</div>
          {p.auth.state !== 'ok' && <p className="st-hint">{t('agentSettings.loginHint', { hint: t(p.manifest.auth.loginHintKey, { defaultValue: p.manifest.auth.loginCommand ?? '' }) })}</p>}
          {p.modelsError !== null && <p className="st-hint">{t('agentSettings.modelsError')}</p>}
        </li>
      ))}
    </ul>
  );
}

function ResolveSection() {
  const { t } = useTranslation('f12');
  const id = useId();
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string>('');
  const resolve = useResolve(projectId === '' ? undefined : projectId);
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('agentSettings.resolveTitle')}</h3>
      <label htmlFor={`${id}-project`}>{t('agentSettings.resolveProject')}</label>{' '}
      <select id={`${id}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        <option value="">{t('agentSettings.noProject')}</option>
        {(projects.data?.items ?? []).map(({ project: p }) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {resolve.isPending ? <p role="status">{t('common:status.loading')}</p> : resolve.isError ? <p className="st-error">{t('settings.loadError', { code: toApiError(resolve.error).code })}</p> : <ResolveList roles={resolve.data.roles} />}
    </section>
  );
}

export function AgentSettings({ view }: { view: Pick<SettingsView, 'agents' | 'agentDefaults' | 'agentRoleSources'> }) {
  const { agents } = view;
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const providers = useQuery({ queryKey: ['providers.status', {}], queryFn: () => engine.call('providers.status', {}) });
  const update = useUpdateSettings();
  const qc = useQueryClient();

  /** Merge-patch theo vai trò: chỉ gửi vai trò vừa đổi; `null` = về mặc định. Chuỗi đổi → kết quả resolve đổi (R7). */
  function save(role: AgentRole, chain: AgentRef[] | null) {
    const assignment = chain === null ? null : { ...agents.roles[role], chain };
    update.mutate({ agents: { roles: { [role]: assignment } } }, { onSuccess: () => void qc.invalidateQueries({ queryKey: ['agents.resolve'] }) });
  }

  if (providers.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (providers.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(providers.error).code })}</p>;
  return (
    <div className="st-form st-wide">
      <h3>{t('agentSettings.providersTitle')}</h3>
      <Providers items={providers.data.items} />
      <h3>{t('agentSettings.rolesTitle')}</h3>
      {AGENT_ROLES.map((role) => (
        <RoleChainEditor
          key={`${role}:${view.agentRoleSources[role]}`}
          role={role}
          chain={view.agentRoleSources[role] === 'custom' ? (agents.roles[role]?.chain ?? null) : null}
          defaultChain={view.agentDefaults.roles[role].chain}
          providers={providers.data.items}
          saving={update.isPending}
          onSave={(c) => save(role, c)}
        />
      ))}
      <p className="st-status" role="status" aria-live="polite">
        {update.isError ? t('settings.saveError', { code: toApiError(update.error).code }) : update.isSuccess ? t('agentSettings.savedForNew') : ''}
      </p>
      <ResolveSection />
    </div>
  );
}
