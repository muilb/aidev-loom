// Settings › Agent (F12 R5–R7; T-12-08): provider từ registry + trạng thái đăng nhập (không tốn token, không hiện
// giá trị key) + hướng dẫn; chuỗi agent theo vai trò gốc; kết quả resolve thực tế cho một project.
// Nhãn "mặc định" / "đã sửa" theo `agentRoleSources`; "Điền lại mặc định" rồi Lưu → `settings.update({agents:{roles:{<role>:null}}})`
// (AC-12-40). Phase 2 (T-12-34): reviewer có `diversity`, vai trò của workflow có `onUnavailable` (R6b; T-12-51); dòng bị chặn bởi `readScope` cấp app;
// cảnh báo ngay khi chuỗi rỗng / toàn mục không dùng được (AC-12-19); chú thích "project X đang ghi đè" (AC-12-29);
// đích `provider:<id>` của khung cuộn tới provider (AC-16-05). Vai trò tuỳ chỉnh (R6c; T-12-35): hộp "Thêm vai trò", lồng dưới
// vai trò gốc kèm số workflow, xoá có cảnh báo; vai trò của project chỉ xem, lỗi `.aidev/roles.yaml` (AC-12-20, AC-12-21 UI).
import { AGENT_ROLES, type AgentRef, type AgentRole, type RoleAssignment, type SettingsView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useProjects, useResolve } from '../projects/hooks.ts';
import { ResolveList } from '../projects/ResolveList.tsx';
import { AddRoleDialog } from './AddRoleDialog.tsx';
import { Columns } from './Columns.tsx';
import { customRolesOf } from './custom-role-model.ts';
import { useDraftStore } from '../../shell/drafts.ts';
import { assignmentToSave } from './agent-model.ts';
import { CustomRoleList, customRoleDraftKey } from './CustomRoles.tsx';
import { useRoleMutations, useUpdateSettings } from './hooks.ts';
import { OverriddenBy } from './OverriddenBy.tsx';
import { ProjectRolesView } from './ProjectRolesView.tsx';
import { ProviderList } from './ProviderList.tsx';
import { ReviewerOptions, type ReviewerPatch } from './ReviewerOptions.tsx';
import { RoleChainEditor } from './RoleChainEditor.tsx';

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

type AgentView = Pick<SettingsView, 'agents' | 'agentDefaults' | 'agentRoleSources' | 'security'>;

/** Lưu vai trò gốc. */
function useBaseRoles(view: AgentView) {
  const { agents } = view;
  const update = useUpdateSettings();
  const qc = useQueryClient();

  /** Merge-patch theo vai trò: chỉ gửi vai trò vừa đổi; `null` = về mặc định. Chuỗi đổi → kết quả resolve đổi (R7). */
  function send(role: AgentRole, assignment: RoleAssignment | null) {
    return update.mutateAsync({ agents: { roles: { [role]: assignment } } }).then(() => void qc.invalidateQueries({ queryKey: ['agents.resolve'] }));
  }
  const save = (role: AgentRole, chain: AgentRef[] | null) => send(role, assignmentToSave(chain, agents.roles[role], view.agentDefaults.roles[role].chain));
  /** Cách gán vai trò đang dùng (đã sửa, hoặc mặc định built-in). Đổi tuỳ chọn khi đang mặc định → lưu kèm chuỗi mặc định. */
  const assignmentOf = (role: AgentRole) => agents.roles[role] ?? view.agentDefaults.roles[role];
  const saveOptions = (role: AgentRole, patch: ReviewerPatch) => void send(role, { ...assignmentOf(role), ...patch }).catch(() => undefined);
  return { update, save, assignmentOf, saveOptions };
}

/** Số vai trò gốc ở cột trái, dưới danh sách provider; phần còn lại ở cột phải. */
const LEFT_ROLES = 2;

