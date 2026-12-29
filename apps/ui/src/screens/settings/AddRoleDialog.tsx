// Hộp "Thêm vai trò" ở Settings › Agent (F12 R6c; T-12-35): id (`[a-z][a-z0-9-]{1,30}`, không trùng vai trò gốc / vai trò cấp
// app khác), nhãn VI / JA (chỉ cần một ô), mô tả, vai trò gốc, chuỗi agent lọc theo năng lực của vai trò gốc (AC-12-20: base `implementer` không có
// Codex; bỏ trống = dùng chuỗi của vai trò gốc), `diversity` khi base là `reviewer` (`none` hỏi xác nhận), `onUnavailable`.
// Đổi vai trò gốc trong hộp → bỏ các dòng chuỗi đã chọn (năng lực khác). Lưu bằng `role.save`; lỗi thì giữ nguyên nội dung hộp.
import { AGENT_ROLES, type AgentRole, type ApiError, type ProviderStatus, type RoleListItem } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { toApiError } from '../../engine/transport.ts';
import type { ReadScope } from './agent-model.ts';
import { ChainRows, ChainWarning, firstRow } from './ChainRows.tsx';
import { EMPTY_ROLE_FORM, formValid, roleIdProblem, toDefinition, type RoleForm } from './custom-role-model.ts';
import { useRoleMutations } from './hooks.ts';
import { ReviewerOptions } from './ReviewerOptions.tsx';
import { RoleLabelFields } from './RoleLabelFields.tsx';

export interface AddRoleDialogProps {
  items: readonly RoleListItem[];
  providers: readonly ProviderStatus[];
  readScope: ReadScope;
}

function RoleFields({ form, set, items, error }: { form: RoleForm; set(patch: Partial<RoleForm>): void; items: readonly RoleListItem[]; error: ApiError | null }) {
  const { t } = useTranslation('f12');
  const idProblem = form.id === '' ? null : roleIdProblem(form.id, items);
  return (
    <>
      <div className="sh-dialog-pair">
        <DialogField label={t('agentSettings.custom.id')} hint={t('agentSettings.custom.idHint')} error={idProblem ? t(`agentSettings.custom.idError.${idProblem}`) : undefined}>
          {(control) => <input {...control} value={form.id} onChange={(e) => set({ id: e.target.value.trim() })} />}
        </DialogField>
        <DialogField label={t('agentSettings.custom.base')} hint={t('agentSettings.custom.baseHint')}>
          {(control) => (
            <select {...control} value={form.base} onChange={(e) => set({ base: e.target.value as AgentRole, chain: [], diversity: undefined })}>
              {AGENT_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`agentSettings.role.${r}`)}
                </option>
              ))}
            </select>
          )}
        </DialogField>
      </div>
      <RoleLabelFields value={form} error={error} onChange={set} />
      <DialogField label={t('agentSettings.custom.description')}>
        {(control) => <textarea {...control} rows={2} value={form.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} />}
      </DialogField>
    </>
  );
}

/** Chuỗi trong hộp: trống = dùng chuỗi của vai trò gốc; có dòng thì cảnh báo ngay khi không dòng nào dùng được. */
function ChainFields({ form, set, providers, readScope }: { form: RoleForm; set(patch: Partial<RoleForm>): void; providers: readonly ProviderStatus[]; readScope: ReadScope }) {
  const { t } = useTranslation('f12');
  const first = firstRow(form.base, providers);
  return (
    <div className="sh-dialog-field">
      <h4>{t('agentSettings.custom.chain')}</h4>
      <p className="sh-hint">{t(form.chain.length === 0 ? 'agentSettings.custom.chainEmpty' : 'agentSettings.custom.chainOwn')}</p>
      <ChainRows role={form.base} rows={form.chain} label={t('agentSettings.custom.chain')} providers={providers} allowed={undefined} readScope={readScope} onRows={(chain) => set({ chain })} />
      {form.chain.length > 0 && <ChainWarning rows={form.chain} providers={providers} allowed={undefined} readScope={readScope} />}
      <p>
        <button type="button" className="sh-btn" disabled={!first} onClick={() => first && set({ chain: [...form.chain, first] })}>
          {t('agentSettings.addRow')}
        </button>
      </p>
    </div>
  );
}

export function AddRoleDialog({ items, providers, readScope }: AddRoleDialogProps) {
  const { t } = useTranslation('f12');
  const { save } = useRoleMutations();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<RoleForm>(EMPTY_ROLE_FORM);
  const set = (patch: Partial<RoleForm>) => setForm((f) => ({ ...f, ...patch }));
  const valid = formValid(form, items);
  const openChange = (next: boolean) => {
    setOpen(next);
    save.reset();
    if (!next) setForm(EMPTY_ROLE_FORM);
  };
  return (
    <Dialog.Root open={open} onOpenChange={openChange}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn">
          {t('agentSettings.custom.add')}
        </button>
      </Dialog.Trigger>
      <DialogFrame
        title={t('agentSettings.custom.addTitle')}
        description={t('agentSettings.custom.addHint')}
        cancel={t('agentSettings.cancel')}
        submit={t('agentSettings.custom.create')}
        blocked={save.isPending || !valid}
        error={save.isError ? t('agentSettings.custom.saveError', { code: toApiError(save.error).code }) : undefined}
        onSubmit={() => save.mutate(toDefinition(form), { onSuccess: () => openChange(false) })}
      >
        <RoleFields form={form} set={set} items={items} error={save.isError ? toApiError(save.error) : null} />
        <ChainFields form={form} set={set} providers={providers} readScope={readScope} />
        <ReviewerOptions assignment={form} showDiversity={form.base === 'reviewer'} saving={save.isPending} onSave={set} />
      </DialogFrame>
    </Dialog.Root>
  );
}
