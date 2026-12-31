// Settings › Agent (F12 R5–R7; T-12-08): provider từ registry + trạng thái đăng nhập (không tốn token, không hiện
// giá trị key) + hướng dẫn; chuỗi agent theo vai trò gốc; kết quả resolve thực tế cho một project.
// Nhãn "mặc định" / "đã sửa" theo `agentRoleSources`; "Điền lại mặc định" rồi Lưu → `settings.update({agents:{roles:{<role>:null}}})`
// (AC-12-40). Phase 2 (T-12-34): reviewer có `diversity`, vai trò của workflow có `onUnavailable` (R6b; T-12-51); dòng bị chặn bởi `readScope` cấp app;
// cảnh báo ngay khi chuỗi rỗng / toàn mục không dùng được (AC-12-19); chú thích "project X đang ghi đè" (AC-12-29);
// đích `provider:<id>` của khung cuộn tới provider (AC-16-05). Vai trò tuỳ chỉnh (R6c; T-12-35): hộp "Thêm vai trò", hàng ngay dưới
// vai trò gốc kèm số workflow, xoá có cảnh báo; vai trò của project chỉ xem, lỗi `.aidev/roles.yaml` (AC-12-20, AC-12-21 UI).
// Cách bày (T-12-54, Owner chốt 2026-12-28, issue #690): bảng vai trò, bấm "Sửa" thì khung sửa hiện bên phải; đóng thì bảng rộng hết.
import { AGENT_ROLES, type AgentRef, type AgentRole, type RoleAssignment, type RoleListItem, type SettingsView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useProjects, useResolve } from '../projects/hooks.ts';
import { ResolveList } from '../projects/ResolveList.tsx';
import { AddRoleDialog } from './AddRoleDialog.tsx';
import { customRolesOf } from './custom-role-model.ts';
import { useDraftStore } from '../../shell/drafts.ts';
import { assignmentToSave } from './agent-model.ts';
import { CustomRolePanel, customRoleDraftKey, customRoleName } from './CustomRoles.tsx';
import { useRoleMutations, useUpdateSettings } from './hooks.ts';
import { ProjectRolesView } from './ProjectRolesView.tsx';
import { ProviderList } from './ProviderList.tsx';
import { ReviewerOptions, type ReviewerPatch } from './ReviewerOptions.tsx';
import { RolePanel, type RolePanelProps } from './RolePanel.tsx';
import { RoleTable, type RoleRow } from './RoleTable.tsx';

