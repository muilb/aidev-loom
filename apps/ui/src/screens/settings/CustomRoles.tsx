// Vai trò tuỳ chỉnh cấp app ở Settings › Agent (F12 R6c; T-12-35), hiện lồng dưới vai trò gốc của nó, kèm số workflow đang dùng.
// Chuỗi sửa bằng cùng editor với vai trò gốc (lọc năng lực theo `base`, AC-12-20); bỏ chuỗi riêng = dùng chuỗi của vai trò gốc.
// `diversity` chỉ khi base là `reviewer`, `onUnavailable` luôn có. Không có ô đổi `base` (01 §3.3: xoá rồi tạo lại).
// Nhãn hiện theo ngôn ngữ (`roleLabelText`), sửa ở hộp "Sửa nhãn" (VI / JA). Nhãn và mô tả do người dùng viết → hiện ký tự
// vô hình thành dạng thấy được.
import { type AgentRef, type AgentRole, type ProviderStatus, type RoleDefinition, type RoleListItem, roleLabelText } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import type { ReadScope } from './agent-model.ts';
import { definitionOf } from './custom-role-model.ts';
import { EditRoleLabelDialog } from './EditRoleLabelDialog.tsx';
import { OverriddenBy } from './OverriddenBy.tsx';
import { RemoveRoleDialog } from './RemoveRoleDialog.tsx';
import { ReviewerOptions } from './ReviewerOptions.tsx';
import { RoleChainEditor, type ChainText } from './RoleChainEditor.tsx';

export interface CustomRoleListProps {
  base: AgentRole;
  items: readonly RoleListItem[];
  /** Chuỗi đang dùng của vai trò gốc (khi vai trò tuỳ chỉnh không có chuỗi riêng). */
  baseChain: readonly AgentRef[];
  providers: readonly ProviderStatus[];
  readScope: ReadScope;
  saving: boolean;
  onSave(def: RoleDefinition): Promise<unknown>;
  onRemove(id: string): void;
}

export const customRoleDraftKey = (id: string) => `settings/agent/custom/${id}`;

function useCustomText(base: AgentRole): ChainText {
  const { t } = useTranslation('f12');
  return {
    none: t('agentSettings.custom.source.base'),
    set: t('agentSettings.custom.source.own'),
    hint: t('agentSettings.custom.usingBase', { base: t(`agentSettings.role.${base}`) }),
    list: t('agentSettings.custom.baseChain'),
    reset: t('agentSettings.custom.useBase'),
  };
}

function CustomRole({ role, base, baseChain, providers, readScope, saving, onSave, onRemove }: Omit<CustomRoleListProps, 'items'> & { role: RoleListItem }) {
  const { t, i18n } = useTranslation('f12');
  const text = useCustomText(base);
  const name = visibleName(role.label === null ? role.id : roleLabelText(role.label, i18n.language));
  return (
    <li>
      <RoleChainEditor
        key={`${role.id}:${role.chain === null}`}
        role={base}
        title={`${name} (${role.id})`}
        text={text}
        chain={role.chain}
        defaultChain={baseChain}
        providers={providers}
        readScope={readScope}
        saving={saving}
        draftKey={customRoleDraftKey(role.id)}
        onSave={(chain) => onSave(definitionOf(role, { chain }))}
      >
        {role.description && <p className="st-hint">{visibleName(role.description)}</p>}
        <p className="st-hint">
          {t('agentSettings.custom.baseFixed', { base: t(`agentSettings.role.${base}`) })} · {t('agentSettings.custom.workflowsUsing', { count: role.workflowsUsing })}
        </p>
        <OverriddenBy projects={role.overriddenBy} />
        <ReviewerOptions assignment={role} showDiversity={base === 'reviewer'} saving={saving} onSave={(patch) => void onSave(definitionOf(role, patch)).catch(() => undefined)} />
        <div className="st-actions">
          <EditRoleLabelDialog role={role} name={name} disabled={saving} />
          <RemoveRoleDialog role={role} name={name} saving={saving} onRemove={() => onRemove(role.id)} />
        </div>
      </RoleChainEditor>
    </li>
  );
}

export function CustomRoleList({ items, ...p }: CustomRoleListProps) {
  const { t } = useTranslation('f12');
  if (items.length === 0) return null;
  return (
    <ul className="st-custom-roles" aria-label={t('agentSettings.custom.nestedUnder', { base: t(`agentSettings.role.${p.base}`) })}>
      {items.map((r) => (
        <CustomRole key={r.id} role={r} {...p} />
      ))}
    </ul>
  );
}