export function AgentSettings({ view }: { view: AgentView }) {
  const { agents } = view;
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const providers = useQuery({ queryKey: ['providers.status', {}], queryFn: () => engine.call('providers.status', {}) });
  // `overriddenBy` xét mọi project; project đổi ghi đè → `project.update` làm mới khoá `roles.list` (projects/hooks.ts).
  const roles = useQuery({ queryKey: ['roles.list', {}], queryFn: () => engine.call('roles.list', {}) });
  const { update, save, assignmentOf, saveOptions } = useBaseRoles(view);
  const custom = useRoleMutations();
  const drafts = useDraftStore();

  const items = roles.data?.items ?? [];
  const overriddenBy = (role: AgentRole) => items.find((r) => r.id === role && r.source === 'builtin')?.overriddenBy ?? [];
  /** Chuỗi đang dùng của vai trò gốc: vai trò tuỳ chỉnh không có chuỗi riêng thì dùng chuỗi này (01 §3.3). */
  const baseChain = (role: AgentRole) => agents.roles[role]?.chain ?? view.agentDefaults.roles[role].chain;
  const customError = custom.save.error ?? custom.remove.error;

  if (providers.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (providers.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(providers.error).code })}</p>;
  const roleGroup = (role: AgentRole) => (
    <Fragment key={role}>
      <RoleChainEditor
        key={`${role}:${view.agentRoleSources[role]}`}
        role={role}
        chain={view.agentRoleSources[role] === 'custom' ? (agents.roles[role]?.chain ?? null) : null}
        defaultChain={view.agentDefaults.roles[role].chain}
        providers={providers.data.items}
        readScope={view.security.readScope}
        saving={update.isPending}
        draftKey={`settings/agent/${role}`}
        onSave={(c) => save(role, c)}
      >
        <OverriddenBy projects={overriddenBy(role)} />
        {/* `assistant` không có: chat không tự chuyển agent (F06 R5b), người dùng đổi rồi bấm Tiếp tục chat. */}
        {role !== 'assistant' && <ReviewerOptions assignment={assignmentOf(role)} showDiversity={role === 'reviewer'} saving={update.isPending} onSave={(patch) => saveOptions(role, patch)} />}
      </RoleChainEditor>
      <CustomRoleList
        base={role}
        items={customRolesOf(role, items)}
        baseChain={baseChain(role)}
        providers={providers.data.items}
        readScope={view.security.readScope}
        saving={custom.save.isPending || custom.remove.isPending}
        onSave={(def) => custom.save.mutateAsync(def)}
        onRemove={(id) => void custom.remove.mutateAsync(id).then(() => drafts.clear(customRoleDraftKey(id)), () => undefined)}
      />
    </Fragment>
  );
  return (
    <Columns
      left={
        <>
          <h3>{t('agentSettings.providersTitle')}</h3>
          <ProviderList items={providers.data.items} readScope={view.security.readScope} />
          <h3>{t('agentSettings.rolesTitle')}</h3>
          {roles.isError && <p className="st-hint">{t('agentSettings.overriddenByError', { code: toApiError(roles.error).code })}</p>}
          {AGENT_ROLES.slice(0, LEFT_ROLES).map(roleGroup)}
        </>
      }
      right={
        <>
          {AGENT_ROLES.slice(LEFT_ROLES).map(roleGroup)}
          {customError && (
            <p className="st-error" role="alert">
              {t('agentSettings.custom.saveError', { code: toApiError(customError).code })}
            </p>
          )}
          {roles.isSuccess && <AddRoleDialog items={items} providers={providers.data.items} readScope={view.security.readScope} />}
          <p className="st-status" role="status" aria-live="polite">
            {update.isError ? t('settings.saveError', { code: toApiError(update.error).code }) : update.isSuccess ? t('agentSettings.savedForNew') : ''}
          </p>
          <ProjectRolesView errors={roles.data?.errors ?? []} />
          <ResolveSection />
        </>
      }
    />
  );
}