function ResolveSection() {
  const { t } = useTranslation('f12');
  const id = useId();
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string>('');
  const resolve = useResolve(projectId === '' ? undefined : projectId);
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <div className="st-head">
        <h3 id={`${id}-title`}>{t('agentSettings.resolveTitle')}</h3>
        <label htmlFor={`${id}-project`}>{t('agentSettings.resolveProject')}</label>{' '}
        <select className="sh-input" id={`${id}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t('agentSettings.noProject')}</option>
          {(projects.data?.items ?? []).map(({ project: p }) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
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

/** Hàng của bảng: vai trò gốc, rồi các vai trò tuỳ chỉnh của nó. */
function useRoleRows(view: AgentView, items: readonly RoleListItem[], assignmentOf: (role: AgentRole) => RoleAssignment): RoleRow[] {
  const { t, i18n } = useTranslation('f12');
  return AGENT_ROLES.flatMap((base): RoleRow[] => {
    const changed = view.agentRoleSources[base] === 'custom';
    return [
      {
        id: base, base, custom: false,
        name: t(`agentSettings.role.${base}`), short: t(`agentSettings.roleShort.${base}`), hint: t(`agentSettings.roleHint.${base}`),
        chain: assignmentOf(base).chain,
        options: assignmentOf(base),
        source: { label: t(changed ? 'agentSettings.source.custom' : 'agentSettings.source.default'), changed },
        overriddenBy: items.find((r) => r.id === base && r.source === 'builtin')?.overriddenBy ?? [],
        draftKey: baseRoleDraftKey(base),
      },
      ...customRolesOf(base, items).map((r) => {
        const label = customRoleName(r, i18n.language);
        return {
          id: r.id, base, custom: true,
          name: `${label} (${r.id})`, short: label, hint: t('agentSettings.table.customHint', { id: r.id, count: r.workflowsUsing }),
          chain: r.chain,
          options: r,
          source: { label: t(r.chain === null ? 'agentSettings.custom.source.base' : 'agentSettings.custom.source.own'), changed: r.chain !== null },
          overriddenBy: r.overriddenBy,
          draftKey: customRoleDraftKey(r.id),
        };
      }),
    ];
  });
}

const baseRoleDraftKey = (role: AgentRole) => `settings/agent/${role}`;

/** Vai trò đang sửa. Mở thì cuộn tới khung và focus ô đầu tiên; đóng thì focus về nút "Sửa" vừa bấm (NFR-09). */
function useEditing() {
  const [open, setOpen] = useState<{ id: string } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open === null) return;
    panel.current?.scrollIntoView?.({ block: 'nearest' });
    (panel.current?.querySelector<HTMLElement>('select, input') ?? panel.current)?.focus();
  }, [open]);
  return {
    id: open?.id ?? null,
    panel,
    open(id: string, from: HTMLElement) {
      button.current = from;
      setOpen({ id });
    },
    close() {
      button.current?.focus();
      setOpen(null);
    },
  };
}

type PanelProps = Pick<RolePanelProps, 'panelRef' | 'providers' | 'allowed' | 'readScope' | 'saving' | 'status' | 'onEdit' | 'onClose'>;

/** Khung sửa của một vai trò gốc. */
function BaseRolePanel({ row, view, base, ...p }: PanelProps & { row: RoleRow; view: AgentView; base: ReturnType<typeof useBaseRoles> }) {
  const { t } = useTranslation('f12');
  return (
    <RolePanel
      {...p}
      role={row.base}
      name={row.name}
      title={row.short}
      sourceLabel={row.source.label}
      text={{ hint: t('agentSettings.usingDefault'), list: t('agentSettings.defaultChain') }}
      back={{ kind: 'refill', label: t('agentSettings.refillDefault') }}
      chain={row.source.changed ? row.chain : null}
      defaultChain={view.agentDefaults.roles[row.base].chain}
      draftKey={row.draftKey}
      onSave={(chain) => base.save(row.base, chain)}
    >
      {/* `assistant` không có: chat không tự chuyển agent (F06 R5b), người dùng đổi rồi bấm Tiếp tục chat. */}
      {row.base !== 'assistant' && <ReviewerOptions assignment={row.options} showDiversity={row.base === 'reviewer'} saving={p.saving} onSave={(patch) => base.saveOptions(row.base, patch)} />}
    </RolePanel>
  );
}

export function AgentSettings({ view }: { view: AgentView }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const providers = useQuery({ queryKey: ['providers.status', {}], queryFn: () => engine.call('providers.status', {}) });
  // `overriddenBy` xét mọi project; project đổi ghi đè → `project.update` làm mới khoá `roles.list` (projects/hooks.ts).
  const roles = useQuery({ queryKey: ['roles.list', {}], queryFn: () => engine.call('roles.list', {}) });
  const base = useBaseRoles(view);
  const { update, assignmentOf } = base;
  const custom = useRoleMutations();
  const drafts = useDraftStore();
  const editing = useEditing();
  const title = useRef<HTMLHeadingElement>(null);
  const items = roles.data?.items ?? [];
  const rows = useRoleRows(view, items, assignmentOf);

  if (providers.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (providers.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(providers.error).code })}</p>;

  const source = { providers: providers.data.items, allowed: undefined, readScope: view.security.readScope };
  /** Kết quả lưu cũ không còn đúng khi mở vai trò khác hoặc sửa tiếp. */
  const forget = () => [update, custom.save, custom.remove].forEach((m) => m.reset());
  const customError = custom.save.error ?? custom.remove.error;
  const error = customError ? t('agentSettings.custom.saveError', { code: toApiError(customError).code }) : update.isError ? t('settings.saveError', { code: toApiError(update.error).code }) : null;
  const panel: PanelProps = {
    ...source,
    panelRef: editing.panel,
    saving: update.isPending || custom.save.isPending || custom.remove.isPending,
    status: error !== null ? <span className="st-error">{error}</span> : (update.isSuccess || custom.save.isSuccess) && <span className="st-hint">{t('agentSettings.savedForNew')}</span>,
    onEdit: forget,
    onClose: editing.close,
  };
  const row = rows.find((r) => r.id === editing.id);
  const customRole = row?.custom ? items.find((r) => r.id === row.id && r.source === 'app') : undefined;
  const remove = (id: string) =>
    void custom.remove.mutateAsync(id).then(
      () => {
        drafts.clear(customRoleDraftKey(id));
        // Khung và nút "Sửa" của vai trò vừa xoá không còn.
        title.current?.focus();
      },
      () => undefined,
    );
  return (
    <div className="st-form">
      <h3>{t('agentSettings.providersTitle')}</h3>
      <ProviderList items={providers.data.items} readScope={view.security.readScope} />
      <div className="st-agent" data-editing={row !== undefined || undefined}>
        <section className="st-group" aria-label={t('agentSettings.rolesTitle')}>
          <div className="st-head">
            <h3 ref={title} tabIndex={-1}>
              {t('agentSettings.rolesTitle')}
            </h3>
            {roles.isSuccess && <AddRoleDialog items={items} providers={providers.data.items} readScope={view.security.readScope} />}
          </div>
          {roles.isError && <p className="st-hint">{t('agentSettings.overriddenByError', { code: toApiError(roles.error).code })}</p>}
          <RoleTable
            {...source}
            rows={rows}
            label={t('agentSettings.rolesTitle')}
            editing={editing.id}
            onEdit={(id, button) => {
              forget();
              editing.open(id, button);
            }}
          />
        </section>
        {customRole && <CustomRolePanel key={customRole.id} {...panel} role={customRole} defaultChain={assignmentOf(customRole.base).chain} onSave={(def) => custom.save.mutateAsync(def)} onRemove={remove} />}
        {row && !row.custom && <BaseRolePanel key={row.id} {...panel} row={row} view={view} base={base} />}
        <ResolveSection />
        <ProjectRolesView errors={roles.data?.errors ?? []} />
      </div>
    </div>
  );
}
