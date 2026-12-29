// Khung sửa một vai trò tuỳ chỉnh cấp app ở Settings › Agent (F12 R6c; T-12-35, T-12-54), mở từ hàng của nó trong bảng vai trò.
// Chuỗi sửa bằng cùng khung với vai trò gốc (lọc năng lực theo `base`, AC-12-20); bỏ chuỗi riêng = dùng chuỗi của vai trò gốc.
// `diversity` chỉ khi base là `reviewer`, `onUnavailable` luôn có. Không có ô đổi `base` (01 §3.3: xoá rồi tạo lại).
// Nhãn hiện theo ngôn ngữ (`roleLabelText`), sửa ở hộp "Sửa nhãn" (VI / JA). Nhãn và mô tả do người dùng viết → hiện ký tự
// vô hình thành dạng thấy được.
import { type RoleDefinition, type RoleListItem, roleLabelText } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { definitionOf } from './custom-role-model.ts';
import { EditRoleLabelDialog } from './EditRoleLabelDialog.tsx';
import { RemoveRoleDialog } from './RemoveRoleDialog.tsx';
import { ReviewerOptions } from './ReviewerOptions.tsx';
import { RolePanel, type RolePanelProps } from './RolePanel.tsx';

export const customRoleDraftKey = (id: string) => `settings/agent/custom/${id}`;

export const customRoleName = (role: RoleListItem, language: string) => visibleName(role.label === null ? role.id : roleLabelText(role.label, language));

export interface CustomRolePanelProps extends Pick<RolePanelProps, 'panelRef' | 'defaultChain' | 'providers' | 'readScope' | 'saving' | 'status' | 'onClose' | 'onEdit'> {
  role: RoleListItem;
  onSave(def: RoleDefinition): Promise<unknown>;
  onRemove(id: string): void;
}

/** `defaultChain` là chuỗi đang dùng của vai trò gốc (khi vai trò tuỳ chỉnh không có chuỗi riêng). */
export function CustomRolePanel({ role, onSave, onRemove, ...p }: CustomRolePanelProps) {
  const { t, i18n } = useTranslation('f12');
  const base = t(`agentSettings.role.${role.base}`);
  const name = customRoleName(role, i18n.language);
  return (
    <RolePanel
      {...p}
      role={role.base}
      name={`${name} (${role.id})`}
      title={name}
      sourceLabel={t(role.chain === null ? 'agentSettings.custom.source.base' : 'agentSettings.custom.source.own')}
      text={{ hint: t('agentSettings.custom.usingBase', { base }), list: t('agentSettings.custom.baseChain') }}
      back={{ kind: 'reset', label: t('agentSettings.custom.useBase') }}
      chain={role.chain}
      allowed={undefined}
      draftKey={customRoleDraftKey(role.id)}
      onSave={(chain) => onSave(definitionOf(role, { chain }))}
    >
      {role.description && <p className="st-hint">{visibleName(role.description)}</p>}
      <p className="st-hint">
        {t('agentSettings.custom.baseFixed', { base })} · {t('agentSettings.custom.workflowsUsing', { count: role.workflowsUsing })}
      </p>
      <div className="st-panel-tools">
        <EditRoleLabelDialog role={role} name={name} disabled={p.saving} />
        <RemoveRoleDialog role={role} name={name} saving={p.saving} onRemove={() => onRemove(role.id)} />
      </div>
      <ReviewerOptions assignment={role} showDiversity={role.base === 'reviewer'} saving={p.saving} onSave={(patch) => void onSave(definitionOf(role, patch)).catch(() => undefined)} />
    </RolePanel>
  );
}
