// Menu cạnh "+ Thêm việc" (F17 §5; T-17-88): các cách khác để có thẻ mới.
import { DropdownMenu } from 'radix-ui';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { CHAT_WORKFLOW_ID, useNewSessionDialog } from '../../dialogs/new-session/index.ts';

/** Soạn thẻ không cần trạm, nên menu vẫn mở được khi mất kết nối (AC-17-57). */
export function AddMenu({ projectId, button, onTable }: { projectId: string; button: Ref<HTMLButtonElement>; onTable(): void }) {
  const { t } = useTranslation('f17');
  const { open } = useNewSessionDialog();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button ref={button} type="button" className="sh-btn bd-more" aria-label={t('form.addMenu')}>
          <span aria-hidden="true">▾</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="bd-menu" align="end">
          <DropdownMenu.Item onSelect={() => open({ projectId, workflowId: CHAT_WORKFLOW_ID })}>
            {t('form.askAi')}
            <span className="sh-hint bd-menu-hint">{t('form.askAiHint')}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onTable}>{t('table.open')}</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
