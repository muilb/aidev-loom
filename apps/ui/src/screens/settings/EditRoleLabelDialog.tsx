// Sửa nhãn vai trò tuỳ chỉnh cấp app (F12 R6c, Q7 của plan F12; T-12-35): hai ô VI / JA, chỉ cần một ô. Nhãn chuỗi cũ điền vào
// ô VI, ô JA trống; lưu bằng `role.save` với nhãn dạng `{vi?, ja?}`, giữ nguyên các phần khác (`definitionOf`). Lỗi thì giữ hộp.
import type { RoleListItem } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { toApiError } from '../../engine/transport.ts';
import { definitionOf, labelFieldsOf, labelValid, toLabel, type LabelFields } from './custom-role-model.ts';
import { useRoleMutations } from './hooks.ts';
import { RoleLabelFields } from './RoleLabelFields.tsx';

export function EditRoleLabelDialog({ role, name, disabled }: { role: RoleListItem; name: string; disabled: boolean }) {
  const { t } = useTranslation('f12');
  const { save } = useRoleMutations();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<LabelFields>(() => labelFieldsOf(role.label));
  const openChange = (next: boolean) => {
    setOpen(next);
    save.reset();
    if (next) setFields(labelFieldsOf(role.label));
  };
  return (
    <Dialog.Root open={open} onOpenChange={openChange}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={disabled}>
          {t('agentSettings.custom.editLabel')}
        </button>
      </Dialog.Trigger>
      <DialogFrame
        title={t('agentSettings.custom.editLabelTitle', { name })}
        description={t('agentSettings.custom.editLabelHint')}
        cancel={t('agentSettings.cancel')}
        submit={t('agentSettings.custom.saveLabel')}
        blocked={save.isPending || !labelValid(fields)}
        error={save.isError ? t('agentSettings.custom.saveError', { code: toApiError(save.error).code }) : undefined}
        onSubmit={() => save.mutate(definitionOf(role, { label: toLabel(fields) }), { onSuccess: () => openChange(false) })}
      >
        <RoleLabelFields value={fields} error={save.isError ? toApiError(save.error) : null} onChange={(patch) => setFields((f) => ({ ...f, ...patch }))} />
      </DialogFrame>
    </Dialog.Root>
  );
}
