// Xoá vai trò tuỳ chỉnh cấp app (F12 R6c; T-12-35): luôn hỏi lại; vai trò đang được workflow dùng → cảnh báo kèm danh sách
// workflow sẽ lỗi validate (02 §3.8 quy tắc 8). `roles.list` chỉ trả số đếm, danh sách đọc khi mở hộp (`useWorkflowsUsing`).
import type { RoleListItem } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useWorkflowsUsing } from './hooks.ts';

function UsedBy({ role, open }: { role: RoleListItem; open: boolean }) {
  const { t } = useTranslation('f12');
  const list = useWorkflowsUsing(role.id, open && role.workflowsUsing > 0);
  if (role.workflowsUsing === 0) return <p>{t('agentSettings.custom.removeUnused')}</p>;
  return (
    <div role="alert" className="st-error">
      <p>{t('agentSettings.custom.removeUsed', { count: role.workflowsUsing })}</p>
      {list.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : list.isError ? (
        <p>{t('agentSettings.custom.workflowsError', { code: toApiError(list.error).code })}</p>
      ) : (
        <ul aria-label={t('agentSettings.custom.workflowsList')}>
          {list.data.map((w) => (
            <li key={w.id}>
              {visibleName(w.title)} <code>{w.id}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RemoveRoleDialog({ role, name, saving, onRemove }: { role: RoleListItem; name: string; saving: boolean; onRemove(): void }) {
  const { t } = useTranslation('f12');
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={saving}>
          {t('agentSettings.custom.remove')}
        </button>
      </AlertDialog.Trigger>
      <DialogFrame
        confirm
        danger
        title={t('agentSettings.custom.removeTitle', { name })}
        description={t('agentSettings.custom.removeHint')}
        cancel={t('agentSettings.cancel')}
        submit={t('agentSettings.custom.removeConfirm')}
        onSubmit={onRemove}
      >
        <UsedBy role={role} open={open} />
      </DialogFrame>
    </AlertDialog.Root>
  );
}
