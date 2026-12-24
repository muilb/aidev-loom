// Hộp "Thêm vai trò" ở Settings › Agent (F12 R6c; T-12-35): id (`[a-z][a-z0-9-]{1,30}`, không trùng vai trò gốc / vai trò cấp
// app khác), nhãn VI / JA (chỉ cần một ô), mô tả, vai trò gốc, chuỗi agent lọc theo năng lực của vai trò gốc (AC-12-20: base `implementer` không có
// Codex; bỏ trống = dùng chuỗi của vai trò gốc), `diversity` khi base là `reviewer` (`none` hỏi xác nhận), `onUnavailable`.
// Đổi vai trò gốc trong hộp → bỏ các dòng chuỗi đã chọn (năng lực khác). Lưu bằng `role.save`; lỗi thì giữ nguyên nội dung hộp.
import { AGENT_ROLES, type AgentRole, type ApiError, type ProviderStatus, type RoleListItem } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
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

function Field({ id, label, error, children }: { id: string; label: string; error?: string | null; children: ReactNode }) {
  return (
    <p>
      <label htmlFor={id}>{label}</label> {children}
      {error && (
        <span id={`${id}-error`} className="st-error">
          {' '}
          {error}
        </span>
      )}
    </p>
  );
}

function RoleFields({ form, set, items, error }: { form: RoleForm; set(patch: Partial<RoleForm>): void; items: readonly RoleListItem[]; error: ApiError | null }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const idProblem = form.id === '' ? null : roleIdProblem(form.id, items);
  return (
    <>
      <Field id={`${id}-id`} label={t('agentSettings.custom.id')} error={idProblem && t(`agentSettings.custom.idError.${idProblem}`)}>
        <input id={`${id}-id`} value={form.id} aria-invalid={idProblem !== null} aria-describedby={idProblem ? `${id}-id-error` : undefined} onChange={(e) => set({ id: e.target.value.trim() })} />
      </Field>
      <p className="st-hint">{t('agentSettings.custom.idHint')}</p>
      <RoleLabelFields value={form} error={error} onChange={set} />
      <Field id={`${id}-desc`} label={t('agentSettings.custom.description')}>
        <textarea id={`${id}-desc`} value={form.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field id={`${id}-base`} label={t('agentSettings.custom.base')}>
        <select id={`${id}-base`} value={form.base} onChange={(e) => set({ base: e.target.value as AgentRole, chain: [], diversity: undefined })}>
          {AGENT_ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`agentSettings.role.${r}`)}
            </option>
          ))}
        </select>
      </Field>
      <p className="st-hint">{t('agentSettings.custom.baseHint')}</p>
    </>
  );
}

/** Chuỗi trong hộp: trống = dùng chuỗi của vai trò gốc; có dòng thì cảnh báo ngay khi không dòng nào dùng được. */
function ChainFields({ form, set, providers, readScope }: { form: RoleForm; set(patch: Partial<RoleForm>): void; providers: readonly ProviderStatus[]; readScope: ReadScope }) {
  const { t } = useTranslation('f12');
  const first = firstRow(form.base, providers);
  return (
    <>
      <h4>{t('agentSettings.custom.chain')}</h4>
      <p className="st-hint">{t(form.chain.length === 0 ? 'agentSettings.custom.chainEmpty' : 'agentSettings.custom.chainOwn')}</p>
      <ChainRows role={form.base} rows={form.chain} label={t('agentSettings.custom.chain')} providers={providers} allowed={undefined} readScope={readScope} onRows={(chain) => set({ chain })} />
      {form.chain.length > 0 && <ChainWarning rows={form.chain} providers={providers} allowed={undefined} readScope={readScope} />}
      <p>
        <button type="button" disabled={!first} onClick={() => first && set({ chain: [...form.chain, first] })}>
          {t('agentSettings.addRow')}
        </button>
      </p>
    </>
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
        <button type="button">{t('agentSettings.custom.add')}</button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="st-overlay" />
        <Dialog.Content className="st-dialog st-dialog-wide">
          <Dialog.Title>{t('agentSettings.custom.addTitle')}</Dialog.Title>
          <Dialog.Description className="st-hint">{t('agentSettings.custom.addHint')}</Dialog.Description>
          <form
            className="st-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) save.mutate(toDefinition(form), { onSuccess: () => openChange(false) });
            }}
          >
            <RoleFields form={form} set={set} items={items} error={save.isError ? toApiError(save.error) : null} />
            <ChainFields form={form} set={set} providers={providers} readScope={readScope} />
            <ReviewerOptions assignment={form} showDiversity={form.base === 'reviewer'} saving={save.isPending} onSave={set} />
            {save.isError && (
              <p className="st-error" role="alert">
                {t('agentSettings.custom.saveError', { code: toApiError(save.error).code })}
              </p>
            )}
            <div className="st-actions">
              <Dialog.Close asChild>
                <button type="button">{t('agentSettings.cancel')}</button>
              </Dialog.Close>
              <button type="submit" className="st-primary" disabled={save.isPending || !valid}>
                {t('agentSettings.custom.create')}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
