// Hỏi trước khi Lưu làm mất chữ vừa gõ trong file prompt mà workflow không còn trỏ tới (F05 R6, R8; T-05-30).
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';

export interface UnusedPromptsDialogProps {
  /** null = đóng. */
  paths: readonly string[] | null;
  onClose(): void;
  onConfirm(): void;
  onReturnFocus(): void;
}

export function UnusedPromptsDialog({ paths, onClose, onConfirm, onReturnFocus }: UnusedPromptsDialogProps) {
  const { t } = useTranslation('f05');
  return (
    <AlertDialog.Root open={paths !== null} onOpenChange={(open) => !open && onClose()}>
      {/* `stayOpen`: bấm nút chính là lưu lại ngay, hộp tự đóng khi lần lưu mới bắt đầu. */}
      <DialogFrame
        confirm
        danger
        stayOpen
        title={t('prompts.dropTitle')}
        description={
          <>
            <p>{t('prompts.dropAbout')}</p>
            <ul className="wf-error-files">
              {paths?.map((path) => (
                <li key={path}>
                  <code>
                    <bdi>{visibleName(path)}</bdi>
                  </code>
                </li>
              ))}
            </ul>
          </>
        }
        cancel={t('discard.cancel')}
        submit={t('prompts.dropSubmit')}
        onSubmit={onConfirm}
        onReturnFocus={onReturnFocus}
      />
    </AlertDialog.Root>
  );
}
